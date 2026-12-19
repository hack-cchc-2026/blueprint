import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { Queue, QueueEvents, Worker } from 'bullmq';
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
import { VectorStoreService } from '../vector/vector-store.service';
import { TransportModes } from '../omnichannel/transport-mode';
import { RoleSimulatorService } from '../omnichannel/role-simulator.service';
import { NotificationDispatcherService } from '../omnichannel/notification-dispatcher.service';
import { AutomationsService } from '../automations/automations.service';
import { GovernanceService } from '../governance/governance.service';
import {
  RealtimeEventsService,
  detectBlockerSignal,
  detectHseCritical,
  reportedDelay,
} from '../governance/realtime-events.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUserContext } from '../common/tenant-context';

export class QueueAcceptanceUnknown extends ServiceUnavailableException {}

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
  private outboundEvents: QueueEvents;
  private dispatchTimer?: NodeJS.Timeout;
  private recoveringDispatch = false;
  private inboundWorker: Worker<WaInboundJob>;
  private readonly modes = new TransportModes(process.env.WA_TRANSPORT);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly aiService?: AiService,
    @Optional() private readonly roleSimulator?: RoleSimulatorService,
    @Optional() private readonly governance?: GovernanceService,
    @Optional() private readonly realtimeEvents?: RealtimeEventsService,
    @Optional()
    @Inject(forwardRef(() => NotificationDispatcherService))
    private readonly notificationDispatcher?: NotificationDispatcherService,
    @Optional()
    @Inject(forwardRef(() => AutomationsService))
    private readonly automationsService?: AutomationsService,
    @Optional() private readonly vectorStore?: VectorStoreService,
  ) {}

  private async evaluateOperationalSignal(params: {
    tenantId: string;
    projectId?: string | null;
    senderName: string;
    text: string;
    sourceRef: string;
    actorEmail?: string;
  }) {
    const { tenantId, senderName, text, sourceRef, actorEmail } = params;
    if (!text.trim()) return { isHseCritical: false };
    // Avoid re-triggering on Destraba's own preventive alert template
    if (text.includes('Alerta Preventiva Destraba')) {
      return { isHseCritical: false };
    }

    const isHse = detectHseCritical(text);

    if (!isHse && !detectBlockerSignal(text)) return { isHseCritical: false };
    // Unassigned inbox reports must never be routed to an arbitrary tenant project.
    const targetProject = params.projectId
      ? await this.prisma.project.findFirst({
          where: { id: params.projectId, tenantId, status: 'ACTIVE' },
          include: {
            planVersions: {
              where: { kind: { in: ['BASE', 'REVISION'] } },
              orderBy: { versionNumber: 'desc' }, take: 1,
              include: { tasks: { orderBy: { wbsCode: 'asc' } } },
            },
          },
        })
      : null;

    if (isHse) {
      const audit = this.governance
        ? await this.governance
            .appendAuditEntry(this.prisma, {
              tenantId,
              projectId: targetProject?.id ?? null,
              actorEmail: actorEmail || senderName,
              folioPrefix: 'HSE',
              action: 'HSE_PRIORITY_ALERT',
              payload: { senderName, sourceRef, text: text.slice(0, 300) },
            })
            .catch(() => null)
        : null;

      this.realtimeEvents?.emit({
        tenantId,
        projectId: targetProject?.id ?? null,
        projectName: targetProject?.name,
        type: 'hse_alert',
        folio: audit?.folio ?? undefined,
        title: `Alerta de Seguridad (HSE) · ${senderName}`,
        detail: text.slice(0, 240),
      });

      // Notify every configured person (WhatsApp / Call) for HSE_CRITICAL
      void this.notificationDispatcher
        ?.dispatch({
          tenantId,
          projectId: targetProject?.id ?? null,
          projectName: targetProject?.name,
          eventType: 'HSE_CRITICAL',
          whatsappMessage: `🚨 *ALERTA SEGURIDAD (HSE) · ${audit?.folio || 'HSE'}*\nObra: ${targetProject?.name || 'Constructora'}\nReportado por: ${senderName}\nDetalle: ${text.slice(0, 240)}`,
          voiceObjective: `Alerta crítica de seguridad HSE (${audit?.folio || 'HSE'}) en ${targetProject?.name || 'la obra'}: ${text.slice(0, 220)}. Confirma recepción inmediata y activación de protocolo de seguridad.`,
        })
        .catch(() => undefined);

      return { isHseCritical: true };
    }

    if (targetProject) {
      const report = reportedDelay(text, targetProject.planVersions?.[0]?.tasks ?? []);
      if (!report) {
        await this.prisma.actionItem.create({
          data: {
            tenantId,
            projectId: targetProject.id,
            title: `Revisar reporte WhatsApp (${sourceRef}) y confirmar partida y días de atraso: ${text.slice(0, 160)}`,
            ownerRole: 'Jefe de Obra',
            dueDate: new Date().toISOString().slice(0, 10),
          },
        });
      } else {
        const { task: targetTask, slipDays } = report;
        const constraint = await this.prisma.planningConstraint.create({
          data: {
            tenantId,
            projectId: targetProject.id,
            wbsCode: targetTask.wbsCode,
            taskName: targetTask.name,
            cause: `Reporte WhatsApp (${senderName}): ${text.slice(0, 180)}`,
            sourceRef,
            sourceText: text.slice(0, 500),
            slipDays,
            status: 'OPEN',
          },
        });

        const audit = this.governance
          ? await this.governance
              .appendAuditEntry(this.prisma, {
                tenantId,
                projectId: targetProject.id,
                actorEmail: actorEmail || senderName,
                folioPrefix: 'OBS',
                action: 'OMNICHANNEL_CONSTRAINT_CREATED',
                payload: {
                  constraintId: constraint.id,
                  wbsCode: targetTask.wbsCode,
                  slipDays,
                  senderName,
                  sourceRef,
                },
              })
              .catch(() => null)
          : null;

        this.realtimeEvents?.emit({
          tenantId,
          projectId: targetProject.id,
          projectName: targetProject.name,
          type: 'constraint_created',
          folio: audit?.folio ?? undefined,
          title: `Nueva traba detectada vía WhatsApp (${targetTask.wbsCode})`,
          detail: text.slice(0, 200),
        });

        // Notify configured recipients for SCHEDULE_BLOCKER according to their channel rules
        void this.notificationDispatcher
          ?.dispatch({
            tenantId,
            projectId: targetProject.id,
            projectName: targetProject.name,
            eventType: 'SCHEDULE_BLOCKER',
            whatsappMessage: `⚠️ *Nueva Traba Detectada · ${audit?.folio || 'OBS'}*\nObra: ${targetProject.name}\nPartida afectada: ${targetTask.wbsCode} · ${targetTask.name} (+${slipDays} días)\nReporte (${senderName}): ${text.slice(0, 200)}`,
            voiceObjective: `Informar nueva traba de obra (${audit?.folio || 'OBS'}) en ${targetProject.name}, partida ${targetTask.wbsCode} (${targetTask.name}) con atraso estimado de ${slipDays} días: ${text.slice(0, 200)}.`,
          })
          .catch(() => undefined);
      }
    }

    return { isHseCritical: false };
  }

  getTransportMode(tenantId: string) {
    return this.modes.get(tenantId);
  }

  setTransportMode(tenantId: string, mode: unknown) {
    return this.modes.set(tenantId, mode);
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
    this.outboundEvents = new QueueEvents(WA_QUEUES.OUTBOUND, { prefix, connection: { url: redisUrl } });
    this.outboundEvents.on('completed', ({ jobId }) => {
      if (!jobId.startsWith('dispatch-')) {
        void this.recordSentMessage(jobId).catch(() => this.logger.warn('No se pudo guardar el mensaje enviado.'));
      }
    });
    const onDispatch = ({ jobId }: { jobId: string }) => {
      if (jobId.startsWith('dispatch-')) {
        void this.syncDispatch(jobId).catch(() => this.logger.warn('No se pudo actualizar el despacho de WhatsApp.'));
      }
    };
    this.outboundEvents.on('completed', onDispatch);
    this.outboundEvents.on('failed', onDispatch);
    // Queue events can be missed during startup, network loss or a failed transaction.
    // Reconcile from provider evidence only. Never enqueue a second send.
    void this.recoverDispatches();
    this.dispatchTimer = setInterval(() => void this.recoverDispatches(), 30_000);
    this.dispatchTimer.unref();
    this.inboundWorker = new Worker<WaInboundJob>(
      WA_QUEUES.INBOUND,
      job => this.handleInbound(job.data),
      { prefix, connection: { url: redisUrl } },
    );

    const logError = (err: Error) => this.logger.error(`Error de Redis WhatsApp: ${err.message}`);
    this.redis.on('error', logError);
    this.outboundQueue.on('error', logError);
    this.outboundEvents.on('error', logError);
    this.inboundWorker.on('error', logError);
    this.inboundWorker.on('failed', (_job, err) => {
      this.logger.error(`Error procesando mensaje entrante WA: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    clearInterval(this.dispatchTimer);
    await this.inboundWorker?.close();
    await this.outboundEvents?.close();
    await this.outboundQueue?.close();
    this.redis?.disconnect();
  }

  private async recoverDispatches() {
    if (this.recoveringDispatch) return;
    this.recoveringDispatch = true;
    try {
      await this.outboundEvents.waitUntilReady();
      const rows = await this.prisma.purchaseOrder.findMany({
        where: {
          tenant: { slug: this.config.tenantSlug },
          dispatchWaStatus: { in: ['PENDING', 'UNKNOWN'] }, dispatchWaJobId: { not: null },
        },
        select: { dispatchWaJobId: true, dispatchWaStatus: true },
      });
      for (const row of rows) {
        if (row.dispatchWaJobId) await this.syncDispatch(row.dispatchWaJobId, row.dispatchWaStatus === 'UNKNOWN')
          .catch(() => this.logger.warn('No se pudo actualizar el despacho de WhatsApp.'));
      }
    } catch {
      this.logger.warn('No se pudieron consultar los despachos pendientes.');
    } finally {
      this.recoveringDispatch = false;
    }
  }

  private async syncDispatch(jobId: string, alreadyUnknown = false) {
    const job = await this.outboundQueue.getJob(jobId);
    if (job && (!job.data.projectId || job.name !== 'send-wa')) return;
    const state = job ? await job.getState() : 'unknown';
    if (job && state !== 'completed' && state !== 'failed' && state !== 'unknown' &&
        Date.now() - job.timestamp < 15 * 60_000) return;
    // Only the worker's exact pre-send errors permit another attempt. An expired
    // job, stalled send or ambiguous provider error keeps the order claimed.
    const beforeSend = job && state === 'failed' && [
      'El número no está registrado en WhatsApp.',
      'La sesión de WhatsApp ya no está conectada.',
      'La sesión de WhatsApp cambió.',
    ].includes(job.failedReason);
    const status = state === 'completed' ? 'SENT' : beforeSend ? 'FAILED' : 'UNKNOWN';
    if (alreadyUnknown && status === 'UNKNOWN') return;
    await this.prisma.$transaction(async tx => {
      const order = await tx.purchaseOrder.findUnique({
        where: { dispatchWaJobId: jobId, tenant: { slug: this.config.tenantSlug } },
        select: { id: true, tenantId: true, projectId: true },
      });
      if (!order || (job && (job.data.tenantId !== order.tenantId || job.data.projectId !== order.projectId))) return;
      const { tenantId, projectId } = order;
      const { count } = await tx.purchaseOrder.updateMany({
        where: { id: order.id, tenantId, projectId, dispatchWaJobId: jobId,
          dispatchWaStatus: status === 'UNKNOWN' ? 'PENDING' : { in: ['PENDING', 'UNKNOWN'] } },
        data: { dispatchWaStatus: status, dispatchRequested: status !== 'FAILED' },
      });
      if (!count) return;
      if (job && status === 'SENT') {
        await this.saveSentMessage(tx, jobId, job.data, job.finishedOn);
      }
      await this.governance?.appendAuditEntry(tx, {
        tenantId, projectId, actorUserId: job?.data.requestedByUserId,
        action: 'DISPATCH_WHATSAPP_' + status, payload: { orderId: order.id, jobId },
      });
    });
  }

  private async recordSentMessage(jobId: string) {
    const job = await this.outboundQueue.getJob(jobId);
    if (!job || job.name !== 'send-wa') return;
    await this.saveSentMessage(this.prisma, jobId, job.data, job.finishedOn);
  }

  private async saveSentMessage(tx: Prisma.TransactionClient, jobId: string, data: WaOutboundJob, finishedOn?: number) {
    const { tenantId, projectId, sessionId, message, to } = data;
    const channel = EventChannel.WHATSAPP_DM;
    const externalId = `out_${sessionId}_${jobId}`;
    await tx.siteEvent.upsert({
      where: { tenantId_channel_externalId: { tenantId, channel, externalId } },
      update: {},
      create: {
        tenantId, projectId, channel, externalId,
        capturedAt: finishedOn ? new Date(finishedOn) : undefined,
        senderRef: 'Destraba (Saliente)',
        senderName: `Destraba → +${to}`,
        rawText: message,
        extractedJson: { direction: 'outbound', to },
      },
    });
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
        where: { tenantId, code: msg.projectCode, status: 'ACTIVE' },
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

    const isHse = detectHseCritical(rawText);
    const resolvedSenderName =
      matchedUser?.fullName || (msg.isGroup ? senderRef : msg.chatName) || senderRef;

    const savedEvent = await this.prisma.siteEvent.upsert({
      where: { tenantId_channel_externalId: { tenantId, channel, externalId: msg.externalId } },
      update: {},
      create: {
        tenantId,
        projectId,
        channel,
        externalId: msg.externalId,
        senderRef,
        senderName: resolvedSenderName,
        isHseCritical: isHse,
        extractedJson: Object.keys(extracted).length > 0 ? (extracted as Prisma.InputJsonObject) : undefined,
        rawText,
        capturedAt: new Date(msg.timestampIso),
      },
    });

    if (this.vectorStore) {
      this.vectorStore.indexSafe({
        tenantId,
        projectId,
        sourceType: 'WHATSAPP',
        sourceId: savedEvent.id,
        title: `WhatsApp · ${resolvedSenderName}`,
        content: `[${msg.timestampIso}] ${resolvedSenderName} (${channel}): ${rawText}${
          Object.keys(extracted).length > 0 ? `\nAnálisis/adjunto: ${JSON.stringify(extracted).slice(0, 600)}` : ''
        }`,
        metadata: { channel, isHseCritical: isHse, senderRef },
      });
    }

    if (digits && projectId && !msg.isGroup) {
      await this.automationsService
        ?.handleInboundWhatsappReply({
          tenantId,
          projectId,
          chatId: msg.from,
          isGroup: msg.isGroup,
          fromPhone: digits,
          text: rawText,
        })
        .catch(() => false);
    }

    if (savedEvent?.id && projectId) {
      void this.automationsService
        ?.triggerByEvent({
          tenantId,
          projectId,
          triggerType: 'INBOUND_FIELD_REPORT',
          scopedEntityIds: [savedEvent.id],
        })
        .catch(() => []);
    }

    await this.evaluateOperationalSignal({
      tenantId,
      projectId,
      senderName: resolvedSenderName,
      text: rawText,
      sourceRef: `WA-${msg.externalId.slice(-6)}`,
    }).catch(() => undefined);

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
    const transportMode = this.getTransportMode(ctx.tenantId);
    const canLink = configured && ctx.tenantRole === 'TENANT_ADMIN';
    if (configured && transportMode === 'sim') {
      return {
        status: 'CONNECTED' as const,
        transportMode,
        qrDataUrl: null,
        info: { pushname: 'Destraba (Simulador LLM)', phone: 'simulado' },
        updatedAt: new Date().toISOString(),
        canLink,
        canSend: this.canSend(ctx),
      };
    }
    const state = configured ? await this.readStatus() : null;
    return {
      status: configured ? state?.status ?? 'OFFLINE' : 'NOT_CONFIGURED',
      transportMode,
      qrDataUrl: canLink && state?.status === 'QR_READY' ? state.qrDataUrl : null,
      info: state?.status === 'CONNECTED' && this.canSend(ctx) ? state.info : null,
      updatedAt: state?.updatedAt ?? null,
      canLink,
      canSend: this.canSend(ctx),
    };
  }

  async getDispatchTransport(ctx: AuthUserContext) {
    if (!this.canSend(ctx)) return null;
    const transportMode = this.getTransportMode(ctx.tenantId);
    if (transportMode === 'sim') return { transportMode, sessionId: undefined };
    const state = await this.readStatus();
    if (state?.status !== 'CONNECTED' || !state.sessionId) return null;
    return { transportMode, sessionId: state.sessionId };
  }

  async sendMessage(
    ctx: AuthUserContext,
    input: unknown,
    opts?: { skipOperationalSignals?: boolean; forceSim?: boolean; dispatchJobId?: string; dispatchSessionId?: string },
  ) {
    if (!this.canSend(ctx)) throw new ForbiddenException('No tienes permiso para enviar por WhatsApp.');
    const transportMode = this.modes.forRequest(ctx.tenantId, input, opts?.forceSim);
    const parsed = WaSendSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException('Ingresa un número con código de país y un mensaje de hasta 2000 caracteres.');
    }
    const { to, message, projectId } = parsed.data;
    if (projectId && !await this.prisma.project.findFirst({
      where: { id: projectId, tenantId: ctx.tenantId, status: 'ACTIVE' },
      select: { id: true },
    })) {
      throw new BadRequestException('La obra no pertenece a tu constructora.');
    }

    // Channel-agnostic LLM Role Simulator transport (saves identical SiteEvent inbound reply)
    if (transportMode === 'sim') {
      const simJobId = `sim_out_${randomUUID()}`;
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
      const outIsHse = detectHseCritical(message);
      const inIsHse = detectHseCritical(simReply.replyText);

      await this.prisma.siteEvent.createMany({
        data: [{
          tenantId: ctx.tenantId,
          projectId: projectId ?? null,
          channel: EventChannel.WHATSAPP_DM,
          externalId: simJobId,
          senderRef: 'Destraba (Saliente)',
          senderName: `Destraba → ${simReply.senderName}`,
          rawText: message,
          isHseCritical: outIsHse,
          capturedAt: now,
          extractedJson: { simulated: true, direction: 'outbound', to, requestedByUserId: ctx.userId },
        }, {
          tenantId: ctx.tenantId,
          projectId: projectId ?? null,
          channel: EventChannel.WHATSAPP_DM,
          externalId: `sim_in_${Date.now()}_${randomUUID().slice(0, 6)}`,
          senderRef: to,
          senderName: simReply.senderName,
          rawText: simReply.replyText,
          isHseCritical: inIsHse,
          capturedAt: new Date(now.getTime() + 1000),
          extractedJson: { simulated: true, direction: 'inbound', usedLlm: simReply.usedLlm },
        }],
      });
      // Simulations never write live schedule constraints or notify operational recipients.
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
    if (opts?.dispatchJobId && (opts.dispatchSessionId !== state.sessionId ||
        this.getTransportMode(ctx.tenantId) !== transportMode)) {
      throw new ConflictException('Cambió la conexión de WhatsApp. Vuelve a abrir la solicitud.');
    }
    const job = await this.outboundQueue.add('send-wa', {
      ...parsed.data,
      tenantId: ctx.tenantId,
      sessionId: state.sessionId,
      requestedByUserId: ctx.userId,
    }, opts?.dispatchJobId ? { jobId: opts.dispatchJobId } : undefined).catch(() => {
      throw new QueueAcceptanceUnknown('No se pudo confirmar el envío a la cola de WhatsApp.');
    });

    // The worker can already have sent the message. Never invite a retry on an audit failure.
    await this.governance?.appendAuditEntry(this.prisma, {
      tenantId: ctx.tenantId,
      projectId,
      actorUserId: ctx.userId,
      actorEmail: ctx.email,
      action: 'WA_MESSAGE_QUEUED',
      payload: { to, jobId: job.id },
    }).catch(() => this.logger.error(`No se pudo auditar el envío WA ${job.id}.`));

    return { queued: true, jobId: job.id! };
  }

  async getSendStatus(ctx: AuthUserContext, jobId: string) {
    if (!this.canSend(ctx)) throw new ForbiddenException();
    if (jobId.startsWith('sim_')) {
      const event = await this.prisma.siteEvent.findFirst({
        where: {
          tenantId: ctx.tenantId, channel: EventChannel.WHATSAPP_DM, externalId: jobId,
          extractedJson: { path: ['requestedByUserId'], equals: ctx.userId },
        },
        select: { id: true },
      });
      if (!event) throw new NotFoundException('Envío de WhatsApp no encontrado.');
      return { status: 'SENT' as const };
    }
    const job = /^\d+$/.test(jobId) ? await this.outboundQueue.getJob(jobId) : null;
    if (!job || job.data.tenantId !== ctx.tenantId || job.data.requestedByUserId !== ctx.userId) {
      throw new NotFoundException('Envío de WhatsApp no encontrado.');
    }
    const state = await job.getState();
    return { status: state === 'completed' ? 'SENT' : state === 'failed' ? 'FAILED' : 'PENDING' } as const;
  }

  async waitForSend(ctx: AuthUserContext, jobId: string, timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const result = await this.getSendStatus(ctx, jobId);
      if (result.status !== 'PENDING' || Date.now() >= deadline) return result;
      await delay(250);
    }
  }

  async listMessages(ctx: AuthUserContext) {
    const simulated = this.getTransportMode(ctx.tenantId) === 'sim';
    const rows = await this.prisma.siteEvent.findMany({
      where: {
        tenantId: ctx.tenantId,
        projectId: ctx.tenantRole === 'MEMBER' ? { in: ctx.projectRoles.map(r => r.projectId) } : undefined,
        channel: { in: [EventChannel.WHATSAPP_DM, EventChannel.WHATSAPP_GROUP] },
        ...(simulated
          ? { externalId: { startsWith: 'sim\\_' } }
          : { OR: [{ externalId: null }, { NOT: { externalId: { startsWith: 'sim\\_' } } }] }),
      },
      orderBy: { capturedAt: 'desc' },
      take: 30,
    });
    if (!Array.isArray(rows)) return rows;
    const filtered = rows.filter(row =>
      Boolean((row.extractedJson as { simulated?: boolean } | null)?.simulated) === simulated,
    );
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
