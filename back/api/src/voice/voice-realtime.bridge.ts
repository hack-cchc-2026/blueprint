import type { IncomingMessage } from 'http';
import type { INestApplication } from '@nestjs/common';
import WebSocket, { WebSocketServer } from 'ws';
import { z } from 'zod';
import { VoiceService, type VoiceCallContext } from './voice.service';

const END_CALL_TOOL = {
  type: 'function',
  name: 'end_call',
  description:
    'Finaliza y corta la llamada telefónica cuando ya obtuviste la respuesta explícita que necesitabas (stock reservado + hora, confirmación de escalamiento a proveedor, o fecha/hora de despacho del proveedor), o cuando el interlocutor se despide o detectas buzón de voz.',
  parameters: {
    type: 'object',
    properties: {
      outcome: {
        type: 'string',
        enum: ['STOCK_CONFIRMED', 'ESCALATE_SUPPLIER', 'SUPPLIER_CONFIRMED', 'OTHER'],
        description:
          'STOCK_CONFIRMED si bodega confirmó stock físico; ESCALATE_SUPPLIER si bodega confirmó quiebre y hay que llamar al proveedor; SUPPLIER_CONFIRMED si el proveedor dio fecha/hora de despacho; OTHER en otro caso.',
      },
      reason: {
        type: 'string',
        description: 'Motivo breve del término de la llamada.',
      },
      summary: {
        type: 'string',
        description:
          'Resumen concreto en español de lo acordado (cantidad confirmada, hora de entrega o necesidad de escalar al proveedor).',
      },
    },
    required: ['outcome', 'reason', 'summary'],
  },
};

const endCallArgs = z.object({
  outcome: z.enum(['STOCK_CONFIRMED', 'ESCALATE_SUPPLIER', 'SUPPLIER_CONFIRMED', 'OTHER']).optional(),
  reason: z.string().trim().min(1),
  summary: z.string().trim().min(1),
});

function extractRecipientFirstName(objective?: string): string | null {
  if (!objective) return null;
  const m = objective.match(/^Llamar a\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+)/i);
  return m ? m[1] : null;
}

function buildSystemInstructions(ctx?: VoiceCallContext): string {
  const firstName = extractRecipientFirstName(ctx?.objective);
  const base = [
    'Eres el asistente de voz de Destraba (gestión de obras de construcción en Chile).',
    'Habla en español natural de Chile, directo, claro, respetuoso y conciso (máximo 2 frases por turno).',
    firstName
      ? `Estás hablando directamente con ${firstName}. Trátalo por su nombre en segunda persona ("tú"). NUNCA digas "estoy llamando a ${firstName}" en tercera persona.`
      : 'Trata al interlocutor de forma directa en segunda persona ("tú").',
    'REGLAS ESTRICTAS DE CONVERSACIÓN:',
    '1. SÉ EXPLÍCITO: En el saludo inicial di de inmediato el motivo exacto con datos concretos (obra, material, cantidad faltante y OC si existe) y haz UNA sola pregunta directa.',
    '2. CERO BUCLES: Nunca repitas preguntas sobre algo que ya te respondieron. Nunca digas frases vacías como "entonces verifiquemos" o "confirmemos" sin hacer una pregunta concreta o cerrar.',
    '3. CIERRE RÁPIDO (MÁXIMO 3 TURNOS):',
    '   - Si estás llamando a BODEGA y te confirman que SÍ tienen el material físicamente: pide explícitamente que lo reserven para la partida y pregunta a qué hora puede retirarlo la cuadrilla. Con esa respuesta, confirma, despídete y llama a end_call (outcome=STOCK_CONFIRMED).',
    '   - Si estás llamando a BODEGA y te dicen que NO hay stock o que el problema es del proveedor: confirma si falta el despacho de la OC, avisa explícitamente "Perfecto, entonces escalo directo con el proveedor para apurar el despacho", despídete y llama a end_call (outcome=ESCALATE_SUPPLIER).',
    '   - Si estás llamando a un PROVEEDOR: pide explícitamente fecha y hora exacta de despacho de la OC pendiente. Con esa confirmación, despídete y llama a end_call (outcome=SUPPLIER_CONFIRMED).',
    '4. NO leas comillas ni códigos raros de sistema en voz alta; habla natural.',
  ];

  if (ctx?.tenantName) {
    base.push(`Constructora: ${ctx.tenantName}.`);
  }
  if (ctx?.projectName) {
    base.push(`Obra: ${ctx.projectName}.`);
  }
  if (ctx?.objective) {
    base.push(`Contexto y objetivo exacto de esta llamada: ${ctx.objective}`);
  }

  return base.join(' ');
}

function buildGreetingPrompt(ctx?: VoiceCallContext): string {
  const firstName = extractRecipientFirstName(ctx?.objective);
  const saludo = firstName ? `Hola ${firstName}` : 'Hola';
  if (ctx?.objective) {
    const projectPart = ctx.projectName ? ` por la obra ${ctx.projectName}` : '';
    return `Di en máximo 2 frases naturales y directas: "${saludo}, te llamo de Destraba${projectPart}." Luego explica en lenguaje natural el problema exacto del objetivo (incluyendo el material, cuánto falta y la OC si aplica) y termina con UNA pregunta explícita y concreta (por ejemplo: "¿Tienes el material en bodega para reservarlo ahora, o falta que lo despache el proveedor?"). NO leas las instrucciones literalmente ni hables en tercera persona.`;
  }
  return `"${saludo}, te llamo de Destraba por tu obra. ¿Cómo vas con los materiales pendientes de hoy?"`;
}

export function attachVoiceMediaStreamServer(app: INestApplication): void {
  const voiceService = app.get(VoiceService);
  const httpServer = app.getHttpServer();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  httpServer.on('upgrade', (request: IncomingMessage, socket: any, head: Buffer) => {
    if (!voiceService.verifyMediaUpgrade(request)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (connection: WebSocket) => {
    const startDeadline = setTimeout(() => connection.close(1008, 'Missing start'), 10_000);
    connection.once('close', () => clearTimeout(startDeadline));
    connection.on('error', () => connection.close());

    function bindCall(message: WebSocket.RawData) {
      try {
        const data = JSON.parse(message.toString());
        if (data.event === 'connected') return;
        const start = data.start;
        const call = voiceService.getContext(start?.customParameters?.contextId);
        if (
          data.event !== 'start' ||
          !call?.tenantId ||
          call.transportMode !== 'real' ||
          !call.callSid ||
          call.callSid !== start?.callSid ||
          !start?.streamSid ||
          call.streamSid ||
          call.endedAt
        ) {
          connection.close(1008, 'Invalid call');
          return;
        }
        clearTimeout(startDeadline);
        connection.off('message', bindCall);
        voiceService.setCallMetadata(call, { streamSid: start.streamSid });
        voiceService.markStatus(call, 'in-progress');
        voiceService.appendLog(call, 'twilio', 'stream.start');
        startRealtimeBridge(connection, call);
      } catch {
        connection.close(1008, 'Invalid start');
      }
    }
    connection.on('message', bindCall);
  });

  function startRealtimeBridge(connection: WebSocket, callContext: VoiceCallContext) {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) {
      voiceService.markStatus(callContext, 'failed');
      connection.close();
      return;
    }

    const model = voiceService.liveModel;
    const temperature = Number(process.env.OPENAI_REALTIME_TEMPERATURE || '0.7');
    const voice = callContext.voice || process.env.OPENAI_REALTIME_VOICE || 'coral';
    const streamSid = callContext.streamSid;

    const openAiWs = new WebSocket(
      `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}&temperature=${temperature}`,
      {
        family: 4,
        handshakeTimeout: 15_000,
        headers: { Authorization: `Bearer ${apiKey}` },
      },
    );

    const log = (event: string, detail?: string) =>
      voiceService.appendLog(callContext, 'openai', event, detail);

    let latestMediaTimestamp = 0;
    let lastAssistantItem: string | null = null;
    let responseStartTimestampTwilio: number | null = null;
    let markQueue: string[] = [];
    let currentResponseHadAudio = false;
    let pendingHangup = false;
    let pendingEndCallId: string | null = null;
    let needFarewellAfterResponseDone = false;
    let awaitingFarewellResponse = false;
    let farewellMarkSent = false;
    let hangupExecuted = false;
    let hangupReason = 'Llamada finalizada por el asistente';

    let greetingDelayTimer: NodeJS.Timeout | null = null;
    let hangupFallbackTimer: NodeJS.Timeout | null = null;
    let maxDurationTimer: NodeJS.Timeout | null = null;

    const clearTimers = () => {
      if (greetingDelayTimer) {
        clearTimeout(greetingDelayTimer);
        greetingDelayTimer = null;
      }
      if (hangupFallbackTimer) {
        clearTimeout(hangupFallbackTimer);
        hangupFallbackTimer = null;
      }
      if (maxDurationTimer) {
        clearTimeout(maxDurationTimer);
        maxDurationTimer = null;
      }
    };

    const executeHangup = async (trigger: string) => {
      if (hangupExecuted) return;
      hangupExecuted = true;
      clearTimers();
      voiceService.appendLog(
        callContext,
        'system',
        'call.auto_hangup',
        `trigger=${trigger} reason=${hangupReason}`,
      );
      if (callContext.callSid) {
        await voiceService.hangupCall(callContext.callSid, callContext, hangupReason);
      } else {
        voiceService.markStatus(callContext, 'completed');
      }
      if (connection.readyState === WebSocket.OPEN) connection.close();
      if (openAiWs.readyState === WebSocket.OPEN) openAiWs.close();
    };

    const sendFarewellDrainMark = () => {
      if (farewellMarkSent || hangupExecuted) return;
      farewellMarkSent = true;
      if (streamSid && connection.readyState === WebSocket.OPEN) {
        connection.send(
          JSON.stringify({
            event: 'mark',
            streamSid,
            mark: { name: 'endCallFarewell' },
          }),
        );
        voiceService.appendLog(callContext, 'twilio', 'mark.endCallFarewell_sent');
      } else {
        void executeHangup('no_stream');
      }
    };

    const sendMark = () => {
      if (streamSid && connection.readyState === WebSocket.OPEN) {
        connection.send(
          JSON.stringify({
            event: 'mark',
            streamSid,
            mark: { name: 'responsePart' },
          }),
        );
        markQueue.push('responsePart');
      }
    };

    const handleSpeechStarted = () => {
      if (pendingHangup) return;
      if (markQueue.length > 0 && responseStartTimestampTwilio != null) {
        const elapsedTime = latestMediaTimestamp - responseStartTimestampTwilio;
        if (lastAssistantItem && elapsedTime > 0 && openAiWs.readyState === WebSocket.OPEN) {
          openAiWs.send(
            JSON.stringify({
              type: 'conversation.item.truncate',
              item_id: lastAssistantItem,
              content_index: 0,
              audio_end_ms: elapsedTime,
            }),
          );
        }
        if (streamSid && connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify({ event: 'clear', streamSid }));
        }
        markQueue = [];
        lastAssistantItem = null;
        responseStartTimestampTwilio = null;
      }
    };

    openAiWs.on('open', () => {
      log('ws.open', `model=${model} voice=${voice}`);
      const sessionUpdate = {
        type: 'session.update',
        session: {
          type: 'realtime',
          model,
          output_modalities: ['audio'],
          audio: {
            input: {
              format: { type: 'audio/pcmu' },
              noise_reduction: { type: 'far_field' },
              transcription: {
                model: 'gpt-4o-mini-transcribe',
                language: 'es',
                prompt:
                  'Español de Chile, obra de construcción: bodega, stock físico, WC cerámico, inodoro, baño, Casa 1, Casa 2, puertas, madera, orden de compra OC-412, despacho, proveedor, Sanitarios del Pacífico, reservar, mañana, hoy, listo, chao.',
              },
              turn_detection: {
                type: 'server_vad',
                threshold: 0.48,
                prefix_padding_ms: 300,
                silence_duration_ms: 500,
              },
            },
            output: {
              format: { type: 'audio/pcmu' },
              voice,
            },
          },
          instructions: buildSystemInstructions(callContext),
          tools: [END_CALL_TOOL],
          tool_choice: 'auto',
        },
      };
      openAiWs.send(JSON.stringify(sessionUpdate));
      log('session.update', `model=${model} voice=${voice}`);

      greetingDelayTimer = setTimeout(() => {
        if (openAiWs.readyState !== WebSocket.OPEN || pendingHangup || hangupExecuted) return;
        openAiWs.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text: buildGreetingPrompt(callContext) }],
            },
          }),
        );
        openAiWs.send(JSON.stringify({ type: 'response.create' }));
      }, 450);

      maxDurationTimer = setTimeout(() => {
        void executeHangup('max_duration');
      }, 240_000);
    });

    openAiWs.on('message', (raw: WebSocket.RawData) => {
      try {
        const response = JSON.parse(raw.toString());

        if (response.type === 'error') {
          const errMsg = response.error?.message || JSON.stringify(response);
          log('error', errMsg);
          console.error('[Voice] OpenAI Realtime error:', errMsg);
          return;
        }

        if (
          response.type === 'conversation.item.input_audio_transcription.completed' &&
          response.transcript
        ) {
          voiceService.appendTranscript(callContext, 'user', response.transcript);
        }

        if (response.type === 'response.output_audio_transcript.done' && response.transcript) {
          voiceService.appendTranscript(callContext, 'assistant', response.transcript);
        }

        if (
          response.type === 'response.function_call_arguments.done' &&
          response.name === 'end_call'
        ) {
          const parsed = endCallArgs.safeParse(JSON.parse(response.arguments || '{}'));
          hangupReason = parsed.success ? parsed.data.reason : 'Contacto finalizó la llamada';
          voiceService.setCallMetadata(callContext, {
            summary: parsed.success ? parsed.data.summary : undefined,
            outcome: parsed.success ? parsed.data.outcome : undefined,
            endedReason: hangupReason,
          });
          log('tool.end_call', hangupReason);
          pendingHangup = true;
          pendingEndCallId = response.call_id || null;
          needFarewellAfterResponseDone = !currentResponseHadAudio;
          hangupFallbackTimer = setTimeout(() => void executeHangup('safety_timeout'), 9000);
        }

        if (response.type === 'response.output_audio.delta' && response.delta) {
          currentResponseHadAudio = true;
          if (streamSid && connection.readyState === WebSocket.OPEN) {
            connection.send(
              JSON.stringify({
                event: 'media',
                streamSid,
                media: { payload: response.delta },
              }),
            );
          }
          if (responseStartTimestampTwilio == null) {
            responseStartTimestampTwilio = latestMediaTimestamp;
          }
          if (response.item_id) lastAssistantItem = response.item_id;
          sendMark();
        }

        if (response.type === 'response.done') {
          currentResponseHadAudio = false;
          lastAssistantItem = null;
          responseStartTimestampTwilio = null;

          if (pendingHangup) {
            if (pendingEndCallId) {
              const callIdToReply = pendingEndCallId;
              pendingEndCallId = null;
              if (openAiWs.readyState === WebSocket.OPEN) {
                openAiWs.send(
                  JSON.stringify({
                    type: 'conversation.item.create',
                    item: {
                      type: 'function_call_output',
                      call_id: callIdToReply,
                      output: JSON.stringify({ ok: true, status: 'hanging_up' }),
                    },
                  }),
                );
                if (needFarewellAfterResponseDone) {
                  needFarewellAfterResponseDone = false;
                  awaitingFarewellResponse = true;
                  openAiWs.send(
                    JSON.stringify({
                      type: 'response.create',
                      response: {
                        tool_choice: 'none',
                        instructions:
                          'Confirma brevemente el cierre y despídete en una sola frase cordial en español de Chile.',
                      },
                    }),
                  );
                } else {
                  sendFarewellDrainMark();
                }
              } else {
                void executeHangup('openai_closed');
              }
            } else if (awaitingFarewellResponse) {
              awaitingFarewellResponse = false;
              sendFarewellDrainMark();
            }
          }
        }

        if (response.type === 'input_audio_buffer.speech_started') {
          handleSpeechStarted();
        }
      } catch (err) {
        console.error('[Voice] Error handling OpenAI message:', err);
      }
    });

    connection.on('message', (message: WebSocket.RawData) => {
      try {
        const data = JSON.parse(message.toString());
        if (data.event === 'media' && data.media?.payload) {
          latestMediaTimestamp = Number(data.media.timestamp) || 0;
          if (!pendingHangup && openAiWs.readyState === WebSocket.OPEN) {
            openAiWs.send(
              JSON.stringify({
                type: 'input_audio_buffer.append',
                audio: data.media.payload,
              }),
            );
          }
        } else if (data.event === 'mark') {
          if (data.mark?.name === 'endCallFarewell') {
            voiceService.appendLog(callContext, 'twilio', 'mark.endCallFarewell_ack');
            setTimeout(() => void executeHangup('farewell_playback_complete'), 500);
          } else if (markQueue.length > 0) {
            markQueue.shift();
          }
        } else if (data.event === 'stop') {
          voiceService.appendLog(callContext, 'twilio', 'stream.stop');
          connection.close();
        }
      } catch {
        voiceService.appendLog(callContext, 'twilio', 'invalid_event');
      }
    });

    connection.on('close', () => {
      clearTimers();
      voiceService.appendLog(callContext, 'twilio', 'ws.close');
      if (callContext.status === 'in-progress') voiceService.markStatus(callContext, 'completed');
      if (openAiWs.readyState === WebSocket.OPEN) openAiWs.close();
    });

    openAiWs.on('close', () => {
      clearTimers();
      log('ws.close');
    });

    openAiWs.on('error', (error) => {
      log('ws.error', String(error));
      console.error('[Voice] OpenAI WS error:', error);
    });
  }
}
