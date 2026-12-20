import { NextResponse } from 'next/server';
import { analyzeContactReplyWithAI } from '@/lib/ai-reply';
import { verifyTwilioWebhookSignature } from '@/lib/auth';
import { recordAudit } from '@/lib/db';
import { notifyChiefSummary } from '@/lib/notify-chief';
import { triggerAgnosticRecovery } from '@/lib/recovery';
import { readState, writeState } from '@/lib/store';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function twimlResponse(xmlBody: string) {
  return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response>${xmlBody}</Response>`, {
    status: 200,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
  });
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const flowId = url.searchParams.get('flowId') || '';
  const stepId = url.searchParams.get('stepId') || '';
  const turn = Number(url.searchParams.get('turn') || '1');
  const stage = url.searchParams.get('stage') || 'initial'; // 'initial' | 'confirm'
  const proposedIntent = url.searchParams.get('proposed') || ''; // 'confirmed' | 'blocked'
  const firstSpeech = url.searchParams.get('firstSpeech') || '';

  const formData = await req.formData().catch(() => null);
  const formParams: Record<string, string> = {};
  if (formData) {
    for (const [k, v] of formData.entries()) {
      formParams[k] = String(v);
    }
  }

  const sigCheck = verifyTwilioWebhookSignature(req, formParams);
  if (!sigCheck.valid) {
    await recordAudit('twilio-webhook', 'security.signature_rejected', 'Firma X-Twilio-Signature inválida');
    return new NextResponse('Invalid Twilio Signature', { status: 403 });
  }

  const speechResult = String(formParams.SpeechResult || '').trim();

  if (!speechResult) {
    if (turn >= 3) {
      return twimlResponse(
        `<Say language="es-MX" voice="Polly.Mia">No logré escucharte con claridad, te enviaremos el detalle por WhatsApp. Muchas gracias y hasta luego.</Say><Hangup/>`,
      );
    }
    const nextAction = `/api/voice/gather?flowId=${encodeURIComponent(flowId)}&stepId=${encodeURIComponent(stepId)}&turn=${turn + 1}&stage=${encodeURIComponent(stage)}&proposed=${encodeURIComponent(proposedIntent)}&firstSpeech=${encodeURIComponent(firstSpeech)}`;
    return twimlResponse(
      `<Gather input="speech" language="es-CL" hints="sí, no, correcto, no puedo, confirmado, atrasado" speechTimeout="auto" timeout="8" action="${escapeXml(nextAction)}" method="POST"><Say language="es-MX" voice="Polly.Mia">Disculpa, no alcancé a escucharte bien. ¿Me confirmas claramente con un sí o un no?</Say></Gather><Say language="es-MX" voice="Polly.Mia">Gracias, quedamos atentos por WhatsApp.</Say><Hangup/>`,
    );
  }

  const state = readState();
  const flow = state.automations.find((a) => a.id === flowId);
  const step = flow?.steps.find((s) => s.id === stepId);

  if (!flow || !step) {
    return twimlResponse(
      `<Say language="es-MX" voice="Polly.Mia">Perfecto, muchas gracias por tu tiempo. Que tengas un excelente día.</Say><Hangup/>`,
    );
  }

  const now = new Date().toISOString();
  const task = state.lookahead.find((t) => t.id === flow.taskId);
  const targetIdSet = new Set(step.targetChecklistItemIds);
  const linkedItems = task
    ? task.checklist.filter((c) => targetIdSet.size === 0 || targetIdSet.has(c.id))
    : [];

  // STAGE 1: First answer -> Analyze with AI, then ALWAYS ask for explicit verbal confirmation before modifying the checklist!
  if (stage === 'initial') {
    const analysis = await analyzeContactReplyWithAI({
      contactName: step.contactName,
      contactRole: step.contactRole,
      projectName: state.project.name,
      taskTitle: flow.taskTitle,
      taskZone: task?.zone || 'Baño Piso 4',
      quantityNote: task?.quantityNote,
      plannedDate: task?.plannedDate || '2026-12-21',
      originalPrompt: step.message,
      replyText: speechResult,
      linkedItems,
    });

    flow.logs.unshift({
      timestamp: now,
      text: `[Llamada IA · Turno 1] ${step.contactName} dijo: "${speechResult}". Pidiendo confirmación explícita antes de actualizar tablero.`,
      tone: 'info',
    });
    flow.updatedAt = now;
    writeState(state);

    // If contact asked a question, answer it and stay in initial stage
    if (analysis.intent === 'question' && turn < 4) {
      const nextAction = `/api/voice/gather?flowId=${encodeURIComponent(flowId)}&stepId=${encodeURIComponent(stepId)}&turn=${turn + 1}&stage=initial`;
      return twimlResponse(
        `<Gather input="speech" language="es-CL" hints="sí, no, no puedo, confirmado, atrasado" speechTimeout="auto" timeout="10" action="${escapeXml(nextAction)}" method="POST"><Say language="es-MX" voice="Polly.Mia">${escapeXml(analysis.followUpReply)}</Say></Gather><Say language="es-MX" voice="Polly.Mia">Gracias, te enviamos el resumen por WhatsApp.</Say><Hangup/>`,
      );
    }

    // Always confirm explicitly before liberating or blocking!
    const proposed = analysis.intent === 'confirmed' ? 'confirmed' : 'blocked';
    const confirmPrompt =
      proposed === 'confirmed'
        ? `Para confirmar bien: entendí que SÍ cumples con lo solicitado para el lunes a las 8 de la mañana. ¿Es correcto? Dime sí para confirmar, o no si hay algún problema.`
        : `Para confirmar bien: entendí que NO podrás cumplir a tiempo con lo solicitado. ¿Es correcto? Dime sí si efectivamente está trabado, o dime si sí lo tienes disponible.`;

    const nextAction = `/api/voice/gather?flowId=${encodeURIComponent(flowId)}&stepId=${encodeURIComponent(stepId)}&turn=${turn + 1}&stage=confirm&proposed=${encodeURIComponent(proposed)}&firstSpeech=${encodeURIComponent(speechResult)}`;
    return twimlResponse(
      `<Gather input="speech" language="es-CL" hints="sí, correcto, no, no puedo, sí puedo, confirmado" speechTimeout="auto" timeout="10" action="${escapeXml(nextAction)}" method="POST"><Say language="es-MX" voice="Polly.Mia">${escapeXml(confirmPrompt)}</Say></Gather><Say language="es-MX" voice="Polly.Mia">No alcancé a recibir tu confirmación final, dejaremos el ítem pendiente para revisar por WhatsApp. Hasta luego.</Say><Hangup/>`,
    );
  }

  // STAGE 2: Confirmation received -> Analyze combined conversation with AI and apply final decision!
  const combinedReply = `Respuesta inicial: "${firstSpeech}". Ante nuestra pregunta de confirmación ("${proposedIntent === 'confirmed' ? 'entendí que SÍ cumples, ¿es correcto?' : 'entendí que NO podrás cumplir, ¿es correcto?'}"), respondió: "${speechResult}".`;

  const finalAnalysis = await analyzeContactReplyWithAI({
    contactName: step.contactName,
    contactRole: step.contactRole,
    projectName: state.project.name,
    taskTitle: flow.taskTitle,
    taskZone: task?.zone || 'Baño Piso 4',
    quantityNote: task?.quantityNote,
    plannedDate: task?.plannedDate || '2026-12-21',
    originalPrompt: step.message,
    replyText: combinedReply,
    linkedItems,
  });

  step.replyText = `[Voz confirmada] "${firstSpeech}" → "${speechResult}"`;
  step.replyAt = now;
  step.status = 'answered';

  flow.logs.unshift({
    timestamp: now,
    text: `[Llamada IA · ${finalAnalysis.intent.toUpperCase()} CONFIRMADO] ${step.contactName}: "${firstSpeech}" / "${speechResult}" → ${finalAnalysis.summaryNote}`,
    tone: finalAnalysis.intent === 'confirmed' ? 'success' : 'warn',
  });

  if (task && flow.autoUpdateChecklist) {
    const libSet = new Set(finalAnalysis.liberatedItemIds);
    const blkSet = new Set(finalAnalysis.blockedItemIds);
    for (const item of task.checklist) {
      if (libSet.has(item.id)) {
        item.status = 'ok';
        item.source = 'confirmacion_humana';
        item.detail = `Liberada por llamada IA confirmada (${step.contactName}): "${speechResult}"`;
        item.checkedAt = now;
      } else if (blkSet.has(item.id)) {
        item.status = 'blocker';
        item.detail = `Traba confirmada por llamada IA (${step.contactName}): "${firstSpeech}" / "${speechResult}"`;
        item.checkedAt = now;
      }
    }
    if (task.checklist.every((c) => c.status === 'ok')) {
      flow.status = 'resolved';
      await notifyChiefSummary({
        state,
        task,
        flow,
        triggerContactId: step.contactId,
        reason: 'all_liberated',
        detail: finalAnalysis.summaryNote,
      });
    } else if (finalAnalysis.intent === 'blocked') {
      const blockedItems = task.checklist.filter((c) =>
        finalAnalysis.blockedItemIds.length > 0
          ? finalAnalysis.blockedItemIds.includes(c.id)
          : c.status !== 'ok',
      );
      await triggerAgnosticRecovery({
        state,
        flow,
        task,
        failedStep: step,
        failureReason: `${step.contactName} confirmó traba por voz: "${firstSpeech}"`,
        blockedItems,
        autoDispatch: true,
      });
    }
  }

  flow.updatedAt = now;
  writeState(state);

  const closingLine =
    finalAnalysis.intent === 'confirmed'
      ? `Perfecto ${step.contactName}, confirmado entonces. Dejo liberada la restricción en Dextraba. Muchas gracias y hasta luego.`
      : `Entendido ${step.contactName}, dejo registrada la traba en Dextraba para coordinar solución con Jefatura. Muchas gracias por avisar, hasta luego.`;

  return twimlResponse(
    `<Say language="es-MX" voice="Polly.Mia">${escapeXml(closingLine)}</Say><Hangup/>`,
  );
}
