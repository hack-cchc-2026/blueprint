import type Redis from 'ioredis';
import { MessageTypes, type Client, type Message } from 'whatsapp-web.js';
import type { WaInboundJob, WaOutboundJob } from '@destraba/shared';

type ReferenceStore = Pick<Redis, 'get' | 'set'>;
const denied = () => new Error('Operación fuera del piloto de WhatsApp autorizado.');
const notice = 'Prueba de coordinación, sin pedido real.';

function validLiveMessage(job: WaOutboundJob, chief: string) {
  if (!job.supplyStepId) return false;
  const greeting = /^👋 Hola [\p{L} .'-]{2,60}, soy el asistente de Dextraba\.\n\n(?=\*)/u;
  if (!job.supplyFollowUp && !greeting.test(job.message)) return false;
  // The only opener for the chief is the decision question after the call.
  if (job.to === chief && (!job.supplyFollowUp || job.supplyReference)) {
    const body = job.supplyFollowUp ? job.message : job.message.replace(greeting, '');
    return !!job.supplyReference && /^\*📋 Decisión de jefatura · [^*\n]+\*\n\n\S/u.test(body);
  }
  if (!job.supplyFollowUp) return true;
  return job.supplyReference
    ? /^\*[^*\n]+\*\n💬 \S/u.test(job.message)
    : /^\*[^*\n]+\*\n✅ \S/u.test(job.message);
}

function phone(value?: string) {
  if (!value || !/^\+[1-9]\d{7,14}$/.test(value)) throw denied();
  return value.slice(1);
}

async function directPhone(client: Client, address: string) {
  if (/^\d+@lid$/.test(address)) {
    const [contact] = await client.getContactLidAndPhone([address]);
    if (!contact || contact.lid !== address) return;
    address = contact.pn;
  }
  return /^([1-9]\d{7,14})@c\.us$/.exec(address)?.[1];
}

// Enforce the pilot at the device boundary, including jobs from other API routes.
// New questions carry a server-side reference, never a code for the person to type.
export function supplyPilot(store?: ReferenceStore) {
  const env = process.env;
  if (!env.SUPPLY_PILOT || env.SUPPLY_PILOT === 'false') return;
  const projectId = env.SUPPLY_PROJECT_ID;
  const sender = phone(env.SUPPLY_WHATSAPP_SENDER);
  const hosted = env.HOSTED_PILOT === 'true';
  const skipField = hosted && env.SUPPLY_SKIP_FIELD === 'true';
  const chief = phone(env.SUPPLY_SITE_CHIEF_PHONE);
  const allowed = new Set([phone(env.SUPPLY_WAREHOUSE_KEEPER_PHONE), chief]);
  if (!skipField) allowed.add(phone(env.SUPPLY_FIELD_WORKER_PHONE));
  const decisions = hosted && env.SUPPLY_CHIEF_FOLLOWUP === 'true';
  let paused = hosted && env.WA_ROUND_IDLE === 'true';
  const utc = env.SUPPLY_PILOT_EXPIRES_AT || '';
  const expiry = Date.parse(utc);
  if (env.SUPPLY_PILOT !== 'true' || !store || !projectId?.trim() ||
      allowed.size !== (skipField ? 2 : 3) || allowed.has(sender) ||
      (env.SUPPLY_SUPPLIER_PHONE && allowed.has(phone(env.SUPPLY_SUPPLIER_PHONE))) ||
      !Number.isFinite(expiry) || (!paused && expiry <= Date.now()) ||
      new Date(expiry).toISOString() !== utc.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')) {
    throw denied();
  }
  const key = (ref: string) => 'destraba:wa:pilot:' + projectId + ':' + expiry + ':' + ref;
  const linked = (client: Client) => client.info?.wid?.user === sender;
  const active = (client: Client) => !paused && Date.now() < expiry && linked(client);
  return {
    active,
    visible: (client: Client) => hosted ? linked(client) : active(client),
    pause: () => { paused = true; },
    expired: () => !hosted && Date.now() >= expiry,
    checkJob(client: Client, job: WaOutboundJob) {
      if (!active(client) || job.projectId !== projectId || job.chatId != null || job.media != null ||
          !allowed.has(job.to) || typeof job.message !== 'string' ||
          (skipField
            ? !validLiveMessage(job, chief)
            : !job.message.split('\n', 1)[0].includes('soy el asistente de Dextraba. ' + notice))) {
        throw denied();
      }
    },
    async authorize(client: Client, address: string, to: string, text: string, reference?: string) {
      if (!active(client) || !allowed.has(to) || await directPhone(client, address) !== to) throw denied();
      const refs = text.match(/#D[A-F0-9]{8}\b/gi) || [];
      if (reference !== undefined && (!/^#D[A-F0-9]{8}$/.test(reference) || refs.length ||
          (to === chief && (!decisions || !text.includes('Decisión de jefatura'))))) throw denied();
      if (refs.length && (refs.length !== 1 || !text.endsWith('Incluye ' + refs[0] + ' en tu respuesta.'))) throw denied();
      const ref = reference ?? refs[0]?.toUpperCase();
      if (!ref) return;
      // Reserve before handing off to WhatsApp, including for an ambiguous send.
      // NX prevents replay. PXAT preserves the absolute cutoff across restarts.
      const reserved = (reference ? 'internal:' : '') + sender + ':' + to;
      if (!await store.set(key(ref), reserved, 'PXAT', expiry, 'NX')) throw denied();
    },
    async sent(to: string, ref?: string) {
      if (!ref) return;
      const start = Math.floor(Date.now() / 1000);
      const end = start + 900;
      await store.set(key('window:' + to), JSON.stringify({ ref, start, end }), 'PXAT', Math.min(end * 1000, expiry));
    },
    // On a new device, recover only the last direct reply to a question
    // that is still pending in both PostgreSQL and this worker's Redis window.
    async recover(client: Client, to: string): Promise<WaInboundJob | null> {
      if (!active(client) || !allowed.has(to) || (to === chief && !decisions)) return null;
      const raw = await store.get(key('window:' + to));
      if (!raw) return null;
      const { start, end, ref } = JSON.parse(raw);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start !== 900 || Date.now() >= end * 1000 ||
          await store.get(key(ref)) !== 'internal:' + sender + ':' + to) return null;
      const chat = await client.getChatById(to + '@c.us');
      if (!chat || chat.isGroup) return null;
      const [msg] = await chat.fetchMessages({limit: 1, fromMe: false});
      if (!msg || msg.timestamp < start || msg.timestamp >= end || await directPhone(client, msg.from) !== to) return null;
      return this.receive(client, msg);
    },
    async receive(client: Client, msg: Message): Promise<WaInboundJob | null> {
      // Do not fetch chat metadata, attachments or contact details for unrelated messages.
      if (!active(client) || msg.fromMe || msg.isStatus || msg.broadcast || msg.isForwarded ||
          msg.hasMedia || msg.type !== MessageTypes.TEXT || !/^\d+@(c\.us|lid)$/.test(msg.from)) {
        return null;
      }
      const refs = msg.body?.toUpperCase().match(/#D[A-F0-9]{8}\b/g) ?? [];
      if (refs.length > 1 || !msg.body?.trim() || !Number.isFinite(msg.timestamp)) return null;
      const from = await directPhone(client, msg.from);
      if (!from || !allowed.has(from) || (from === chief && !decisions)) return null;
      const raw = await store.get(key('window:' + from));
      const window = raw ? JSON.parse(raw) : null;
      if (window && (!Number.isFinite(window.start) || !Number.isFinite(window.end) ||
          window.end - window.start > 900 || msg.timestamp < window.start || msg.timestamp >= window.end ||
          Date.now() >= window.end * 1000 || (refs.length && refs[0] !== window.ref))) return null;
      if (from === chief && (!window || refs.length)) return null;
      const ref = window?.ref ?? refs[0];
      if (!ref) return null;
      const claim = await store.get(key(ref));
      const pair = sender + ':' + from;
      if (claim !== pair && !(window && claim === 'internal:' + pair)) return null;
      return {
        externalId: msg.id._serialized,
        from: from + '@c.us',
        chatName: from + '@c.us',
        isGroup: false,
        body: msg.body,
        timestampIso: new Date(msg.timestamp * 1000).toISOString(),
      };
    },
  };
}
