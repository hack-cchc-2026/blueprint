import twilio from 'twilio';
import type { AutomationStep } from './types';
import { getWaStatus, sendLiveWhatsAppMessage } from './whatsapp';

export interface IntegrationStatus {
  openaiConfigured: boolean;
  openaiModel: string;
  twilioConfigured: boolean;
  twilioPhoneNumber: string;
  whatsappConfigured: boolean;
  whatsappConnected: boolean;
  whatsappPhone: string | null;
  whatsappMode: string;
}

export function getIntegrationStatus(): IntegrationStatus {
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioKeySid = (process.env.TWILIO_API_KEY_SID || '').trim();
  const twilioKeySecret = (process.env.TWILIO_API_KEY_SECRET || '').trim();
  const twilioAuthToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioPhone = (process.env.TWILIO_PHONE_NUMBER || '').trim();
  const wa = getWaStatus();

  const twilioConfigured = Boolean(
    twilioSid && twilioPhone && ((twilioKeySid && twilioKeySecret) || twilioAuthToken),
  );

  return {
    openaiConfigured: openaiKey.length > 10,
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    twilioConfigured,
    twilioPhoneNumber: twilioPhone || 'No configurado',
    whatsappConfigured: true,
    whatsappConnected: wa.status === 'ready',
    whatsappPhone: wa.connectedPhone,
    whatsappMode:
      wa.status === 'ready'
        ? `whatsapp-web.js (${wa.connectedPhone || 'Conectado'})`
        : 'Escanea QR en Configuración',
  };
}

export function normalizeChilePhone(phone: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.startsWith('56')) return `+${digits}`;
  if (digits.length === 9 && digits.startsWith('9')) return `+56${digits}`;
  return phone.startsWith('+') ? phone : `+${digits}`;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface DispatchResult {
  ok: boolean;
  mode: 'live_twilio' | 'live_whatsapp_js' | 'whatsapp_deeplink' | 'simulated';
  externalRef?: string;
  waDeepLink?: string;
  detail: string;
}

async function resolvePublicBaseUrl(): Promise<string> {
  // Prefer live local ngrok tunnel if running on 127.0.0.1:4040
  try {
    const res = await fetch('http://127.0.0.1:4040/api/tunnels', {
      cache: 'no-store',
      signal: AbortSignal.timeout(1200),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        tunnels?: Array<{ public_url?: string; proto?: string }>;
      };
      const httpsTunnel = data.tunnels?.find((t) => t.public_url?.startsWith('https://'));
      if (httpsTunnel?.public_url) {
        return httpsTunnel.public_url.replace(/\/+$/, '');
      }
    }
  } catch {
    // fallback to env
  }
  return (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}

export async function dispatchAutomationStep(
  step: AutomationStep,
  options?: { dryRun?: boolean; flowId?: string },
): Promise<DispatchResult> {
  const to = normalizeChilePhone(step.phone);
  const digitsOnly = to.replace(/[^\d]/g, '');
  const waDeepLink = `https://wa.me/${digitsOnly}?text=${encodeURIComponent(step.message)}`;

  if (options?.dryRun) {
    return {
      ok: true,
      mode: 'simulated',
      waDeepLink,
      detail: `Prueba simulada a ${step.contactName} (${to}) por ${step.channel}.`,
    };
  }

  // 1. CALL channel -> Twilio Voice real using .env
  if (step.channel === 'CALL') {
    const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
    const apiKeySid = (process.env.TWILIO_API_KEY_SID || '').trim();
    const apiKeySecret = (process.env.TWILIO_API_KEY_SECRET || '').trim();
    const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    const fromNumber = (process.env.TWILIO_PHONE_NUMBER || '').trim();

    if (accountSid && fromNumber && ((apiKeySid && apiKeySecret) || authToken)) {
      try {
        const client =
          apiKeySid && apiKeySecret
            ? twilio(apiKeySid, apiKeySecret, { accountSid })
            : twilio(accountSid, authToken);

        const publicBase = await resolvePublicBaseUrl();
        let twiml: string;
        if (publicBase) {
          const gatherAction = `${publicBase}/api/voice/gather?flowId=${encodeURIComponent(options?.flowId || '')}&stepId=${encodeURIComponent(step.id)}&turn=1`;
          twiml = `<Response><Gather input="speech" language="es-CL" hints="sí, no, no puedo, confirmado, atrasado, falta, lunes" speechTimeout="auto" timeout="10" action="${escapeXml(gatherAction)}" method="POST"><Say language="es-MX" voice="Polly.Mia">${escapeXml(step.message)} Por favor dime claramente sí o no. Te escucho.</Say></Gather><Say language="es-MX" voice="Polly.Mia">No alcancé a escucharte, te enviaremos el resumen por WhatsApp. Hasta luego.</Say><Hangup/></Response>`;
        } else {
          twiml = `<Response><Say language="es-MX" voice="Polly.Mia">${escapeXml(step.message)}</Say><Pause length="5"/></Response>`;
        }

        const call = await client.calls.create({
          to,
          from: fromNumber,
          twiml,
        });

        return {
          ok: true,
          mode: 'live_twilio',
          externalRef: call.sid,
          detail: `Llamada real iniciada vía Twilio (${call.sid}) hacia ${step.contactName} (${to}).`,
        };
      } catch (err) {
        return {
          ok: false,
          mode: 'simulated',
          detail: `Twilio devolvió error: ${err instanceof Error ? err.message : 'desconocido'}.`,
        };
      }
    }

    return {
      ok: true,
      mode: 'simulated',
      detail: `Credenciales Twilio incompletas en .env; llamada registrada en espera para ${step.contactName} (${to}).`,
    };
  }

  // 2. WHATSAPP / ESCALATE -> use live whatsapp-web.js if QR is connected!
  const waLive = await sendLiveWhatsAppMessage(to, step.message, step.contactName);
  if (waLive.sent) {
    return {
      ok: true,
      mode: 'live_whatsapp_js',
      externalRef: waLive.messageId,
      waDeepLink,
      detail: `WhatsApp REAL enviado vía whatsapp-web.js a ${step.contactName} (${to}). Esperando respuesta.`,
    };
  }

  return {
    ok: true,
    mode: 'whatsapp_deeplink',
    waDeepLink,
    detail: `WhatsApp Web no conectado aún (${waLive.error || 'escanea QR en Configuración'}). Enlace directo preparado para ${step.contactName} (${to}).`,
  };
}
