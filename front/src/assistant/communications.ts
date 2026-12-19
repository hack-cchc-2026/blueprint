import { z } from 'zod';
import { normalizeContactPhone } from '@shared/contact-phone';
import { trialObjective } from '@shared/voice-trial';
import { api, PROJECT_ROLE_TEXT, type WaMessageItem } from '../lib/api';
import { findOne, normalize, requirePermission, tool, type Context, type Tool } from './tools';
import { canWrite, destination, labels, lines, list, project, ref, scope, splitScope } from './communications-common';
import { contactTools } from './communications-contacts';
import { automationTools } from './communications-rules';

const whatsapp = '/whatsapp';
const calls = '/llamadas';
const channel = z.enum(['WHATSAPP', 'CALL']);
const mode = z.enum(['real', 'sim']);
const expectedMode = mode.optional().describe('Solo si la persona pide expresamente simulación o envío real');
const target = ref.describe('Teléfono con prefijo, nombre de contacto o integrante, o cargo en la obra');
const keyLabel = 'Llave de ensayo de voz';
const modeText = (m: string) => m === 'sim' ? 'Simulación' : 'Canal real';
const time = (d: string) => new Date(d).toLocaleString('es-CL', { timeZone: 'America/Santiago' });

function sameMode(actual: string, wanted?: string) {
  if (wanted && actual !== wanted) throw new Error('El canal no está en el modo solicitado. Revisa la configuración antes de continuar.');
}

// A number can be given explicitly or resolved from the authorized directory.
// Never use a WhatsApp group ID or LID as a dialable phone number.
async function recipient(ctx: Context, to: string, projectId?: string, inbox = false) {
  const phone = normalizeContactPhone(to);
  if (phone) return { name: '', phone, revalidate: async () => {} };
  if (/^[+\d ()-]+$/.test(to) || /@(g\.us|c\.us|lid)$/i.test(to)) {
    throw new Error('Indica un número de teléfono directo con código de país.');
  }
  async function resolve(users: Context['users']) {
    const contacts = await api.listContacts({ projectId });
    const choices = [
      ...contacts.map(c => ({ id: c.id, name: c.name, phone: c.phone, refs: labels(c) })),
      ...users.filter(u => u.isActive).map(u => ({
        id: u.id, name: u.fullName, phone: u.phone, refs: [u.fullName, u.email, u.id,
          ...u.projectRoles.filter(r => r.projectId === projectId).map(r => PROJECT_ROLE_TEXT[r.role] || r.role)],
      })),
    ];
    if (inbox) {
      for (const msg of await api.waMessages(ctx.signal)) {
        if (msg.projectId !== projectId || msg.channel !== 'WHATSAPP_DM' || !msg.senderName ||
          msg.extractedJson?.direction === 'outbound') continue;
        const digits = msg.senderRef.replace(/@c\.us$/, '').replace(/^\+/, '');
        if (!/^[1-9]\d{7,14}$/.test(digits)) continue;
        const phone = '+' + digits;
        const known = choices.find(c => normalizeContactPhone(c.phone) === phone);
        if (known) known.refs.push(msg.senderName);
        else choices.push({ id: phone, name: msg.senderName, phone, refs: [msg.senderName] });
      }
    }
    const item = findOne(choices, to, c => c.refs, 'destinatario');
    const number = normalizeContactPhone(item.phone);
    if (!number) throw new Error(`${item.name} no tiene un teléfono válido. Actualiza el directorio antes de continuar.`);
    return { id: item.id, name: item.name, phone: number };
  }
  const item = await resolve(ctx.users);
  return { ...item, async revalidate() {
    const fresh = await resolve(await api.listUsers());
    if (item.id !== fresh.id || item.name !== fresh.name || item.phone !== fresh.phone) {
      throw new Error('Cambió el destinatario. Confirma los datos de contacto antes de continuar.');
    }
  } };
}

function messageText(m: WaMessageItem) {
  const meta = m.extractedJson;
  const from = meta?.direction === 'outbound' ? `Para ${meta.to || m.senderName}` : m.senderName || m.senderRef;
  const media = meta?.media;
  return lines(
    [time(m.capturedAt), meta?.chatName, from, meta?.simulated && 'Simulación'].filter(Boolean).join(' · '),
    m.rawText, media && `Adjunto · ${media.filename} (${m.id})`, media?.aiText,
  );
}

const whatsappTools: Tool[] = [
  tool('whatsapp_messages', 'Leer o buscar mensajes y adjuntos recientes de WhatsApp por texto, contacto, grupo u obra.',
    z.object({ project, search: ref.optional(), attachmentsOnly: z.boolean().optional() }),
    async (ctx, args) => {
      const id = scope(ctx, args.project);
      const messages = (await api.waMessages(ctx.signal)).filter(m =>
        (!id || m.projectId === id) && (!args.attachmentsOnly || m.extractedJson?.media) &&
        (!args.search || normalize(messageText(m) + ' ' + m.senderRef).includes(normalize(args.search))));
      return { path: whatsapp, animation: 'inspect', text: list(messages.map(messageText), 'No encontré mensajes recientes con esos datos.') };
    },
    raw => {
      const { value, project } = splitScope(raw);
      const m = value.match(/^(?:(?:lee|lista|muestra|mu[eé]strame|dame|ver) (?:(?:los|las|mis) )?)?(?:[uú]ltimos )?(mensajes|adjuntos|chats|conversaciones)(?: de| en| por)? whatsapp(?: (?:de|con) (.+))?$/iu);
      if (m) return { project, search: m[2], attachmentsOnly: m[1].toLowerCase() === 'adjuntos' };
    }),
  tool('download_whatsapp', 'Descargar un adjunto de WhatsApp por nombre de archivo o ID de mensaje.',
    z.object({ attachment: ref }),
    async (ctx, { attachment }) => {
      const messages = (await api.waMessages(ctx.signal)).filter(m => m.extractedJson?.media &&
        (!ctx.current || m.projectId === ctx.current.id));
      const item = findOne(messages, attachment, m => [m.extractedJson?.media?.filename, m.id], 'adjunto');
      const filename = item.extractedJson!.media!.filename;
      return {
        text: `Descargar ${filename} desde WhatsApp · ${time(item.capturedAt)}`,
        execute: async () => {
          const data = await api.waMediaBlob(item.id);
          const link = document.createElement('a');
          link.href = URL.createObjectURL(data);
          link.download = filename.replace(/[/\\]/g, '_');
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
          return { text: `Inicié la descarga de ${filename}.`, path: whatsapp };
        },
      };
    }, raw => {
      const m = raw.match(/^descarga (?:el )?(?:adjunto )?(.+?) de whatsapp$/iu);
      return m ? { attachment: m[1] } : undefined;
    }),
  tool('send_whatsapp', 'Enviar por WhatsApp un mensaje directo de la obra. No cambia el modo del canal.',
    z.object({ project, to: target, message: z.string().trim().min(1).max(2000), mode: expectedMode }),
    async (ctx, args) => {
      requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN' || ctx.user.tenantRole === 'OPERATIONS_MANAGER');
      const site = ctx.project(args.project);
      const status = await api.waStatus(ctx.signal);
      if (!status.canSend || !status.readyToSend) throw new Error(status.blockedReason || 'WhatsApp no está disponible para enviar mensajes.');
      sameMode(status.transportMode, args.mode);
      const { name, phone, revalidate } = await recipient(ctx, args.to, site.id, true);
      return {
        text: lines(`WhatsApp · ${modeText(status.transportMode)} · ${site.name}`, `Enviar a ${name} ${phone}`, args.message),
        animation: 'type',
        execute: async () => {
          await revalidate();
          const sent = await api.waSend(phone, args.message, site.id, status.transportMode);
          if (!sent.queued) throw new Error('No se confirmó el envío. Revisa WhatsApp antes de reintentar.');
          const label = status.transportMode === 'sim' ? 'Mensaje simulado' : 'Envío en cola, entrega aún no confirmada';
          return { text: `${label} · ${phone} · ${sent.jobId}`, path: whatsapp };
        },
      };
    },
    raw => {
      const m = raw.match(/^(?:env[ií]a|m[aá]nda|escr[ií]be|responde)(?:le)? (?:un )?(?:mensaje )?(?:por |de )?whatsapp a (.+?)\s*:\s*([\s\S]+)$/iu);
      if (m) {
        const { value, project } = splitScope(m[1]);
        return { project, to: value, message: m[2] };
      }
    }),
  tool('whatsapp_delivery', 'Consultar estado de un envío propio de WhatsApp por el identificador de envío.',
    z.object({ jobId: z.string().regex(/^(?:\d+|sim_out_[a-f0-9-]+)$/i) }),
    async (ctx, { jobId }) => {
      requirePermission(ctx.user.tenantRole !== 'MEMBER');
      const result = await api.waSendStatus(jobId, ctx.signal);
      const status = { SENT: result.delivered ? 'Entregado' : 'Enviado', PENDING: 'En cola', UNKNOWN: 'Estado desconocido', FAILED: 'Fallido' };
      return { path: whatsapp, text: `${jobId.startsWith('sim_') ? 'Simulación' : 'WhatsApp'} · ${jobId} · ${status[result.status]}` };
    },
    raw => {
      const m = raw.match(/^estado (?:del? )?env[ií]o (?:de )?whatsapp (\S+)$/iu);
      return m ? { jobId: m[1] } : undefined;
    }),
];

type VoiceStatus = Awaited<ReturnType<typeof api.voiceStatus>>;
type Call = VoiceStatus['recentCalls'][number] & { projectId?: string };
const remote = (c: Call) => c.direction === 'outbound' ? c.to : c.from;
const active = (c: Call) => !c.endedAt && !['completed', 'failed', 'canceled', 'busy', 'no-answer', 'rejected'].includes(c.status);
const callLabel = (c: Call) => [time(c.createdAt), remote(c), c.projectName, c.status, c.id].filter(Boolean).join(' · ');

const voiceTools: Tool[] = [
  tool('list_calls', 'Ver historial y transcripciones de llamadas recientes o activas. Buscar por número, nombre, asunto, obra o ID.',
    z.object({ search: ref.optional(), activeOnly: z.boolean().optional(), transcript: z.boolean().optional() }),
    async (ctx, args) => {
      function history(status: VoiceStatus) {
        if (status.requiresTrialKey) throw new Error('Se necesita una llave de ensayo válida.');
        const rows = status.recentCalls.filter((c: Call) => !ctx.current || c.projectId === ctx.current.id).map(c => {
          const phone = normalizeContactPhone(remote(c));
          const person = phone && ctx.users.find(u => u.phone && normalizeContactPhone(u.phone) === phone);
          return { c, info: lines(callLabel(c), person && person.fullName, c.objective, c.summary) };
        }).filter(({ c, info }) => (!args.activeOnly || active(c)) &&
          (!args.search || normalize(info).includes(normalize(args.search))));
        const text = list(rows.map(({ c, info }) => lines(info, args.transcript &&
          c.transcript.map(t => `${t.role === 'assistant' ? 'Asistente' : 'Contacto'} · ${t.text}`).join('\n'))),
          'No encontré llamadas recientes.');
        return { text: lines(modeText(status.transportMode), text), path: calls };
      }
      const status = await api.voiceStatus();
      if (status.requiresTrialKey) return {
        secretLabel: keyLabel, text: 'Consultar el historial del ensayo autorizado.',
        execute: async key => history(await api.voiceStatus(key)),
      };
      return history(status);
    },
    raw => {
      const m = raw.match(/^(?:(?:mu[eé]strame|dame|muestra|lista|lee|ver) (?:(?:las?|mis|el) )?)?(historial de |transcripci[oó]n de (?:la )?|[uú]ltimas )?llamadas?( activas)?(?: (?:de|con|a) (.+))?$/iu);
      return m ? { search: m[3], activeOnly: !!m[2], transcript: m[1]?.toLowerCase().startsWith('trans') } : undefined;
    }),
  tool('start_call', 'Iniciar llamada saliente con un objetivo explícito. La llave de ensayo se solicita aparte.',
    z.object({ project: destination, to: target, objective: z.string().trim().min(1).max(1000).optional(), mode: expectedMode,
      voice: z.enum(['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse']).optional() }),
    async (ctx, args) => {
      const site = args.project === null ? undefined : ctx.project(args.project);
      if (site) canWrite(ctx.user, site.id);
      else requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
      const status = await api.voiceStatus();
      sameMode(status.transportMode, args.mode);
      if (!status.canCall && !status.requiresTrialKey) throw new Error(status.blockedReason || 'La voz no está disponible.');
      const { name, phone, revalidate } = await recipient(ctx, args.to, site?.id);
      const objective = args.objective || (status.requiresTrialKey ? trialObjective : undefined);
      if (!objective) throw new Error('¿Qué quieres que pregunte en la llamada?');
      const payload = { to: phone, requestId: crypto.randomUUID(), projectId: site?.id, objective, voice: args.voice, transportMode: status.transportMode };
      return {
        text: lines(`Llamar a ${name} ${phone} · ${modeText(status.transportMode)} · ${site?.name || 'Sin obra'}`,
          status.requiresTrialKey && 'Se utilizará el único intento del ensayo.', args.voice && `Voz · ${args.voice}`, objective),
        animation: 'speak', secretLabel: status.requiresTrialKey ? keyLabel : undefined,
        execute: async key => {
          await revalidate();
          const call = await api.voiceCall(payload, key?.trim());
          return { text: `${modeText(status.transportMode)} · ${phone} · ${call.status} · ${call.id}`, path: calls };
        },
      };
    },
    raw => {
      const m = raw.match(/^(?:llama|llamar) (?:a |al )?(.+?)(?:\s*:\s*| para (?!la obra ))(.+)$/iu);
      if (m) {
        const { value, project } = splitScope(m[1]);
        return { project, to: value, objective: m[2] };
      }
    }),
  tool('hangup_call', 'Colgar una llamada en curso por ID o teléfono. Nunca elegir entre varias.',
    z.object({ call: ref.optional() }),
    async (ctx, args) => {
      const status = await api.voiceStatus();
      const restricted = status.requiresTrialKey;
      const resolve = (data: VoiceStatus) => {
        const open = data.recentCalls.filter((c: Call) => active(c) && (!ctx.current || c.projectId === ctx.current.id));
        const call: Call = findOne(open, args.call, c => [c.id, remote(c)], 'llamada en curso');
        if (call.projectId) canWrite(ctx.user, call.projectId);
        else requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
        return call;
      };
      if (restricted && !args.call) throw new Error('Indica el identificador del ensayo que quieres terminar.');
      const current = restricted ? undefined : resolve(status);
      return {
        text: `Colgar · ${modeText(status.transportMode)} · ${current ? callLabel(current) : args.call}`,
        secretLabel: restricted ? keyLabel : undefined,
        execute: async key => {
          const call = current || resolve(await api.voiceStatus(key));
          const result = await api.voiceHangup(call.id, key);
          return { path: calls, text: `Llamada ${call.id} · ${result.status}` };
        },
      };
    },
    raw => {
      const m = raw.match(/^(?:cuelga|(?:cuelga|corta|termina|finaliza) (?:la )?llamada(?: (\S+))?)$/iu);
      return m ? { call: m[1] } : undefined;
    }),
];

export const communicationsTools: Tool[] = [
  ...contactTools, ...whatsappTools, ...voiceTools, ...automationTools,
  tool('channel_status', 'Consultar conexión, disponibilidad o modo de WhatsApp o voz. Vincular WhatsApp por QR en la vista protegida.',
    z.object({ channel }),
    async (ctx, args) => {
      if (args.channel === 'WHATSAPP') {
        const status = await api.waStatus(ctx.signal);
        return { text: lines(`WhatsApp · ${modeText(status.transportMode)} · ${status.status}`,
          status.readyToSend ? 'Disponible para enviar.' : status.blockedReason || 'Envíos no disponibles.',
          status.canLink && status.status === 'QR_READY' && 'Abre WhatsApp y pulsa «Vincular» para escanear el código.'),
          path: whatsapp };
      }
      const status = await api.voiceStatus();
      return { text: lines(`Llamadas · ${modeText(status.transportMode)}`, status.canCall ? 'Disponible para llamar.' : status.blockedReason),
        path: calls };
    },
    (_raw, n) => {
      const m = n.match(/^(?:estado|modo|conexion|vincular)(?: de)? (whatsapp|voz|llamadas)$/);
      return m ? { channel: m[1] === 'whatsapp' ? 'WHATSAPP' : 'CALL' } : undefined;
    }),
  tool('set_channel_mode', 'Cambiar modo del canal de la constructora. Solo si el usuario solicita el cambio de configuración.',
    z.object({ channel, mode }),
    (ctx, args) => {
      requirePermission(ctx.user.tenantRole === 'TENANT_ADMIN');
      const wa = args.channel === 'WHATSAPP';
      return {
        text: lines(`Cambiar ${wa ? 'WhatsApp' : 'llamadas'} a ${modeText(args.mode)} para toda la constructora.`,
          args.mode === 'real' && 'Las siguientes comunicaciones podrán llegar a destinatarios reales.'),
        animation: 'alert',
        execute: async () => {
          const result = wa ? await api.waSetMode(args.mode) : await api.voiceSetMode(args.mode);
          return { text: `Modo aplicado · ${modeText(result.transportMode)}.`, path: wa ? whatsapp : calls };
        },
      };
    },
    (_raw, n) => {
      const m = n.match(/^(?:cambia|pon) (?:el modo de )?(whatsapp|voz|llamadas) (?:a|en) (?:modo )?(simulado|simulador|simulacion|real)$/);
      return m ? { channel: m[1] === 'whatsapp' ? 'WHATSAPP' : 'CALL', mode: m[2] === 'real' ? 'real' : 'sim' } : undefined;
    }),
];
