import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import QRCode from 'qrcode';
import { supplyPilot } from './pilot';
import { MessageAck, MessageMedia, type Client, type Message } from 'whatsapp-web.js';
import {
  classifyWaMediaMime,
  WA_MEDIA_MAX_BYTES,
  WaSendSchema,
  type WaInboundJob,
  type WaInboundMedia,
  type WaOutboundJob,
  type WaStatus,
} from '@destraba/shared';

async function inboundMessage(client: Client, msg: Message): Promise<WaInboundJob | null> {
  const text = msg.body?.trim() || '';
  if (msg.fromMe || msg.isStatus || msg.broadcast || !/@(g\.us|c\.us|lid)$/.test(msg.from)) {
    return null;
  }
  if (!text && !msg.hasMedia) return null;

  let media: WaInboundMedia | undefined;
  if (msg.hasMedia) {
    const downloaded = await msg.downloadMedia().catch(() => null);
    if (downloaded?.data && downloaded.mimetype) {
      const classified = classifyWaMediaMime(downloaded.mimetype);
      const filesize = Buffer.byteLength(downloaded.data, 'base64');
      if (classified && filesize > 0 && filesize <= WA_MEDIA_MAX_BYTES) {
        media = {
          kind: classified.kind,
          mimetype: classified.mimetype,
          filename: downloaded.filename || undefined,
          dataBase64: downloaded.data,
          filesize,
        };
      } else if (!classified) {
        console.warn(`[worker-wa] Adjunto omitido por tipo no soportado: ${downloaded.mimetype}`);
      } else {
        console.warn(`[worker-wa] Adjunto omitido por tamaño (${filesize} bytes).`);
      }
    }
  }
  if (!text && !media) return null;

  // Missing contact/chat metadata must not discard the message.
  const chat = await msg.getChat().catch(() => null);
  const isGroup = msg.from.endsWith('@g.us');
  let sender = isGroup ? msg.author : msg.from;
  if (sender?.endsWith('@lid')) {
    const [contact] = await client.getContactLidAndPhone([sender]).catch(() => []);
    sender = contact?.pn || sender;
  }
  return {
    externalId: msg.id._serialized,
    from: isGroup ? msg.from : sender || msg.from,
    chatName: chat?.name || msg.from,
    isGroup,
    author: isGroup ? sender : undefined,
    body: msg.body || '',
    ...(media ? { media } : {}),
    timestampIso: new Date(msg.timestamp ? msg.timestamp * 1000 : Date.now()).toISOString(),
  };
}

export class WhatsappSession {
  private client?: Client;
  private pilot: ReturnType<typeof supplyPilot>;
  private state: Omit<WaStatus, 'updatedAt'> = { status: 'OFFLINE', qrDataUrl: null, info: null };
  private revision = 0;
  private changedAt = 0;
  private heartbeat?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly createClient: () => Client,
    private readonly publish: (state: WaStatus) => Promise<unknown>,
    private readonly receive: (data: WaInboundJob) => Promise<unknown>,
    private readonly store?: Pick<Redis, 'get' | 'set'>,
  ) {
    this.pilot = supplyPilot(store);
  }

  private async report() {
    try {
      const blocked = this.pilot && (this.pilot.expired() ||
        (this.state.status === 'CONNECTED' && (!this.client || !this.pilot.visible(this.client))));
      const state = blocked ? { status: 'OFFLINE' as const, qrDataUrl: null, info: null } : this.state;
      await this.publish({ ...state, updatedAt: new Date().toISOString() });
    } catch {
      console.error('[worker-wa] No se pudo publicar el estado de WhatsApp.');
    }
  }

  private transition(status: WaStatus['status'], fields: Partial<Pick<WaStatus, 'qrDataUrl' | 'info' | 'sessionId'>> = {}) {
    this.revision++;
    this.changedAt = Date.now();
    this.state = { status, qrDataUrl: null, info: null, ...fields };
    console.log(`[worker-wa] ${status}`);
    return this.report();
  }

  async start() {
    this.heartbeat = setInterval(() => {
      const age = Date.now() - this.changedAt;
      const stalled = this.state.status === 'QR_READY'
        ? age > 65_000
        : this.state.status !== 'CONNECTED' && age > 120_000;
      if (stalled || this.client?.pupBrowser?.connected === false) {
        this.reconnect('DISCONNECTED');
      } else {
        void this.report();
      }
    }, 10000);
    await this.connect();
  }

  private async connect() {
    const client = this.createClient();
    this.client = client;
    void this.transition('STARTING');

    client.on('qr', (text: string) => {
      const revision = ++this.revision;
      void QRCode.toDataURL(text, { width: 320, margin: 4 }).then(dataUrl => {
        if (revision === this.revision) void this.transition('QR_READY', { qrDataUrl: dataUrl });
      }).catch(() => {
        if (revision === this.revision) this.reconnect('DISCONNECTED');
      });
    });
    client.on('authenticated', () => void this.transition('AUTHENTICATING'));
    client.on('ready', () => {
      void this.transition('CONNECTED', {
        sessionId: randomUUID(),
        info: { pushname: client.info?.pushname || 'Destraba', number: client.info?.wid?.user || '' },
      }).then(async () => {
        if (!this.pilot || process.env.HOSTED_PILOT !== 'true') return;
        const round = this.pilot;
        for (const to of (process.env.WA_PENDING_REPLIES || '').split(',').filter(Boolean)) {
          for (const ms of [3000, 12000, 30000]) {
            await new Promise(resolve => setTimeout(resolve, ms));
            if (this.stopped || this.client !== client || round !== this.pilot || !round.active(client)) return;
            const job = await round.recover(client, to).catch(() => null);
            if (job && this.client === client && round === this.pilot && round.active(client)) {
              await this.receive(job);
              break;
            }
          }
        }
      }).catch(() => console.error('[worker-wa] No se pudo recuperar la respuesta pendiente.'));
    });
    client.on('auth_failure', () => this.reconnect('AUTH_FAILURE'));
    client.on('disconnected', () => this.reconnect('DISCONNECTED'));
    client.on('message', (msg: Message) => {
      const round = this.pilot;
      const incoming = round ? round.receive(client, msg) : inboundMessage(client, msg);
      void incoming.then(data => {
        if (!data || round !== this.pilot || (this.pilot && (this.client !== client || this.state.status !== 'CONNECTED' ||
            !this.pilot.active(client)))) return;
        return this.receive(data);
      }).catch(() => {
        console.error('[worker-wa] Error reenviando mensaje entrante.');
      });
    });

    try {
      await client.initialize();
    } catch (err) {
      if (this.client === client && !this.stopped) {
        console.error('[worker-wa] Error al iniciar el navegador:', err);
        this.reconnect('DISCONNECTED');
      }
    }
  }

  private reconnect(status: 'AUTH_FAILURE' | 'DISCONNECTED') {
    if (this.retry || this.stopped) return;
    this.client?.removeAllListeners();
    void this.transition(status);
    // Allow LocalAuth to finish logout before opening another browser on this profile.
    this.retry = setTimeout(async () => {
      await this.client?.destroy().catch(() => undefined);
      this.retry = undefined;
      if (!this.stopped) await this.connect();
    }, 5000);
  }

  async send(job: WaOutboundJob) {
    const client = this.client;
    if (!client || !job.sessionId || this.state.sessionId !== job.sessionId) {
      throw new Error('La sesión de WhatsApp ya no está conectada.');
    }
    this.pilot?.checkJob(client, job);
    let chatId: string;
    let message: string;
    if (job.chatId && /@(g\.us|c\.us|lid)$/.test(job.chatId)) {
      chatId = job.chatId;
      message = job.message.trim().slice(0, 4000);
      if (!message && !job.media) throw new Error('Mensaje vacío.');
    } else {
      const parsed = WaSendSchema.parse(job);
      message = parsed.message;
      const address = await client.getNumberId(parsed.to);
      // WhatsApp Web can serialize IDs as $1. The pilot also verifies the resolved phone.
      const id = address?._serialized || (this.pilot && (address as { $1?: string } | null)?.$1);
      if (!id) throw new Error('El número no está registrado en WhatsApp.');
      chatId = id;
      if (this.pilot) await this.pilot.authorize(client, chatId, parsed.to, message, job.supplyReference);
    }
    if (this.state.sessionId !== job.sessionId) throw new Error('La sesión de WhatsApp cambió.');
    this.pilot?.checkJob(client, job);

    let sent;
    if (job.media) {
      const media = new MessageMedia(job.media.mimetype, job.media.dataBase64, job.media.filename);
      if (job.media.kind === 'audio') {
        await client.sendMessage(chatId, media, { sendSeen: false, waitUntilMsgSent: true });
        sent = await client.sendMessage(chatId, message, { sendSeen: false, waitUntilMsgSent: true });
      } else {
        sent = await client.sendMessage(chatId, media, {
          caption: message || undefined,
          sendSeen: false,
          waitUntilMsgSent: true,
        });
      }
    } else {
      sent = await client.sendMessage(chatId, message, {
        sendSeen: false,
        waitUntilMsgSent: true,
      });
    }
    if (!sent?.id?._serialized || sent.ack === MessageAck.ACK_ERROR) {
      throw new Error('WhatsApp no confirmó el envío.');
    }
    await this.pilot?.sent(job.to, job.supplyReference);
    return { delivered: [MessageAck.ACK_DEVICE, MessageAck.ACK_READ, MessageAck.ACK_PLAYED].includes(sent.ack) };
  }

  pauseRound() {
    this.pilot?.pause();
  }

  async switchRound() {
    if (!this.pilot || this.stopped || process.env.HOSTED_PILOT !== 'true') throw Error('Invalid round');
    this.pilot.pause();
    const next = supplyPilot(this.store);
    if (!next) throw Error('Missing pilot');
    this.pilot = next;
    if (this.state.sessionId) this.state.sessionId = randomUUID();
    await this.report();
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    // destroy() closes Chromium and keeps the LocalAuth device linked.
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    this.client?.removeAllListeners();
    await Promise.all([
      this.transition('OFFLINE'),
      this.client?.destroy().catch(() => undefined),
    ]);
  }
}
