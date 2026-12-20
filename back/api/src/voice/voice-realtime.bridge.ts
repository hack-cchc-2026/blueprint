import type { IncomingMessage } from 'http';
import type { INestApplication } from '@nestjs/common';
import WebSocket, { WebSocketServer } from 'ws';
import { z } from 'zod';
import { trialDurationSeconds, trialObjective } from '@destraba/shared';
import { VoiceService, type VoiceCallContext } from './voice.service';

const availabilitySummary =
  'Resume en español solo la disponibilidad y los plazos estimados que indicó la persona. Conserva sus dudas y condiciones. No infieras compromisos ni cantidades.';

const endCallTool = (informational: boolean) => ({
  type: 'function',
  name: 'end_call',
  strict: true,
  description:
    'Finaliza y corta la llamada telefónica cuando el interlocutor se despide (por ejemplo: chao, adiós, hasta luego, eso sería todo, listo gracias) o pide terminar la llamada.',
  parameters: {
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        description: 'Motivo breve del término de la llamada.',
      },
      summary: {
        type: 'string',
        description: informational ? availabilitySummary :
          'Resumen breve en español de lo conversado, acuerdos, avances o bloqueos reportados.',
      },
    },
    additionalProperties: false,
    required: ['reason', 'summary'],
  },
});

const endCallArgs = z.object({ reason: z.string().trim().min(1), summary: z.string().trim().min(1) });

const trialClosingRule =
  'Solo cierra si la persona se despide claramente o pide cortar. El silencio, confirmar que escucha, decir «listo» o dar las gracias por sí solos no son una despedida.';

// A sound check or an acknowledgement alone must never end the demo.
const acknowledgements = new Set([
  'sí', 'si', 'ok', 'ya', 'listo', 'gracias', 'muchas', 'perfecto', 'dale', 'bien',
  'te', 'se', 'oye', 'oigo', 'escucho', 'escucha', 'fuerte', 'y', 'claro', 'hola',
]);

function isAcknowledgement(reply: string) {
  const words = reply.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.every(word => acknowledgements.has(word));
}

function supplierObjective(ctx?: VoiceCallContext) {
  return /\b(?:despach|entreg|llegada|proveedor|salida de planta)/i.test(ctx?.objective ?? '');
}

function availabilityTrial(ctx?: VoiceCallContext) {
  if (!ctx?.trial || !ctx.objective) return false;
  // The operator can also enter an objective directly in the voice panel.
  const objective = ctx.objective;
  return objective.startsWith('Consulta informativa de disponibilidad y plazos.') ||
    (/\bdisponibilidad\b/i.test(objective) && /\bplazos?\b/i.test(objective) &&
      /\bsin\s+(?:(?:asumir|indicar|mencionar|pedir|definir|solicitar)\s+)?cantidad(?:es)?\b/i.test(objective));
}

const focusedConversation = 'Si algo no queda claro, pide una aclaración concreta sobre el dato que falta. No respondas a temas ajenos a la consulta. Retoma la pregunta pendiente sin comentar la distracción. Si la persona no sabe o no quiere responder, no insistas. Al finalizar, confirma que recibiste su respuesta y dale las gracias una sola vez.';

function buildSystemInstructions(ctx?: VoiceCallContext): string {
  // This inquiry is independent of the disputed quantity. It cannot inherit
  // prompts for evidence of a delivery commitment, even if it mentions delivery.
  if (availabilityTrial(ctx)) {
    return [
      'Eres el asistente de IA de Dextraba. Habla en español natural de Chile, con frases breves y una sola pregunta por turno. Espera cada respuesta.',
      focusedConversation,
      'Es una prueba informativa sin pedido real. Pregunta por la disponibilidad del material indicado y el plazo estimado de entrega a obra. Si corresponde, consulta el rango horario aproximado.',
      'No pidas, supongas ni menciones cantidades. Si te preguntan cuánto se necesita, explica que la cantidad está por definir y pide solo una orientación general.',
      'No solicites cotizaciones ni reservas. No autorices gastos, no cierres tratos ni presentes una estimación como compromiso.',
      'Si falta información, acepta la incertidumbre. Antes de terminar pregunta «¿Te queda alguna duda?» y escucha la respuesta.',
      'Si se despide o pide terminar, respeta su decisión de inmediato y delega el cierre al asistente de apoyo. Despídete con «Gracias por tu tiempo, ¡chao!».',
      trialClosingRule,
      ctx?.objective,
    ].join(' ');
  }
  const base = [
    focusedConversation,
    'Eres el asistente de voz de Destraba, una plataforma chilena de gestión de obras y destrabe de proyectos de construcción.',
    'Habla siempre en español natural de Chile, con tono profesional, claro, cordial y conciso (respuestas breves de 1 o 2 frases, ideales para teléfono).',
    'Ayuda a recopilar estado de avance, bloqueos, permisos o coordinaciones en obra.',
    'No autorices compras, pagos ni sobrecostos. No des por recibido un material por una promesa de despacho.',
    'Cuando la persona se despida o pida terminar, delega el cierre al asistente de apoyo.',
    ctx?.trial
      ? 'Tras confirmar el cierre di solo «Gracias por tu tiempo, ¡chao!». No repitas el resumen.'
      : 'Tras su confirmación, resume lo acordado y despídete en una sola frase breve.',
    'No delegues otras tareas ni anuncies el proceso de cierre.',
  ];

  if (ctx?.trial) {
    base.push(
      'Es un ensayo con datos ficticios. No solicites datos privados ni hagas gestiones reales.',
      'Haz una sola pregunta por turno y espera la respuesta. Escucha, responde solo sus preguntas sobre la gestión de obra y adapta la siguiente pregunta a lo que te cuente.',
      !ctx.objective || ctx.objective === trialObjective
        ? 'Explora qué avanzó, qué le falta y cómo podría resolverlo. Si no hay bloqueos, pregunta por el siguiente hito.'
        : 'Limítate al objetivo de este ensayo.',
      'Resume la propuesta y pide que la corrija o confirme. Espera su respuesta sin abrir otros temas.',
      trialClosingRule,
    );
  } else if (ctx?.tenantName) {
    base.push(`Constructora / organización: ${ctx.tenantName}.`);
  }
  if (ctx?.projectName) {
    base.push(`Obra / proyecto en consulta: ${ctx.projectName}.`);
  }
  if (ctx?.objective) {
    base.push(`Objetivo específico de esta llamada: ${ctx.objective}`);
    if (supplierObjective(ctx)) {
      base.push(
        'Para confirmar un despacho, pide al proveedor que indique la cantidad con su unidad, la fecha con día y mes y la franja horaria. Distingue salida de planta de llegada a obra y entrega parcial de total.',
        'Pregunta solo por los datos que faltan, uno por turno. Repite lo entendido y espera que lo valide o corrija. Si solo indica disponibilidad, duda o rechaza el pedido, no infieras un acuerdo.',
        'Si pide que no lo contacten de nuevo, respeta su decisión y despídete.',
      );
    }
  }

  return base.join(' ');
}

function buildGreetingPrompt(ctx?: VoiceCallContext): string {
  if (availabilityTrial(ctx)) {
    return 'Preséntate como asistente de IA de Dextraba. Di brevemente que es una prueba sin pedido real. Pregunta por la disponibilidad del material indicado, nombrándolo sin mencionar cantidades. Espera la respuesta antes de preguntar por el plazo estimado de entrega.';
  }
  if (ctx?.trial) {
    if (supplierObjective(ctx)) {
      return 'Preséntate como asistente de IA de Dextraba. Explica que es una prueba de coordinación de obra que no genera un pedido real. Pregunta si pueden simular la entrega indicada en tu objetivo y espera su respuesta.';
    }
    const opening = !ctx.objective || ctx.objective === trialObjective
      ? 'Pregunta «¿Cómo les fue hoy en la obra?»'
      : 'Haz una pregunta abierta sobre el objetivo de la llamada sin leer las instrucciones.';
    return `Preséntate como asistente de IA de Destraba e invita a simular una obra ficticia. ${opening}`;
  }
  if (ctx?.objective) {
    const projectPart = ctx.projectName ? ` por la obra ${ctx.projectName}` : '';
    return `Saluda en una frase corta presentándote como el asistente de voz de Destraba${projectPart} e introduce el motivo de la llamada: ${ctx.objective}`;
  }
  return 'Saluda brevemente diciendo: "Hola, te habla el asistente de voz de Destraba. ¿En qué te puedo ayudar hoy con tu obra?"';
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
    // Only open the model connection after Twilio identifies the signed call.
    const startDeadline = setTimeout(() => connection.close(1008, 'Missing start'), 10_000);
    connection.once('close', () => clearTimeout(startDeadline));
    connection.on('error', () => connection.close());
    async function bindCall(message: WebSocket.RawData) {
      try {
        const data = JSON.parse(message.toString());
        if (data.event === 'connected') return;
        const start = data.start;
        if (data.event !== 'start' || !start?.customParameters?.contextId) {
          connection.close(1008, 'Invalid call');
          return;
        }
        connection.off('message', bindCall);
        const call = await voiceService.bindStream(start.customParameters.contextId, start.callSid, start.streamSid);
        clearTimeout(startDeadline);
        if (connection.readyState !== WebSocket.OPEN) {
          voiceService.markStatus(call, 'completed');
          return;
        }
        startLiveBridge(connection, call);
      } catch {
        connection.close(1008, 'Invalid start');
      }
    }
    connection.on('message', bindCall);
  });

  function startLiveBridge(connection: WebSocket, callContext: VoiceCallContext) {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) {
      voiceService.markStatus(callContext, 'failed');
      connection.close();
      return;
    }

    const model = voiceService.liveModel;
    const backendModel = process.env.OPENAI_LIVE_BACKEND_MODEL?.trim() || 'gpt-6-luna';
    const streamSid = callContext.streamSid;
    const live = new WebSocket('wss://api.openai.com/v1/live/sessions', {
      handshakeTimeout: 10_000,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const send = (event: object) => live.send(JSON.stringify(event));
    const log = (event: string, detail?: string) =>
      voiceService.appendLog(callContext, 'openai', event, detail);

    let phase: 'starting' | 'active' | 'closing' | 'closed' = 'starting';
    let startupTimer: NodeJS.Timeout | undefined;
    let closeTimer: NodeJS.Timeout | undefined;
    let hangupTimer: NodeJS.Timeout | undefined;
    let quietTimer: NodeJS.Timeout | undefined;
    let wrapUpTimer: NodeJS.Timeout | undefined;
    let pendingMark: string | undefined;
    let markNumber = 0;
    let ending = false;
    let hangingUp = false;
    let sentAudio = false;
    let receivedAudio = false;
    const earlyAudio: string[] = [];

    function clearTimers() {
      clearTimeout(startupTimer);
      clearTimeout(closeTimer);
      clearTimeout(hangupTimer);
      clearTimeout(quietTimer);
      clearTimeout(wrapUpTimer);
    }

    function finishSession() {
      if (phase === 'closed') return;
      if (phase === 'closing' && !callContext.transcript.some(turn => turn.role === 'user' && turn.text.trim())) {
        log('transcript.input_missing');
      }
      phase = 'closed';
      clearTimers();
      if (live.readyState === WebSocket.OPEN || live.readyState === WebSocket.CONNECTING) {
        live.close();
      }
      if (connection.readyState === WebSocket.OPEN && !hangingUp) {
        voiceService.markStatus(callContext, 'failed');
        connection.close(1011, 'Voice connection lost');
      }
    }

    connection.on('close', () => {
      clearTimers();
      voiceService.appendLog(callContext, 'twilio', 'ws.close');
      if (callContext.status === 'in-progress') voiceService.markStatus(callContext, 'completed');
      if (phase !== 'active' || live.readyState !== WebSocket.OPEN) {
        finishSession();
        return;
      }
      // Keep receiving late transcript fragments and final usage until session.closed.
      phase = 'closing';
      closeTimer = setTimeout(() => {
        log('session.close_timeout');
        finishSession();
      }, 15_000);
      send({ type: 'session.close' });
    });

    live.on('open', () => {
      log('ws.open');
      startupTimer = setTimeout(() => {
        log('session.start_timeout');
        finishSession();
      }, 10_000);
      log('session.start', `model=${model} voice=${callContext.voice} backend=${backendModel}`);
      const informational = availabilityTrial(callContext);
      const tool = endCallTool(informational);
      send({
        type: 'session.start',
        session: {
          model,
          instructions: buildSystemInstructions(callContext),
          input: [{
            type: 'message',
            role: 'developer',
            content: [{
              type: 'input_text',
              text: `Comienza ahora en español de Chile. ${buildGreetingPrompt(callContext)} Luego escucha.`,
            }],
          }],
          audio: {
            format: { type: 'audio/pcmu', rate: 8000 },
            output: { voice: callContext.voice },
          },
          delegation: {
            type: 'responses',
            responses: {
              model: backendModel,
              instructions: [
                'Solo gestiona el cierre de llamadas. Si el interlocutor se despide o pide terminar, usa end_call una sola vez.',
                informational ? availabilitySummary : 'Resume en español solo lo conversado, incluidos acuerdos, avances y bloqueos.',
                'Cuando end_call devuelva hanging_up, confirma el cierre e indica al asistente de voz que se despida brevemente.',
                ...(callContext.trial ? [
                  trialClosingRule,
                  'Guarda el resumen solo en la herramienta. No lo repitas en voz alta.',
                  'Si recibes continue, deja que siga la conversación sin volver a intentar el cierre.',
                ] : []),
                'Si la persona quiere seguir hablando, no cierres la llamada.',
              ].join(' '),
              tools: [callContext.trial ? { ...tool, description: trialClosingRule } : tool],
              tool_choice: 'auto',
              parallel_tool_calls: false,
            },
          },
        },
      });
    });

    async function hangup(trigger: string) {
      if (hangingUp || connection.readyState !== WebSocket.OPEN) return;
      hangingUp = true;
      clearTimeout(hangupTimer);
      clearTimeout(quietTimer);
      voiceService.appendLog(callContext, 'system', 'call.auto_hangup', trigger);
      if (callContext.callSid) {
        await voiceService.hangupCall(callContext.callSid, callContext, callContext.endedReason);
      }
      if (connection.readyState === WebSocket.OPEN) connection.close();
    }

    function replyToEndCall(callId: string, status: 'continue' | 'hanging_up') {
      send({
        type: 'response.item.create',
        item: { type: 'function_call_output', call_id: callId, output: JSON.stringify({ status }) },
      });
      send({ type: 'response.create' });
    }

    function handleEndCall(callId: string, args: string) {
      if (ending || !callId) return;
      if (callContext.trial) {
        const lastReply = [...callContext.transcript].reverse().find(t => t.role === 'user')?.text;
        if (!lastReply || isAcknowledgement(lastReply)) {
          replyToEndCall(callId, 'continue');
          return;
        }
      }
      const result = endCallArgs.safeParse(JSON.parse(args));
      if (!result.success) {
        log('tool.invalid_end_call');
        return;
      }
      ending = true;
      voiceService.setCallMetadata(callContext, {
        summary: result.data.summary,
        endedReason: result.data.reason,
      });
      log('tool.end_call');
      replyToEndCall(callId, 'hanging_up');
      hangupTimer = setTimeout(() => void hangup('safety_timeout'), callContext.trial ? 18_000 : 9000);
    }

    function forwardAudio(payload: string) {
      if (hangingUp || connection.readyState !== WebSocket.OPEN) return;
      connection.send(JSON.stringify({ event: 'media', streamSid, media: { payload } }));
      if (!sentAudio) {
        sentAudio = true;
        voiceService.appendLog(callContext, 'twilio', 'audio.sent');
      }
      // Live has no speech-done event and can keep streaming silence. In μ-law
      // the lower seven bits approach 127 as the amplitude approaches zero.
      if (!ending || !Buffer.from(payload, 'base64').some(byte => (byte & 0x7f) < 112)) return;
      pendingMark = undefined;
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => {
        if (connection.readyState !== WebSocket.OPEN || hangingUp) return;
        pendingMark = `endCallFarewell-${++markNumber}`;
        connection.send(JSON.stringify({ event: 'mark', streamSid, mark: { name: pendingMark } }));
        voiceService.appendLog(callContext, 'twilio', 'mark.endCallFarewell_sent');
      }, 800);
    }

    function appendAudio(audio: string) {
      send({ type: 'session.input_audio.append', audio });
      if (!receivedAudio) {
        receivedAudio = true;
        voiceService.appendLog(callContext, 'twilio', 'audio.received');
      }
    }

    live.on('message', (data: WebSocket.RawData) => {
      if (phase === 'closed') return;
      try {
        const event = JSON.parse(data.toString());
        switch (event.type) {
          case 'session.started':
            if (phase !== 'starting') return;
            clearTimeout(startupTimer);
            phase = 'active';
            log('session.started');
            if (callContext.trial) {
              wrapUpTimer = setTimeout(() => {
                if (phase !== 'active' || ending || live.readyState !== WebSocket.OPEN) return;
                send({
                  type: 'session.instructions.append',
                  content: availabilityTrial(callContext)
                    ? 'Queda poco tiempo. Si aún no lo hiciste, pregunta si le queda alguna duda y escucha su respuesta. Respeta una despedida inmediata.'
                    : 'Quedan menos de 30 segundos de ensayo. Avisa que queda poco tiempo, resume lo conversado y pregunta si desea agregar algo antes de cerrar.',
                });
              }, (trialDurationSeconds - 30) * 1000);
            }
            for (const audio of earlyAudio) appendAudio(audio);
            earlyAudio.length = 0;
            break;
          case 'session.input_transcript.delta':
          case 'session.output_transcript.delta':
            voiceService.appendLiveTranscript(
              callContext, event.type === 'session.input_transcript.delta' ? 'user' : 'assistant',
              event.delta, event.start_ms, event.end_ms,
            );
            break;
          case 'session.output_audio.delta':
            if (phase === 'active' && event.delta) forwardAudio(event.delta);
            break;
          case 'response.event': {
            const { type, item } = event.event;
            if (phase === 'active' && type === 'response.output_item.done' &&
                item?.type === 'function_call' && item.name === 'end_call') {
              handleEndCall(item.call_id, item.arguments);
            }
            if (type === 'response.failed') log('response.failed');
            break;
          }
          case 'error':
            log('error', 'OpenAI rechazó la solicitud de voz.');
            if (phase === 'starting' || event.error?.code === 'responses_validation_failed') finishSession();
            break;
          case 'session.closed':
            log('session.closed', `reason=${event.reason} seconds=${event.usage?.seconds ?? '-'}`);
            finishSession();
            break;
        }
      } catch {
        log('invalid_event');
      }
    });

    connection.on('message', (message: WebSocket.RawData) => {
      try {
        const data = JSON.parse(message.toString());
        if (data.event === 'stop') {
          voiceService.appendLog(callContext, 'twilio', 'stream.stop');
          connection.close();
        } else if (data.event === 'mark' && pendingMark && data.mark?.name === pendingMark) {
          pendingMark = undefined;
          voiceService.appendLog(callContext, 'twilio', 'mark.endCallFarewell_ack');
          void hangup('farewell_playback_complete');
        } else if (data.event === 'media' && data.media?.payload && !hangingUp) {
          // Keep the input clock running through the greeting and farewell.
          if (phase === 'starting') {
            // Retain at most one second of Twilio's 20 ms frames during setup.
            if (earlyAudio.length === 50) earlyAudio.shift();
            earlyAudio.push(data.media.payload);
          } else if (phase === 'active' && live.readyState === WebSocket.OPEN) {
            appendAudio(data.media.payload);
          }
        }
      } catch {
        voiceService.appendLog(callContext, 'twilio', 'invalid_event');
      }
    });

    live.on('close', () => {
      log('ws.close');
      finishSession();
    });
    live.on('error', () => {
      log('ws.error', 'No se pudo mantener la conexión de voz.');
      finishSession();
    });
  }
}
