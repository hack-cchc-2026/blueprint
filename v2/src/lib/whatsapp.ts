import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import { analyzeContactReplyWithAI } from './ai-reply';
import { notifyChiefSummary } from './notify-chief';
import { triggerAgnosticRecovery } from './recovery';
import { readState, writeState } from './store';

export type WaConnectionStatus =
  | 'idle'
  | 'initializing'
  | 'qr'
  | 'authenticated'
  | 'ready'
  | 'disconnected'
  | 'error';

export interface WaMessageRecord {
  id: string;
  direction: 'outbound' | 'inbound';
  phone: string;
  contactName?: string;
  text: string;
  timestamp: string;
}

export interface WaStatusSnapshot {
  status: WaConnectionStatus;
  qrDataUrl: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  updatedAt: string;
  recentMessages: WaMessageRecord[];
}

interface WaRuntime {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any | null;
  snapshot: WaStatusSnapshot;
  remoteToPhone: Record<string, string>;
  onInbound?: (fromDigits: string, bodyText: string) => Promise<void>;
}

declare global {
  // eslint-disable-next-line no-var
  var __dextrabaWa: WaRuntime | undefined;
}

function getRuntime(): WaRuntime {
  if (!globalThis.__dextrabaWa) {
    globalThis.__dextrabaWa = {
      client: null,
      remoteToPhone: {},
      snapshot: {
        status: 'idle',
        qrDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: null,
        updatedAt: new Date().toISOString(),
        recentMessages: [],
      },
    };
  }
  if (!globalThis.__dextrabaWa.remoteToPhone) {
    globalThis.__dextrabaWa.remoteToPhone = {};
  }
  return globalThis.__dextrabaWa;
}

function normalizeDigits(phone: string): string {
  const d = phone.replace(/[^\d]/g, '');
  if (d.startsWith('56')) return d;
  if (d.length === 9 && d.startsWith('9')) return `56${d}`;
  return d;
}

function detectChromeExecutable(): string | undefined {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean) as string[];

  return candidates.find((p) => fs.existsSync(p));
}

async function handleInboundReply(fromDigits: string, bodyText: string) {
  try {
    const state = readState();
    const matchedContact = state.contacts.find((c) => {
      const cDigits = normalizeDigits(c.phone);
      return cDigits.slice(-8) === fromDigits.slice(-8);
    });

    const rt = getRuntime();
    rt.snapshot.recentMessages.unshift({
      id: `in-${Date.now()}`,
      direction: 'inbound',
      phone: `+${fromDigits}`,
      contactName: matchedContact?.name,
      text: bodyText,
      timestamp: new Date().toISOString(),
    });
    rt.snapshot.recentMessages = rt.snapshot.recentMessages.slice(0, 30);

    if (!matchedContact) return;

    const now = new Date().toISOString();
    let updated = false;

    for (const flow of state.automations) {
      if (flow.status === 'resolved') continue;
      const step = flow.steps.find(
        (s) =>
          s.contactId === matchedContact.id &&
          (s.status === 'waiting_reply' || s.status === 'sent'),
      );
      if (!step) continue;

      const task = state.lookahead.find((t) => t.id === flow.taskId);
      const targetIdSet = new Set(step.targetChecklistItemIds);
      const linkedItems = task
        ? task.checklist.filter((c) => targetIdSet.size === 0 || targetIdSet.has(c.id))
        : [];

      const analysis = await analyzeContactReplyWithAI({
        contactName: matchedContact.name,
        contactRole: matchedContact.role,
        projectName: state.project.name,
        taskTitle: flow.taskTitle,
        taskZone: task?.zone || 'Baño Piso 4',
        quantityNote: task?.quantityNote,
        plannedDate: task?.plannedDate || '2026-12-21',
        originalPrompt: step.message,
        replyText: bodyText,
        linkedItems,
      });

      step.replyText = bodyText;
      step.replyAt = now;

      if (analysis.intent === 'question') {
        flow.logs.unshift({
          timestamp: now,
          text: `[IA] ${matchedContact.name} pidió aclaración ("${bodyText}"). Agente respondió automáticamente con el detalle.`,
          tone: 'info',
        });
      } else {
        if (analysis.intent === 'confirmed' || analysis.intent === 'blocked') {
          step.status = 'answered';
        }
        flow.logs.unshift({
          timestamp: now,
          text: `[IA · ${analysis.intent.toUpperCase()}] ${analysis.summaryNote}`,
          tone:
            analysis.intent === 'confirmed'
              ? 'success'
              : analysis.intent === 'partial'
                ? 'info'
                : 'warn',
        });

        if (task && flow.autoUpdateChecklist) {
          const libSet = new Set(analysis.liberatedItemIds);
          const blkSet = new Set(analysis.blockedItemIds);
          for (const item of task.checklist) {
            if (libSet.has(item.id)) {
              item.status = 'ok';
              item.source = 'confirmacion_humana';
              item.detail = `Liberada (análisis IA · ${matchedContact.name}): "${bodyText}"`;
              item.checkedAt = now;
            } else if (blkSet.has(item.id)) {
              item.status = 'blocker';
              item.detail = `Restricción activa (análisis IA · ${matchedContact.name}): "${bodyText}"`;
              item.checkedAt = now;
            }
          }
          if (task.checklist.every((c) => c.status === 'ok')) {
            flow.status = 'resolved';
            await notifyChiefSummary({
              state,
              task,
              flow,
              triggerContactId: matchedContact.id,
              reason: 'all_liberated',
              detail: analysis.summaryNote,
            });
          } else if (analysis.intent === 'blocked') {
            const blockedItems = task.checklist.filter((c) =>
              analysis.blockedItemIds.length > 0
                ? analysis.blockedItemIds.includes(c.id)
                : c.status !== 'ok',
            );
            await triggerAgnosticRecovery({
              state,
              flow,
              task,
              failedStep: step,
              failureReason: `${matchedContact.name} respondió por WhatsApp: "${bodyText}"`,
              blockedItems,
              autoDispatch: true,
            });
          }
        }
      }

      if (analysis.followUpReply) {
        await sendLiveWhatsAppMessage(
          matchedContact.phone,
          analysis.followUpReply,
          matchedContact.name,
        );
      }

      flow.updatedAt = now;
      updated = true;
    }

    if (updated) {
      writeState(state);
    }
  } catch (err) {
    console.error('[WA Inbound] Error:', err);
  }
}

export function getWaStatus(): WaStatusSnapshot {
  const rt = getRuntime();
  rt.onInbound = handleInboundReply;
  return rt.snapshot;
}

export async function startWhatsAppClient(): Promise<WaStatusSnapshot> {
  const rt = getRuntime();
  if (
    rt.client &&
    (rt.snapshot.status === 'initializing' ||
      rt.snapshot.status === 'qr' ||
      rt.snapshot.status === 'authenticated' ||
      rt.snapshot.status === 'ready')
  ) {
    return rt.snapshot;
  }

  rt.snapshot = {
    ...rt.snapshot,
    status: 'initializing',
    qrDataUrl: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };

  try {
    // Dynamic import so Next.js only loads whatsapp-web.js at runtime on server
    const wwebjs = await import('whatsapp-web.js');
    const ClientCtor = wwebjs.Client || wwebjs.default?.Client;
    const LocalAuthCtor = wwebjs.LocalAuth || wwebjs.default?.LocalAuth;

    const clientId = process.env.WA_CLIENT_ID || 'dextraba-v2';
    const authPath = path.join(process.cwd(), 'data', '.wwebjs_auth');
    const sessionDir = path.join(authPath, `session-${clientId}`);
    for (const lock of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      fs.rmSync(path.join(sessionDir, lock), { force: true });
    }

    const executablePath = detectChromeExecutable();
    const authStrategy = new LocalAuthCtor({
      clientId,
      dataPath: authPath,
    });

    const client = new ClientCtor({
      authStrategy,
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      puppeteer: {
        headless: true,
        handleSIGINT: false,
        handleSIGTERM: false,
        executablePath,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--no-first-run',
          '--disable-gpu',
        ],
      },
    });

    if (typeof authStrategy.afterBrowserInitialized === 'function') {
      const afterLaunch = authStrategy.afterBrowserInitialized.bind(authStrategy);
      authStrategy.afterBrowserInitialized = async () => {
        await afterLaunch();
        const page = client.pupPage;
        if (!page) return;
        try {
          const cookies = await page.cookies('https://web.whatsapp.com/');
          for (const { name, domain, path: cookiePath } of cookies) {
            if (name === 'wa_ul') {
              await page.deleteCookie({ name, domain, path: cookiePath });
            }
          }
        } catch {
          // ignore cookie cleanup errors
        }
      };
    }

    client.on('qr', async (qr: string) => {
      try {
        const dataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
        rt.snapshot = {
          ...rt.snapshot,
          status: 'qr',
          qrDataUrl: dataUrl,
          lastError: null,
          updatedAt: new Date().toISOString(),
        };
      } catch (err) {
        rt.snapshot.lastError = err instanceof Error ? err.message : 'Error generando QR';
      }
    });

    client.on('authenticated', () => {
      rt.snapshot = {
        ...rt.snapshot,
        status: 'authenticated',
        qrDataUrl: null,
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
    });

    client.on('ready', () => {
      const info = client.info;
      rt.snapshot = {
        ...rt.snapshot,
        status: 'ready',
        qrDataUrl: null,
        connectedPhone: info?.wid?.user ? `+${info.wid.user}` : 'Conectado',
        connectedName: info?.pushname || 'WhatsApp Web',
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
    });

    client.on('auth_failure', (msg: string) => {
      rt.snapshot = {
        ...rt.snapshot,
        status: 'error',
        qrDataUrl: null,
        lastError: `Error de autenticación WhatsApp: ${msg}`,
        updatedAt: new Date().toISOString(),
      };
    });

    client.on('disconnected', (reason: string) => {
      rt.client = null;
      rt.snapshot = {
        ...rt.snapshot,
        status: 'disconnected',
        qrDataUrl: null,
        connectedPhone: null,
        connectedName: null,
        lastError: `Desconectado: ${reason}`,
        updatedAt: new Date().toISOString(),
      };
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client.on('message', async (msg: any) => {
      if (msg.fromMe) return;
      const rawFrom = String(msg.from || '');
      // Ignore WhatsApp Status broadcasts and group chats
      if (!rawFrom || rawFrom === 'status@broadcast' || rawFrom.endsWith('@g.us')) {
        return;
      }
      const text = String(msg.body || '').trim();
      if (!text) return;

      let resolvedDigits = rt.remoteToPhone[rawFrom] || '';
      if (!resolvedDigits) {
        try {
          const contact = await msg.getContact();
          if (contact?.number) {
            resolvedDigits = normalizeDigits(String(contact.number));
            rt.remoteToPhone[rawFrom] = resolvedDigits;
          }
        } catch {
          // fallback below
        }
      }
      if (!resolvedDigits) {
        resolvedDigits = rawFrom.replace(/@.*/, '');
      }

      if (resolvedDigits) {
        const handler = rt.onInbound || handleInboundReply;
        void handler(resolvedDigits, text);
      }
    });

    rt.client = client;
    // Initialize asynchronously so the HTTP call returns immediately while QR generates
    client.initialize().catch((err: unknown) => {
      rt.client = null;
      rt.snapshot = {
        ...rt.snapshot,
        status: 'error',
        qrDataUrl: null,
        lastError: err instanceof Error ? err.message : 'No se pudo iniciar WhatsApp Web',
        updatedAt: new Date().toISOString(),
      };
    });

    return rt.snapshot;
  } catch (err) {
    rt.client = null;
    rt.snapshot = {
      ...rt.snapshot,
      status: 'error',
      lastError: err instanceof Error ? err.message : 'Error al cargar whatsapp-web.js',
      updatedAt: new Date().toISOString(),
    };
    return rt.snapshot;
  }
}

export async function disconnectWhatsAppClient(): Promise<WaStatusSnapshot> {
  const rt = getRuntime();
  if (rt.client) {
    try {
      await rt.client.logout().catch(() => undefined);
      await rt.client.destroy().catch(() => undefined);
    } catch {
      // ignore
    }
    rt.client = null;
  }
  rt.snapshot = {
    ...rt.snapshot,
    status: 'disconnected',
    qrDataUrl: null,
    connectedPhone: null,
    connectedName: null,
    lastError: null,
    updatedAt: new Date().toISOString(),
  };
  return rt.snapshot;
}

export async function sendLiveWhatsAppMessage(
  phone: string,
  text: string,
  contactName?: string,
): Promise<{ sent: boolean; messageId?: string; error?: string }> {
  const rt = getRuntime();
  if (!rt.client || rt.snapshot.status !== 'ready') {
    return { sent: false, error: 'WhatsApp Web no está conectado (escanea el QR en Configuración).' };
  }

  try {
    const digits = normalizeDigits(phone);
    const selfDigits = rt.snapshot.connectedPhone
      ? normalizeDigits(rt.snapshot.connectedPhone)
      : '';
    if (selfDigits && digits.slice(-8) === selfDigits.slice(-8)) {
      return {
        sent: false,
        error: `El destinatario (+${digits}) es la misma cuenta de WhatsApp conectada como emisora. Selecciona otro contacto (Claudio, Miguel o Cristopher).`,
      };
    }

    const numberId = await rt.client.getNumberId(digits);
    const chatId = numberId?._serialized || `${digits}@c.us`;
    const sentMsg = await rt.client.sendMessage(chatId, text);

    // Remember remote @lid / @c.us mapping to real phone number for inbound reply matching
    const remoteId = sentMsg?.id?.remote || sentMsg?.to || chatId;
    if (remoteId) {
      rt.remoteToPhone[String(remoteId)] = digits;
    }

    rt.snapshot.recentMessages.unshift({
      id: sentMsg?.id?._serialized || `out-${Date.now()}`,
      direction: 'outbound',
      phone: `+${digits}`,
      contactName,
      text,
      timestamp: new Date().toISOString(),
    });
    rt.snapshot.recentMessages = rt.snapshot.recentMessages.slice(0, 30);

    return {
      sent: true,
      messageId: sentMsg?.id?._serialized || 'sent',
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Error enviando mensaje WhatsApp',
    };
  }
}
