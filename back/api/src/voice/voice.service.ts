import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import * as fs from 'fs';
import * as path from 'path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import twilio from 'twilio';
import { z } from 'zod';
import { trialDurationSeconds, trialObjective } from '@destraba/shared';
import { PrismaService } from '../prisma/prisma.service';
import { TransportModes } from '../omnichannel/transport-mode';
import { RoleSimulatorService } from '../omnichannel/role-simulator.service';
import { VectorStoreService } from '../vector/vector-store.service';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import type { AuthUserContext } from '../common/tenant-context';

export interface VoiceTranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  startMs?: number;
  endMs?: number;
}

export interface VoiceLogEntry {
  timestamp: string;
  source: 'twilio' | 'openai' | 'system';
  event: string;
  detail?: string;
}

export interface VoiceCallContext {
  id: string;
  requestId?: string;
  requestedBy?: string;
  tenantId?: string;
  transportMode?: 'real' | 'sim';
  trial?: boolean;
  tenantName: string;
  projectId?: string;
  projectName?: string;
  objective?: string;
  voice: string;
  direction: 'outbound' | 'inbound';
  to: string;
  from: string;
  callSid?: string;
  streamSid?: string;
  status: string;
  summary?: string;
  outcome?: string;
  endedReason?: string;
  createdAt: string;
  endedAt?: string;
  transcript: VoiceTranscriptEntry[];
  logs: VoiceLogEntry[];
}

export interface CreateOutboundCallInput {
  to: string;
  projectId?: string;
  objective?: string;
  voice?: 'alloy' | 'ash' | 'ballad' | 'coral' | 'echo' | 'sage' | 'shimmer' | 'verse';
}

const createCallSchema = z.object({
  requestId: z.string().uuid().optional(),
  to: z.string().trim().max(40).regex(/^\+?[0-9 ()-]+$/, 'Ingresa un número de teléfono válido'),
  projectId: z.string().min(1).optional(),
  objective: z.string().max(1000).optional(),
  voice: z
    .enum(['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'])
    .optional(),
});

const e164 = /^\+[1-9]\d{7,14}$/;
const terminalStatuses = new Set(['completed', 'failed', 'canceled', 'busy', 'no-answer', 'rejected']);

function providerError(error: unknown) {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'number' && Number.isSafeInteger(code)
    ? `Twilio rechazó la solicitud (código ${code}).`
    : 'No se pudo confirmar el resultado con Twilio. Revisa el historial antes de reintentar.';
}

@Injectable()
export class VoiceService {
  private readonly callContexts = new Map<string, VoiceCallContext>();
  private readonly recentCalls: VoiceCallContext[] = [];
  private readonly callEndedListeners: Array<(ctx: VoiceCallContext) => void | Promise<void>> = [];
  private readonly notifiedEndIds = new Set<string>();
  private trialClaimed = false;
  private readonly storagePath: string;
  private readonly modes = new TransportModes(process.env.VOICE_TRANSPORT);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly roleSimulator?: RoleSimulatorService,
    @Optional() private readonly vectorStore?: VectorStoreService,
  ) {
    this.storagePath =
      process.env.VOICE_LOG_PATH ||
      path.join(process.cwd(), 'data', 'voice-calls-log.json');
    this.loadFromDisk();
  }

  getTransportMode(tenantId: string) {
    return this.modes.get(tenantId);
  }

  setTransportMode(tenantId: string, mode: unknown) {
    return this.modes.set(tenantId, mode);
  }

  private getTwilioClient() {
    return twilio(this.apiKeySid, this.apiKeySecret, {
      accountSid: this.accountSid,
    });
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(this.storagePath)) {
        const raw = fs.readFileSync(this.storagePath, 'utf-8');
        const parsed = JSON.parse(raw) as VoiceCallContext[];
        if (Array.isArray(parsed)) {
          for (const item of parsed.slice(0, 50)) {
            this.callContexts.set(item.id, item);
            this.recentCalls.push(item);
          }
        }
      }
    } catch (err) {
      console.error('[Voice] Could not load persisted call logs:', err);
    }
  }

  private persistToDisk() {
    try {
      const dir = path.dirname(this.storagePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify(this.recentCalls.slice(0, 50), null, 2),
        'utf-8',
      );
    } catch (err) {
      console.error('[Voice] Could not persist call logs:', err);
    }
  }

  get accountSid(): string {
    return (process.env.TWILIO_ACCOUNT_SID || '').trim();
  }

  get apiKeySid(): string {
    return (process.env.TWILIO_API_KEY_SID || '').trim();
  }

  get apiKeySecret(): string {
    return (process.env.TWILIO_API_KEY_SECRET || '').trim();
  }

  get twimlAppSid(): string {
    return (process.env.TWILIO_TWIML_APP_SID || '').trim();
  }

  get phoneNumber(): string {
    return (process.env.TWILIO_PHONE_NUMBER || '').trim();
  }

  get publicBaseUrl(): string {
    const origin = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    try {
      const url = new URL(origin);
      return url.protocol === 'https:' && url.origin === origin ? origin : '';
    } catch {
      return '';
    }
  }

  get openaiConfigured(): boolean {
    return Boolean((process.env.OPENAI_API_KEY || '').trim());
  }

  get liveModel(): string {
    return process.env.OPENAI_REALTIME_MODEL?.trim() || 'gpt-realtime';
  }

  private get trialRequired() {
    return process.env.AUTO_SEED_DEMO === 'true' || process.env.NODE_ENV === 'demo' ||
      Boolean(process.env.VOICE_ALLOWED_DESTINATION || process.env.VOICE_TRIAL_KEY);
  }

  private get missingFields() {
    const checks = {
      TWILIO_ACCOUNT_SID: /^AC[\da-f]{32}$/i.test(this.accountSid),
      TWILIO_API_KEY_SID: /^SK[\da-f]{32}$/i.test(this.apiKeySid),
      TWILIO_API_KEY_SECRET: !!this.apiKeySecret,
      TWILIO_PHONE_NUMBER: e164.test(this.phoneNumber),
      TWILIO_AUTH_TOKEN: !!process.env.TWILIO_AUTH_TOKEN?.trim(),
      PUBLIC_BASE_URL: !!this.publicBaseUrl,
      OPENAI_API_KEY: this.openaiConfigured,
      VOICE_ALLOWED_DESTINATION: !this.trialRequired || e164.test(process.env.VOICE_ALLOWED_DESTINATION?.trim() || ''),
      VOICE_TRIAL_KEY: !this.trialRequired || (process.env.VOICE_TRIAL_KEY?.trim().length ?? 0) >= 32,
    };
    return Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  }

  get isConfigured(): boolean {
    return !this.missingFields.length;
  }

  private trialAuthorized(user: AuthUserContext, key?: string) {
    const expected = Buffer.from(process.env.VOICE_TRIAL_KEY?.trim() || '');
    const given = Buffer.from(key || '');
    return user.tenantRole === 'TENANT_ADMIN' && expected.length >= 32 &&
      expected.length === given.length && timingSafeEqual(expected, given);
  }

  // One database claim per trial key, even across simultaneous requests or a restart.
  // Never release the claim after an ambiguous response from the provider.
  private async claimTrial(user: AuthUserContext, key: string, attemptId: string) {
    try {
      await this.prisma.auditLog.create({ data: {
        id: 'voice-trial-' + createHash('sha256').update(key).digest('hex'),
        tenantId: user.tenantId, actorUserId: user.userId,
        action: 'VOICE_TRIAL_CLAIMED', payloadJson: { attemptId },
      } });
      this.trialClaimed = true;
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        this.trialClaimed = true;
        throw new ConflictException('El ensayo ya tiene un intento. Consulta el historial.');
      }
      throw new ServiceUnavailableException('No se pudo registrar el ensayo. No se marcó.');
    }
  }

  getContext(contextId?: string): VoiceCallContext | undefined {
    if (!contextId) return undefined;
    return this.callContexts.get(contextId);
  }

  private canAccessCall(user: AuthUserContext, call: VoiceCallContext, action: 'read' | 'write') {
    if (call.tenantId !== user.tenantId) return false;
    // Legacy logs have no stable project ID. Never infer access from a name.
    if (!call.projectId) return user.tenantRole === 'TENANT_ADMIN';
    try {
      authorizeProjectAccess(user, call.projectId, action);
      return true;
    } catch {
      return false;
    }
  }

  private createInboundContext(tenant: { id: string; name: string }, callSid: string, from?: string): VoiceCallContext {
    const id = `in_${randomUUID()}`;
    const ctx: VoiceCallContext = {
      id,
      tenantId: tenant.id,
      tenantName: tenant.name,
      transportMode: 'real',
      voice: process.env.OPENAI_REALTIME_VOICE || 'coral',
      direction: 'inbound',
      to: this.phoneNumber || 'Destraba',
      from: from || 'Llamada entrante',
      callSid,
      status: 'ringing',
      createdAt: new Date().toISOString(),
      transcript: [],
      logs: [],
    };
    this.callContexts.set(id, ctx);
    this.recentCalls.unshift(ctx);
    if (this.recentCalls.length > 50) this.recentCalls.pop();
    this.persistToDisk();
    return ctx;
  }

  appendTranscript(
    ctx: VoiceCallContext | undefined,
    role: 'user' | 'assistant',
    text: string,
  ) {
    if (!ctx) return;
    const cleaned = text.trim();
    if (!cleaned) return;
    ctx.transcript.push({
      role,
      text: cleaned,
      timestamp: new Date().toISOString(),
    });
    this.persistToDisk();
  }

  // Live delivers interleaved fragments without turn IDs. Keep each speaker's
  // whitespace intact and split on pauses in the audio timeline.
  appendLiveTranscript(
    ctx: VoiceCallContext,
    role: VoiceTranscriptEntry['role'],
    delta: string,
    startMs: number,
    endMs: number,
  ) {
    if (!delta || typeof delta !== 'string') return;
    const entries = ctx.transcript;
    for (let i = entries.length - 1; i >= 0; i--) {
      const previous = entries[i];
      if (previous.role !== role) continue;
      if (previous.endMs !== undefined && startMs - previous.endMs < 1000) {
        previous.text += delta;
        previous.endMs = endMs;
        // The next segment, log or close persists the accumulated text.
        return;
      }
      break;
    }
    entries.push({ role, text: delta, timestamp: new Date().toISOString(), startMs, endMs });
    this.persistToDisk();
  }

  appendLog(
    ctx: VoiceCallContext | undefined,
    source: 'twilio' | 'openai' | 'system',
    event: string,
    detail?: string,
  ) {
    if (!ctx) return;
    ctx.logs.push({
      timestamp: new Date().toISOString(),
      source,
      event,
      detail,
    });
    if (ctx.logs.length > 250) {
      ctx.logs.shift();
    }
    this.persistToDisk();
  }

  onCallEnded(listener: (ctx: VoiceCallContext) => void | Promise<void>) {
    this.callEndedListeners.push(listener);
  }

  setCallMetadata(
    ctx: VoiceCallContext | undefined,
    patch: Partial<Pick<VoiceCallContext, 'callSid' | 'streamSid' | 'summary' | 'outcome' | 'endedReason'>>,
  ) {
    if (!ctx) return;
    if (patch.callSid) ctx.callSid = patch.callSid;
    if (patch.streamSid) ctx.streamSid = patch.streamSid;
    if (patch.summary) ctx.summary = patch.summary;
    if (patch.outcome) ctx.outcome = patch.outcome;
    if (patch.endedReason) ctx.endedReason = patch.endedReason;
    this.persistToDisk();
  }

  markStatus(ctx: VoiceCallContext | undefined, status: string) {
    if (!ctx) return;
    ctx.status = status;
    if (terminalStatuses.has(status)) {
      ctx.endedAt = ctx.endedAt || new Date().toISOString();
      if (!this.notifiedEndIds.has(ctx.id)) {
        this.notifiedEndIds.add(ctx.id);
        for (const cb of this.callEndedListeners) {
          Promise.resolve(cb(ctx)).catch((err) =>
            console.error('[Voice] onCallEnded listener error:', err),
          );
        }
      }
      if (this.vectorStore && ctx.tenantId) {
        const transcriptLines = ctx.transcript
          .map((t) => `${t.role === 'assistant' ? 'Agente IA' : 'Contacto'}: ${t.text}`)
          .join('\n');
        this.vectorStore.indexSafe({
          tenantId: ctx.tenantId,
          projectId: ctx.projectId ?? null,
          sourceType: 'VOICE_CALL',
          sourceId: ctx.callSid || ctx.id,
          title: `Llamada IA (${ctx.direction}) ${ctx.to || ctx.from} · ${ctx.objective || 'Seguimiento'}`,
          content: [
            `Estado: ${ctx.status}. Propósito: ${ctx.objective || 'N/A'}.`,
            ctx.summary ? `Resumen: ${ctx.summary}` : '',
            transcriptLines ? `Transcripción:\n${transcriptLines}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          metadata: {
            direction: ctx.direction,
            status: ctx.status,
            to: ctx.to,
            from: ctx.from,
            endedReason: ctx.endedReason,
          },
        });
      }
    }
    this.persistToDisk();
  }

  async hangupCall(callSid: string, ctx?: VoiceCallContext, reason?: string): Promise<boolean> {
    if (!this.isConfigured || !callSid) return false;
    try {
      const client = this.getTwilioClient();
      await client.calls(callSid).update({ status: 'completed' });
      this.appendLog(ctx, 'twilio', 'call.hangup');
      if (reason && ctx) {
        ctx.endedReason = ctx.endedReason || reason;
      }
      this.markStatus(ctx, 'completed');
      return true;
    } catch (err) {
      const msg = providerError(err);
      this.appendLog(ctx, 'twilio', 'call.hangup_error', msg);
      console.error('[Voice] Error hanging up call via Twilio:', msg);
      return false;
    }
  }

  async hangupByContextId(user: AuthUserContext, contextId: string, trialKey?: string) {
    const ctx = this.callContexts.get(contextId);
    if (!ctx || !this.canAccessCall(user, ctx, 'write') ||
        (ctx.transportMode === 'real' && this.trialRequired && !this.trialAuthorized(user, trialKey))) {
      throw new NotFoundException('Llamada no encontrada');
    }
    if (ctx.endedAt) return ctx;
    if (ctx.transportMode === 'sim') {
      this.markStatus(ctx, 'completed');
      return ctx;
    }
    if (!ctx.callSid || !(await this.hangupCall(ctx.callSid, ctx, 'Colgada manualmente desde panel'))) {
      throw new ServiceUnavailableException('No se pudo confirmar el cierre de la llamada.');
    }
    return ctx;
  }

  getStatus(user: AuthUserContext, trialKey?: string) {
    const base = this.publicBaseUrl;
    const wsBase = base.replace(/^https?:\/\//, 'wss://');
    const isAdmin = user.tenantRole === 'TENANT_ADMIN';
    const transportMode = this.getTransportMode(user.tenantId);
    const real = transportMode === 'real';
    const missingFields = real ? this.missingFields : [];
    const configured = !missingFields.length;
    const restricted = real && this.trialRequired && !this.trialAuthorized(user, trialKey);
    const blockedReason = !configured ? 'Configuración de voz incompleta. Revisa los ajustes del servicio API.'
      : restricted ? 'Solo se permite el ensayo de voz autorizado. Para practicar, usa el simulador.'
      : real && this.trialRequired && this.trialClaimed ? 'Ensayo ya utilizado. Consulta el intento registrado.' : null;
    return {
      configured,
      requiresTrialKey: restricted && isAdmin && configured,
      canCall: !blockedReason,
      blockedReason,
      ...(isAdmin && { missingFields }),
      transportMode,
      openaiConfigured: this.openaiConfigured,
      phoneNumber: isAdmin && !this.trialRequired && e164.test(this.phoneNumber) ? '••••' + this.phoneNumber.slice(-4) : null,
      publicBaseUrl: this.publicBaseUrl || null,
      incomingWebhookUrl: base ? `${base}/api/v1/voice/incoming` : null,
      mediaStreamUrl: base ? `${wsBase}/api/v1/voice/media-stream` : null,
      realtimeModel: this.liveModel,
      recentCalls: restricted ? [] : this.recentCalls.filter(call => {
        const mode = call.transportMode ?? (call.callSid?.startsWith('SIM_') ? 'sim' : 'real');
        return mode === transportMode && this.canAccessCall(user, call, 'read');
      }).slice(0, 20),
    };
  }

  private normalizePhone(raw: string): string {
    const cleaned = raw.replace(/[\s\-()]/g, '');
    if (cleaned.startsWith('+')) return cleaned;
    if (cleaned.startsWith('56') && cleaned.length >= 11) return `+${cleaned}`;
    if (cleaned.startsWith('9') && cleaned.length === 9) return `+56${cleaned}`;
    return `+${cleaned}`;
  }

  async createOutboundCall(user: AuthUserContext, body: unknown, opts?: { forceSim?: boolean; trialKey?: string }) {
    const transportMode = this.modes.forRequest(user.tenantId, body, opts?.forceSim);
    const parsed = createCallSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message || 'Datos de llamada inválidos',
      );
    }

    const to = this.normalizePhone(parsed.data.to);
    if (!e164.test(to)) {
      throw new BadRequestException('Ingresa un número de teléfono válido con código de país.');
    }
    let projectName: string | undefined;

    if (!parsed.data.projectId && user.tenantRole !== 'TENANT_ADMIN') {
      throw new BadRequestException('Selecciona una obra para llamar.');
    }
    if (parsed.data.projectId) {
      authorizeProjectAccess(user, parsed.data.projectId, 'write');
      const project = await this.prisma.project.findFirst({
        where: { id: parsed.data.projectId, tenantId: user.tenantId, status: 'ACTIVE' },
        select: { name: true },
      });
      if (!project) throw new NotFoundException('Obra no disponible.');
      projectName = project.name;
    }

    const trial = transportMode === 'real' && this.trialRequired;
    const trialKey = opts?.trialKey ?? '';
    if (trial && this.isConfigured &&
        (!this.trialAuthorized(user, trialKey) || to !== process.env.VOICE_ALLOWED_DESTINATION?.trim())) {
      throw new ForbiddenException('La llamada real requiere autorización de ensayo y el destino habilitado.');
    }
    const { requestId } = parsed.data;
    if (requestId) {
      const previous = this.recentCalls.find(call => call.requestId === requestId &&
        call.tenantId === user.tenantId && call.requestedBy === user.userId);
      if (previous) {
        if (previous.to !== to || previous.projectId !== parsed.data.projectId ||
            previous.transportMode !== transportMode || !previous.callSid || previous.status === 'failed') {
          throw new ConflictException('Ya hay un intento registrado. Consulta su estado antes de volver a marcar.');
        }
        return previous;
      }
    }
    const contextId = `call_${randomUUID()}`;
    if (trial && this.isConfigured) await this.claimTrial(user, trialKey, contextId);
    const ctx: VoiceCallContext = {
      id: contextId,
      requestId,
      requestedBy: user.userId,
      transportMode,
      tenantId: user.tenantId,
      tenantName: user.tenantName,
      projectId: parsed.data.projectId,
      projectName,
      objective: parsed.data.objective?.trim() || (trial ? trialObjective : undefined),
      trial,
      voice: parsed.data.voice || process.env.OPENAI_REALTIME_VOICE || 'coral',
      direction: 'outbound',
      to,
      from: transportMode === 'sim' ? 'Simulador de voz' : this.phoneNumber || 'Destraba Voice',
      status: 'initiating',
      createdAt: new Date().toISOString(),
      transcript: [],
      logs: [],
    };

    this.callContexts.set(contextId, ctx);
    this.recentCalls.unshift(ctx);
    if (this.recentCalls.length > 50) this.recentCalls.pop();
    if (transportMode === 'real' && !this.isConfigured) {
      ctx.endedReason = 'Configuración de voz incompleta. No se marcó.';
      this.markStatus(ctx, 'rejected');
      this.appendLog(ctx, 'system', 'call.rejected', ctx.endedReason);
      throw new ServiceUnavailableException(ctx.endedReason);
    }
    this.appendLog(
      ctx,
      'system',
      'call.initiating',
      `mode=${transportMode}`,
    );

    // Channel-agnostic LLM Role Simulator transport (identical VoiceCallContext output)
    if (transportMode === 'sim') {
      ctx.callSid = `SIM_${randomUUID()}`;
      this.markStatus(ctx, 'in-progress');
      this.appendLog(ctx, 'system', 'sim.dialogue_start');

      const simResult = this.roleSimulator
        ? await this.roleSimulator.simulateVoiceDialogue({
            tenantId: user.tenantId,
            tenantName: user.tenantName,
            projectId: parsed.data.projectId,
            projectName,
            toPhone: to,
            objective: ctx.objective,
          }).catch(() => {
            this.markStatus(ctx, 'failed');
            throw new ServiceUnavailableException('No se pudo completar la simulación de voz.');
          })
        : {
            turns: [
              { role: 'assistant' as const, text: `Hola, te habla Destraba por ${projectName || 'tu obra'}.` },
              { role: 'user' as const, text: 'Recibido, reviso ahora en terreno y te confirmo. ¡Chao!' },
            ],
            summary: 'Contacto confirmó recepción y revisión en terreno.',
            endedReason: 'Despedida del contacto',
            usedLlm: false,
          };

      if (ctx.endedAt) return ctx;
      for (const turn of simResult.turns) {
        this.appendTranscript(ctx, turn.role, turn.text);
      }

      this.setCallMetadata(ctx, {
        summary: simResult.summary,
        endedReason: simResult.endedReason,
      });
      this.appendLog(
        ctx,
        'openai',
        'tool.end_call',
        `simulated=${simResult.usedLlm ? 'llm' : 'fallback'} turns=${simResult.turns.length} reason=${simResult.endedReason}`,
      );
      this.markStatus(ctx, 'completed');
      return ctx;
    }

    const webhookUrl = `${this.publicBaseUrl}/api/v1/voice/incoming?contextId=${encodeURIComponent(contextId)}`;

    try {
      const call = await this.getTwilioClient().calls.create({
        to,
        from: this.phoneNumber,
        url: webhookUrl,
        method: 'POST',
        statusCallback: `${this.publicBaseUrl}/api/v1/voice/callback?contextId=${encodeURIComponent(contextId)}`,
        statusCallbackMethod: 'POST',
        statusCallbackEvent: ['completed'],
        ...(trial && { timeLimit: trialDurationSeconds }),
      });

      ctx.callSid = call.sid;
      if (ctx.status === 'initiating') ctx.status = call.status || 'queued';
      this.appendLog(ctx, 'twilio', 'call.created', `sid=${call.sid} status=${ctx.status}`);
      return ctx;
    } catch (err) {
      const msg = providerError(err);
      ctx.endedReason = msg;
      this.markStatus(ctx, 'failed');
      this.appendLog(ctx, 'twilio', 'call.error', msg);
      throw new BadRequestException(`No se pudo iniciar la llamada: ${msg}`);
    }
  }

  acceptStatus(body: Record<string, string>, contextId?: string) {
    const call = this.getContext(contextId);
    const status = body?.CallStatus;
    if (!call || call.transportMode !== 'real' || !this.accountSid || body?.AccountSid !== this.accountSid ||
        !body.CallSid || (call.callSid && call.callSid !== body.CallSid) ||
        !['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(status)) {
      throw new BadRequestException('Resultado de llamada no válido.');
    }
    if (call.endedAt) return;
    call.callSid = body.CallSid;
    this.appendLog(call, 'twilio', 'call.' + status);
    this.markStatus(call, status);
  }

  private validateSignature(signature: string | string[] | undefined, urls: string[], params: Record<string, string>) {
    const token = process.env.TWILIO_AUTH_TOKEN?.trim();
    if (!token || typeof signature !== 'string' || !signature || !this.publicBaseUrl.startsWith('https://')) {
      return false;
    }
    try {
      return urls.some(url => twilio.validateRequest(token, signature, url, params));
    } catch {
      return false;
    }
  }

  verifyTwilioWebhook(req: Request): boolean {
    const params = req.method === 'POST' ? req.body ?? {} : {};
    return this.validateSignature(req.headers['x-twilio-signature'], [this.publicBaseUrl + req.originalUrl], params);
  }

  verifyMediaUpgrade(req: IncomingMessage): boolean {
    const path = '/api/v1/voice/media-stream';
    if (req.url !== path) return false;
    // Twilio documents the trailing-slash variant for Voice WebSocket handshakes.
    const https = this.publicBaseUrl + path;
    const wss = https.replace(/^https:/, 'wss:');
    return this.validateSignature(req.headers['x-twilio-signature'], [https, https + '/', wss, wss + '/'], {});
  }

  async acceptWebhook(req: Request, contextId?: string) {
    const params = req.method === 'POST' ? req.body : req.query;
    const callSid = params?.CallSid;
    if (!this.accountSid || params?.AccountSid !== this.accountSid || typeof callSid !== 'string' || !callSid) {
      throw new BadRequestException('Faltan datos de la llamada de Twilio.');
    }
    if (contextId) {
      const call = this.getContext(contextId);
      if (!call || call.transportMode !== 'real' || call.endedAt || (call.callSid && call.callSid !== callSid)) {
        throw new NotFoundException('Llamada no disponible.');
      }
      this.setCallMetadata(call, { callSid });
    } else {
      const slug = process.env.VOICE_DEFAULT_TENANT_SLUG?.trim();
      const tenant = slug && await this.prisma.tenant.findFirst({
        where: { slug, status: 'ACTIVE' }, select: { id: true, name: true },
      });
      if (!tenant || !this.phoneNumber || params.To !== this.phoneNumber || this.getTransportMode(tenant.id) !== 'real') {
        throw new ServiceUnavailableException('Sin cuenta de voz entrante disponible.');
      }
      contextId = this.createInboundContext(tenant, callSid, params.From).id;
    }
    return this.buildIncomingTwiml(contextId);
  }

  private buildIncomingTwiml(contextId: string): string {
    const streamUrl = this.publicBaseUrl.replace(/^https:/, 'wss:') + '/api/v1/voice/media-stream';
    const paramTag = contextId
      ? `\n      <Parameter name="contextId" value="${this.escapeXml(contextId)}" />`
      : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${this.escapeXml(streamUrl)}">${paramTag}
    </Stream>
  </Connect>
</Response>`;
  }

  private escapeXml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}
