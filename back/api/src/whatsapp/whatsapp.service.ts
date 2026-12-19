import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import {
  classifyWaMediaMime,
  getWaConfig,
  WA_MEDIA_MAX_BYTES,
  WA_QUEUES,
  WaSendSchema,
  WaStatusSchema,
  type WaInboundJob,
  type WaMediaKind,
  type WaMediaMetadata,
  type WaOutboundJob,
  type WaStatus,
} from '@destraba/shared';
import { EventChannel, type Prisma } from '@destraba/database';
import { AiService } from '../ai/ai.service';
import { RoleSimulatorService } from '../omnichannel/role-simulator.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUserContext } from '../common/tenant-context';

interface StoredMediaMetadata extends WaMediaMetadata {
  storageKey: string;
}

const MEDIA_LABELS: Record<WaMediaKind, { aiPrefix: string; fallback: string; defaultBase: string }> = {
  image: {
    aiPrefix: 'Descripción IA de imagen',
    fallback: '[Imagen recibida]',
    defaultBase: 'imagen',
  },
  audio: {
    aiPrefix: 'Transcripción de audio',
    fallback: '[Audio recibido]',
    defaultBase: 'audio',
  },
  document: {
    aiPrefix: 'Resumen IA de PDF',
    fallback: '[Documento PDF recibido]',
    defaultBase: 'documento',
  },
};

function sanitizeDisplayFilename(raw: string | undefined, defaultBase: string, ext: string): string {
  const cleaned = (raw || '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120);
  if (!cleaned) return `${defaultBase}${ext}`;
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

@Injectable()
export class WhatsappService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsappService.name);
  private readonly config = getWaConfig();
  private redis: Redis;
  private outboundQueue: Queue<WaOutboundJob>;
  private inboundWorker: Worker<WaInboundJob>;
  private transportMode: 'real' | 'sim' =
    process.env.WA_TRANSPORT === 'sim' ? 'sim' : 'real';

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly aiService?: AiService,
    @Optional() private readonly roleSimulator?: RoleSimulatorService,
  ) {}

  getTransportMode(): 'real' | 'sim' {
    return this.transportMode;
  }

  setTransportMode(mode: 'real' | 'sim') {
    this.transportMode = mode;
    return { transportMode: this.transportMode };
  }

  private getMediaRoot() {
    return path.resolve(process.env.WA_MEDIA_PATH || '.wa_media');
  }

  private resolveSafeMediaPath(storageKey: string): string | null {
    if (!storageKey || storageKey.includes('\0') || path.isAbsolute(storageKey)) return null;
    const root = this.getMediaRoot();
    const resolved = path.resolve(root, storageKey);
    return resolved.startsWith(root + path.sep) ? resolved : null;
  }

  onModuleInit() {
    const { redisUrl, prefix } = this.config;
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 3000 });
    this.outboundQueue = new Queue<WaOutboundJob>(WA_QUEUES.OUTBOUND, {
      prefix,
      connection: { url: redisUrl, maxRetriesPerRequest: 1, enableOfflineQueue: false },
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 86400, count: 500 },
      },
    });
    this.inboundWorker = new Worker<WaInboundJob>(
      WA_QUEUES.INBOUND,
      job => this.handleInbound(job.data),
      { prefix, connection: { url: redisUrl } },
    );

    const logError = (err: Error) => this.logger.error(`Error de Redis WhatsApp: ${err.message}`);
    this.redis.on('error', logError);
    this.outboundQueue.on('error', logError);
    this.inboundWorker.on('error', logError);
    this.inboundWorker.on('failed', (_job, err) => {
      this.logger.error(`Error procesando mensaje entrante WA: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    await this.inboundWorker?.close();
    await this.outboundQueue?.close();
    this.redis?.disconnect();
  }

  private async handleInbound(msg: WaInboundJob) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { slug: this.config.tenantSlug },
      select: { id: true, status: true },
    });
    if (tenant?.status !== 'ACTIVE') {
      throw new Error('La constructora configurada para WhatsApp no existe o está inactiva.');
    }

    const tenantId = tenant.id;
    let projectId: string | undefined;
    if (msg.projectCode) {
      const project = await this.prisma.project.findFirst({
        where: { tenantId, code: msg.projectCode },
        select: { id: true },
      });
      if (!project) throw new Error('La obra configurada para WhatsApp no pertenece a esta constructora.');
      projectId = project.id;
    }
    const senderRef = (msg.isGroup && msg.author) || msg.from;
    // LIDs and group identifiers are not telephone numbers.
    const digits = /^(\d+)@c\.us$/.exec(senderRef)?.[1];
    const matchedUser = digits ? await this.prisma.user.findFirst({
      where: { tenantId, isActive: true, phone: { in: [digits, `+${digits}`] } },
      select: { fullName: true },
    }) : null;
    const channel = msg.isGroup ? EventChannel.WHATSAPP_GROUP : EventChannel.WHATSAPP_DM;

    if (typeof this.prisma.siteEvent.findUnique === 'function') {
      const existing = await this.prisma.siteEvent.findUnique({
        where: { tenantId_channel_externalId: { tenantId, channel, externalId: msg.externalId } },
        select: { id: true },
      });
      if (existing) return;
    }

    let rawText = msg.body || '';
    let storedMedia: StoredMediaMetadata | undefined;

    if (msg.media) {
      const classified = classifyWaMediaMime(msg.media.mimetype);
      const buffer = classified ? Buffer.from(msg.media.dataBase64, 'base64') : null;
      if (classified && buffer && buffer.length > 0 && buffer.length <= WA_MEDIA_MAX_BYTES) {
        const labels = MEDIA_LABELS[classified.kind];
        const filename = sanitizeDisplayFilename(msg.media.filename, labels.defaultBase, classified.ext);
        const storageKey = `${tenantId}/${randomUUID()}${classified.ext}`;
        const targetPath = this.resolveSafeMediaPath(storageKey);
        if (!targetPath) throw new Error('Ruta de almacenamiento multimedia inválida.');

        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, buffer);

        const caption = msg.body?.trim() || undefined;
        const analysis = this.aiService
          ? await this.aiService.analyzeMedia({
              kind: classified.kind,
              mimetype: classified.mimetype,
              buffer,
              filename,
              caption,
            })
          : { status: 'SKIPPED' as const };

        if (caption && analysis.text) {
          rawText = `${caption}\n\n[${labels.aiPrefix}]: ${analysis.text}`;
        } else if (analysis.text) {
          rawText = `[${labels.aiPrefix}]: ${analysis.text}`;
        } else if (caption) {
          rawText = `${caption}\n\n${labels.fallback}`;
        } else {
          rawText = labels.fallback;
        }

        storedMedia = {
          kind: classified.kind,
          mimetype: classified.mimetype,
          filename,
          filesize: buffer.length,
          storageKey,
          ...(caption ? { caption } : {}),
          ...(analysis.text ? { aiText: analysis.text } : {}),
          aiStatus: analysis.status,
          ...(analysis.model ? { aiModel: analysis.model } : {}),
        };
      }
    }

    if (!rawText.trim() && !storedMedia) return;

    const extracted: Record<string, unknown> = {};
    if (msg.isGroup) {
      extracted.chatId = msg.from;
      extracted.chatName = msg.chatName;
    }
    if (storedMedia) {
      extracted.media = storedMedia;
    }

    await this.prisma.siteEvent.upsert({
      where: { tenantId_channel_externalId: { tenantId, channel, externalId: msg.externalId } },
      update: {},
      create: {
        tenantId,
        projectId,
        channel,
        externalId: msg.externalId,
        senderRef,
        senderName: matchedUser?.fullName || (msg.isGroup ? senderRef : msg.chatName) || senderRef,
        extractedJson: Object.keys(extracted).length > 0 ? (extracted as Prisma.InputJsonObject) : undefined,
        rawText,
        capturedAt: new Date(msg.timestampIso),
      },
    });

    this.logger.log(
      `Mensaje WA guardado (${channel}) de ${senderRef}` +
        (storedMedia ? ` [${storedMedia.kind}, IA=${storedMedia.aiStatus}]` : ' [texto]'),
    );

    if (process.env.WA_ECHO_AI_TEST === 'true') {
      const state = await this.readStatus().catch(() => null);
      if (state?.status === 'CONNECTED' && state.sessionId) {
        const echoPrefix = storedMedia
          ? `Eco IA (${storedMedia.kind} · ${storedMedia.filename}):`
          : 'Eco recibido:';
        const echoText = `${echoPrefix}\n${rawText}`;
        await this.outboundQueue.add('send-wa-echo', {
          tenantId,
          projectId,
          sessionId: state.sessionId,
          to: digits || '0',
          chatId: msg.from,
          message: echoText,
          ...(msg.media && storedMedia
            ? {
                media: {
                  kind: storedMedia.kind,
                  mimetype: storedMedia.mimetype,
                  filename: storedMedia.filename,
                  dataBase64: msg.media.dataBase64,
                },
              }
            : {}),
          requestedByUserId: 'wa-echo-test',
        }).catch((err: Error) => {
          this.logger.warn(`No se pudo encolar eco WA para ${msg.from}: ${err.message}`);
        });
      }
    }
  }

  private canSend(ctx: AuthUserContext) {
    return ctx.tenantSlug === this.config.tenantSlug &&
      (ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER');
  }

  private async readStatus(): Promise<WaStatus | null> {
    const raw = await this.redis.get(this.config.statusKey).catch(() => {
      throw new ServiceUnavailableException('No se pudo consultar la conexión con WhatsApp.');
    });
    if (!raw) return null;
    try {
      return WaStatusSchema.parse(JSON.parse(raw));
    } catch {
      this.logger.warn('Estado de WhatsApp inválido en Redis.');
      return null;
    }
  }

  async getStatus(ctx: AuthUserContext) {
    const configured = ctx.tenantSlug === this.config.tenantSlug;
    const state = configured ? await this.readStatus() : null;
    const canLink = configured && ctx.tenantRole === 'TENANT_ADMIN';
    if (this.transportMode === 'sim') {
      return {
        status: 'CONNECTED' as const,
        transportMode: this.transportMode,
        qrDataUrl: null,
        info: { pushname: 'Destraba (Simulador LLM)', phone: 'simulado' },
        updatedAt: new Date().toISOString(),
        canLink,
        canSend: this.canSend(ctx),
      };
    }
    return {
      status: configured ? state?.status ?? 'OFFLINE' : 'NOT_CONFIGURED',
      transportMode: this.transportMode,
      qrDataUrl: canLink && state?.status === 'QR_READY' ? state.qrDataUrl : null,
      info: state?.status === 'CONNECTED' && this.canSend(ctx) ? state.info : null,
      updatedAt: state?.updatedAt ?? null,
      canLink,
      canSend: this.canSend(ctx),
    };
  }

  async sendMessage(ctx: AuthUserContext, input: unknown) {
    if (!this.canSend(ctx)) throw new ForbiddenException('No tienes permiso para enviar por WhatsApp.');
    const parsed = WaSendSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException('Ingresa un número con código de país y un mensaje de hasta 2000 caracteres.');
    }
    const { to, message, projectId } = parsed.data;
    if (projectId && !await this.prisma.project.findFirst({
      where: { id: projectId, tenantId: ctx.tenantId },
      select: { id: true },
    })) {
      throw new BadRequestException('La obra no pertenece a tu constructora.');
    }

    // Channel-agnostic LLM Role Simulator transport (saves identical SiteEvent inbound reply)
    if (this.transportMode === 'sim') {
      const simJobId = `sim_${Date.now()}`;
      const simReply = this.roleSimulator
        ? await this.roleSimulator.simulateWhatsappReply({
            tenantId: ctx.tenantId,
            projectId,
            toPhone: to,
            outboundMessage: message,
          })
        : {
            senderName: 'Contacto de Obra',
            replyText: 'Recibido, reviso ahora mismo y te confirmo.',
            usedLlm: false,
          };

      const now = new Date();
      await this.prisma.siteEvent.create({
        data: {
          tenantId: ctx.tenantId,
          projectId: projectId ?? null,
          channel: EventChannel.WHATSAPP_DM,
          externalId: `sim_out_${Date.now()}_${randomUUID().slice(0, 6)}`,
          senderRef: 'Destraba (Saliente)',
          senderName: `Destraba → ${simReply.senderName}`,
          rawText: message,
          capturedAt: now,
          extractedJson: { simulated: true, direction: 'outbound', to },
        },
      });

      await this.prisma.siteEvent.create({
        data: {
          tenantId: ctx.tenantId,
          projectId: projectId ?? null,
          channel: EventChannel.WHATSAPP_DM,
          externalId: `sim_in_${Date.now()}_${randomUUID().slice(0, 6)}`,
          senderRef: to,
          senderName: simReply.senderName,
          rawText: simReply.replyText,
          capturedAt: new Date(now.getTime() + 1000),
          extractedJson: { simulated: true, direction: 'inbound', usedLlm: simReply.usedLlm },
        },
      });

      await this.prisma.auditLog.create({
        data: {
          tenantId: ctx.tenantId,
          projectId,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          action: 'WA_MESSAGE_SIMULATED',
          payloadJson: { to, jobId: simJobId, replyFrom: simReply.senderName },
        },
      }).catch(() => undefined);

      return {
        queued: true,
        jobId: simJobId,
        simulatedReply: {
          senderName: simReply.senderName,
          text: simReply.replyText,
        },
      };
    }

    const state = await this.readStatus();
    if (state?.status !== 'CONNECTED' || !state.sessionId) {
      throw new ServiceUnavailableException('WhatsApp no está conectado. Verifica el vínculo antes de enviar.');
    }
    const job = await this.outboundQueue.add('send-wa', {
      ...parsed.data,
      tenantId: ctx.tenantId,
      sessionId: state.sessionId,
      requestedByUserId: ctx.userId,
    }).catch(() => {
      throw new ServiceUnavailableException('No se pudo confirmar el envío a la cola de WhatsApp.');
    });

    // The worker can already have sent the message. Never invite a retry on an audit failure.
    await this.prisma.auditLog.create({
      data: {
        tenantId: ctx.tenantId,
        projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        action: 'WA_MESSAGE_QUEUED',
        payloadJson: { to, jobId: job.id },
      },
    }).catch(() => this.logger.error(`No se pudo auditar el envío WA ${job.id}.`));

    return { queued: true, jobId: job.id };
  }

  async getSendStatus(ctx: AuthUserContext, jobId: string) {
    if (!this.canSend(ctx)) throw new ForbiddenException();
    if (jobId.startsWith('sim_')) {
      return { status: 'SENT' as const };
    }
    const job = /^\d+$/.test(jobId) ? await this.outboundQueue.getJob(jobId) : null;
    if (!job || job.data.tenantId !== ctx.tenantId || job.data.requestedByUserId !== ctx.userId) {
      throw new NotFoundException('Envío de WhatsApp no encontrado.');
    }
    const state = await job.getState();
    return { status: state === 'completed' ? 'SENT' : state === 'failed' ? 'FAILED' : 'PENDING' };
  }

  async listMessages(ctx: AuthUserContext) {
    const rows = await this.prisma.siteEvent.findMany({
      where: {
        tenantId: ctx.tenantId,
        projectId: ctx.tenantRole === 'MEMBER' ? { in: ctx.projectRoles.map(r => r.projectId) } : undefined,
        channel: { in: [EventChannel.WHATSAPP_DM, EventChannel.WHATSAPP_GROUP] },
      },
      orderBy: { capturedAt: 'desc' },
      take: 30,
    });
    if (!Array.isArray(rows)) return rows;
    const filtered =
      this.transportMode === 'sim'
        ? rows.filter((row) => Boolean((row.extractedJson as { simulated?: boolean } | null)?.simulated))
        : rows;
    return filtered.map((row) => {
      const extracted = row.extractedJson as { chatId?: string; chatName?: string; media?: StoredMediaMetadata } | null;
      if (!extracted?.media) return row;
      const { storageKey: _hidden, ...publicMedia } = extracted.media;
      return {
        ...row,
        extractedJson: {
          ...extracted,
          media: publicMedia,
        },
      };
    });
  }

  async getMediaFile(ctx: AuthUserContext, eventId: string) {
    const event = await this.prisma.siteEvent.findFirst({
      where: {
        id: eventId,
        tenantId: ctx.tenantId,
        projectId: ctx.tenantRole === 'MEMBER' ? { in: ctx.projectRoles.map(r => r.projectId) } : undefined,
        channel: { in: [EventChannel.WHATSAPP_DM, EventChannel.WHATSAPP_GROUP] },
      },
      select: { extractedJson: true },
    });
    const media = (event?.extractedJson as { media?: StoredMediaMetadata } | null)?.media;
    if (!media?.storageKey || !media.mimetype) {
      throw new NotFoundException('Archivo multimedia no encontrado.');
    }
    const targetPath = this.resolveSafeMediaPath(media.storageKey);
    if (!targetPath) {
      throw new NotFoundException('Archivo multimedia no encontrado.');
    }
    const buffer = await fs.readFile(targetPath).catch(() => null);
    if (!buffer) {
      throw new NotFoundException('Archivo multimedia no disponible en almacenamiento.');
    }
    return {
      buffer,
      mimetype: media.mimetype,
      filename: media.filename || 'adjunto',
    };
  }
}
