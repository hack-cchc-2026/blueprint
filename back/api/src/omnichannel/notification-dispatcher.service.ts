import { createHash } from 'node:crypto';
import type { TransportMode } from './transport-mode';
import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { GovernanceService } from '../governance/governance.service';
import { RealtimeEventsService } from '../governance/realtime-events.service';
import { VoiceService } from '../voice/voice.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import type { AuthUserContext } from '../common/tenant-context';

export type NotificationEventType =
  | 'HSE_CRITICAL'
  | 'STOCK_SHORTAGE'
  | 'SCHEDULE_BLOCKER'
  | 'DECISION_APPROVED';

export interface DispatchNotificationInput {
  ctx?: AuthUserContext;
  tenantId: string;
  tenantName?: string;
  projectId?: string | null;
  projectName?: string;
  eventType: NotificationEventType;
  whatsappMessage: string;
  voiceObjective: string;
  excludePhone?: string;
  coordinated?: boolean;
  // A committed decision keeps the transport selected by the operator, including after restart.
  decision?: { id: string; actorId: string; callMode: TransportMode; whatsappMode: TransportMode };
}

function decisionRequestId(decisionId: string, userId: string, channel: string) {
  const digest = createHash('sha256').update(JSON.stringify([decisionId, userId, channel])).digest('hex');
  return [digest.slice(0, 8), digest.slice(8, 12), '4' + digest.slice(13, 16),
    '8' + digest.slice(17, 20), digest.slice(20, 32)].join('-');
}

export interface DispatchedDelivery {
  userId: string;
  userName: string;
  phone: string;
  channel: 'WHATSAPP' | 'CALL';
  status: 'ok' | 'error' | 'pending';
  deliveryState?: 'SIMULATED' | 'PENDING' | 'SENT' | 'DELIVERED' | 'UNKNOWN' | 'FAILED';
  detail: string;
  summary?: string;
  replyText?: string;
  transcript?: Array<{ role: 'user' | 'assistant'; text: string; timestamp: string }>;
  timestamp: string;
}

@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly governance?: GovernanceService,
    @Optional() private readonly realtimeEvents?: RealtimeEventsService,
    @Optional() @Inject(forwardRef(() => VoiceService)) private readonly voiceService?: VoiceService,
    @Optional()
    @Inject(forwardRef(() => WhatsappService))
    private readonly whatsappService?: WhatsappService,
  ) {}

  private normalizeDigits(raw?: string | null): string {
    const digits = (raw || '').replace(/\D/g, '');
    return /^9\d{8}$/.test(digits) ? '56' + digits : digits;
  }

  private async resolveSystemContext(
    tenantId: string,
    explicitCtx?: AuthUserContext,
    approver?: { id: string; projectId: string },
  ): Promise<AuthUserContext | null> {
    if (explicitCtx) return explicitCtx.tenantId === tenantId ? explicitCtx : null;
    const admin = await this.prisma.user.findFirst({
      where: {
        tenantId, isActive: true, tenant: { status: 'ACTIVE' },
        ...(approver ? {
          id: approver.id, projectRoles: { some: {
            projectId: approver.projectId, role: 'SITE_ADMIN', project: { status: 'ACTIVE' },
          } },
        } : { membership: { role: { in: ['TENANT_ADMIN', 'OPERATIONS_MANAGER'] } } }),
      },
      orderBy: { createdAt: 'asc' },
      include: { tenant: true, membership: true, projectRoles: true },
    });
    if (!admin?.membership) return null;
    return {
      userId: admin.id,
      tenantId: admin.tenantId,
      tenantSlug: admin.tenant.slug,
      tenantName: admin.tenant.name,
      email: admin.email,
      fullName: admin.fullName,
      tenantRole: admin.membership.role,
      rolesVersion: admin.membership.rolesVersion,
      projectRoles: admin.projectRoles.map((r) => ({
        projectId: r.projectId,
        role: r.role,
      })),
    };
  }

  async noDeliveryReason({ tenantId, eventType }: Pick<DispatchNotificationInput, 'tenantId' | 'eventType'>) {
    const rules = await this.prisma.notificationRule.findMany({
      where: { tenantId, eventType }, select: { enabled: true },
    });
    if (!rules.length) return 'No hay reglas de notificación configuradas.';
    if (rules.every(rule => !rule.enabled)) return 'Las notificaciones de este tipo están desactivadas.';
    return 'No hay destinatarios habilitados para esta obra o un remitente disponible.';
  }

  modes(tenantId: string) {
    return {
      callMode: this.voiceService?.getTransportMode(tenantId) ?? 'sim',
      whatsappMode: this.whatsappService?.getTransportMode(tenantId) ?? 'sim',
    };
  }

  async preview(ctx: AuthUserContext, projectId: string, eventType: NotificationEventType) {
    const { callMode, whatsappMode } = this.modes(ctx.tenantId);
    const { selectedRules } = await this.recipients({ tenantId: ctx.tenantId, projectId, eventType });
    return selectedRules.map(({ rule, channel }) => ({
      name: rule.user.fullName, channel, mode: channel === 'CALL' ? callMode : whatsappMode,
    }));
  }

  private async recipients(input: Pick<DispatchNotificationInput, 'tenantId' | 'projectId' | 'eventType' | 'excludePhone'>) {
    const rules = await this.prisma.notificationRule.findMany({
      where: {
        tenantId: input.tenantId,
        eventType: input.eventType,
        enabled: true,
        user: { tenantId: input.tenantId },
      },
      include: {
        user: {
          include: {
            membership: true, projectRoles: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const excludeDigits = this.normalizeDigits(input.excludePhone);
    const suppressed: Array<{ userId: string; channel: string; reason: string }> = [];
    const selectedRules: Array<{
      rule: (typeof rules)[number];
      phone: string;
      channel: 'WHATSAPP' | 'CALL';
    }> = [];

    for (const rule of rules) {
      if (!rule.user.isActive || !rule.user.membership) {
        suppressed.push({ userId: rule.user.id, channel: rule.channel, reason: 'inactive' });
        continue;
      }
      const phone = rule.user.phone?.trim();
      if (!phone || (excludeDigits && this.normalizeDigits(phone) === excludeDigits)) {
        suppressed.push({ userId: rule.user.id, channel: rule.channel, reason: phone ? 'excluded' : 'missing_phone' });
        continue;
      }

      // Respect project scoping for MEMBER users
      if (
        (rule.user.membership?.role ?? 'MEMBER') === 'MEMBER' &&
        (!input.projectId || !rule.user.projectRoles.some((pr) => pr.projectId === input.projectId))
      ) {
        suppressed.push({ userId: rule.user.id, channel: rule.channel, reason: 'unassigned' });
        continue;
      }

      const channel = rule.channel === 'CALL' ? 'CALL' : 'WHATSAPP';
      selectedRules.push({ rule, phone, channel });
    }

    return { selectedRules, suppressed };
  }

  async dispatch(input: DispatchNotificationInput): Promise<DispatchedDelivery[]> {
    if (process.env.SUPPLY_PILOT === 'true') return [];
    const { callMode, whatsappMode } = input.decision ?? this.modes(input.tenantId);
    const recipients = await this.recipients(input);
    const { suppressed } = recipients;
    const selectedRules = recipients.selectedRules.filter(({rule}) => !input.coordinated ||
      !rule.user.projectRoles.some(p=>p.projectId===input.projectId &&
        ['FIELD_WORKER','WAREHOUSE_KEEPER'].includes(p.role)));
    if (!selectedRules.length && !suppressed.length) return [];

    const approver = input.decision && input.projectId
      ? { id: input.decision.actorId, projectId: input.projectId } : undefined;
    const authCtx = await this.resolveSystemContext(input.tenantId, input.ctx, approver);
    if (!authCtx) return [];

    const deliver = async ({ rule, phone, channel }: (typeof selectedRules)[number]): Promise<DispatchedDelivery> => {
      const requestId = input.decision && decisionRequestId(input.decision.id, rule.user.id, channel);
      if (channel === 'CALL' && this.voiceService) {
        try {
          const call = await this.voiceService.createOutboundCall(authCtx, {
            to: phone,
            projectId: input.projectId || undefined,
            transportMode: callMode,
            requestId,
            objective: `Llamar a ${rule.user.fullName}. ${input.voiceObjective}`,
          }, { forceSim: callMode === 'sim' });
          return {
            userId: rule.user.id,
            userName: rule.user.fullName,
            phone,
            channel: 'CALL',
            status: 'ok',
            deliveryState: callMode === 'sim' ? 'SIMULATED' : undefined,
            detail: call.summary
              ? `Llamada completada · ${call.summary}`
              : `Llamada iniciada (${call.callSid || call.id})`,
            summary: call.summary,
            transcript: call.transcript?.length ? call.transcript : undefined,
            timestamp: new Date().toISOString(),
          };
        } catch (err) {
          return {
            userId: rule.user.id,
            userName: rule.user.fullName,
            phone,
            channel: 'CALL',
            status: 'error',
            detail: err instanceof Error ? err.message : 'Error al llamar',
            timestamp: new Date().toISOString(),
          };
        }
      }
      if (channel === 'WHATSAPP' && this.whatsappService) {
        try {
          const res = await this.whatsappService.sendMessage(
            authCtx,
            {
              to: phone,
              message: input.whatsappMessage,
              transportMode: whatsappMode,
              projectId: input.projectId || undefined,
            },
            { skipOperationalSignals: true, forceSim: whatsappMode === 'sim', simulationId: requestId },
          );
          const reply = (res as { simulatedReply?: { senderName: string; text: string } })
            .simulatedReply;
          const receipt = reply || whatsappMode === 'sim' ? null :
            await this.whatsappService.waitForSend(authCtx, res.jobId).catch(() => ({ status: 'UNKNOWN' as const }));
          const deliveryState = !receipt ? 'SIMULATED' : receipt.status === 'SENT' && receipt.delivered
            ? 'DELIVERED' : receipt.status;
          const detail = {
            SIMULATED: 'Simulación sin envío externo.',
            UNKNOWN: 'Sin confirmación de WhatsApp. Verifica antes de reintentar.',
            PENDING: 'WhatsApp aún no ha confirmado el envío.',
            FAILED: 'Falló el envío por WhatsApp.',
            SENT: 'WhatsApp confirmó el envío. Entrega por verificar.',
            DELIVERED: 'WhatsApp confirmó la entrega al dispositivo.',
          }[deliveryState];
          return {
            userId: rule.user.id, userName: rule.user.fullName, phone, channel: 'WHATSAPP',
            status: deliveryState === 'FAILED' ? 'error'
              : deliveryState === 'UNKNOWN' || deliveryState === 'PENDING' ? 'pending' : 'ok',
            deliveryState, detail,
            replyText: reply?.text,
            timestamp: new Date().toISOString(),
          };
        } catch (err) {
          return {
            userId: rule.user.id,
            userName: rule.user.fullName,
            phone,
            channel: 'WHATSAPP',
            status: 'error',
            detail: err instanceof Error ? err.message : 'Error al enviar WhatsApp',
            timestamp: new Date().toISOString(),
          };
        }
      }
      return {
        userId: rule.user.id, userName: rule.user.fullName, phone, channel,
        status: 'error', detail: 'Canal no disponible.', timestamp: new Date().toISOString(),
      };
    };

    // Limit concurrent provider requests, never the number of eligible safety recipients.
    const deliveries: DispatchedDelivery[] = [];
    await Promise.all((['CALL', 'WHATSAPP'] as const).map(async channel => {
      const recipients = selectedRules.filter(item => item.channel === channel);
      for (let i = 0; i < recipients.length; i += 4) {
        deliveries.push(...await Promise.all(recipients.slice(i, i + 4).map(deliver)));
      }
    }));

    if (deliveries.length || suppressed.length) {
      const audit = this.governance
        ? await this.governance
            .appendAuditEntry(this.prisma, {
              tenantId: input.tenantId,
              projectId: input.projectId ?? null,
              actorUserId: authCtx.userId,
              actorEmail: authCtx.email,
              folioPrefix: 'NTF',
              action: `NOTIFICATIONS_DISPATCHED_${input.eventType}`,
              payload: {
                eventType: input.eventType,
                count: deliveries.length,
                suppressed,
                recipients: deliveries.map((d) => ({
                  user: d.userName,
                  channel: d.channel,
                  status: d.status, deliveryState: d.deliveryState ?? null,
                })),
              },
            })
            .catch((e) => {
              this.logger.warn(`Audit error on dispatch: ${String(e)}`);
              return null;
            })
        : null;

      const byPerson = new Map<string, string[]>();
      for (const d of deliveries.filter((x) => x.status === 'ok')) {
        const ch = d.channel === 'CALL' ? 'Llamada' : 'WhatsApp';
        const list = byPerson.get(d.userName) || [];
        if (!list.includes(ch)) list.push(ch);
        byPerson.set(d.userName, list);
      }
      const summaryLine = Array.from(byPerson.entries())
        .map(([name, chs]) => `${name} (${chs.join(' + ')})`)
        .join(' · ');

      if (summaryLine) {
        this.realtimeEvents?.emit({
          tenantId: input.tenantId,
          projectId: input.projectId ?? null,
          projectName: input.projectName,
          type: 'notifications_dispatched',
          folio: audit?.folio || 'NTF',
          title: `Aviso enviado automáticamente: ${summaryLine}`,
          detail: input.eventType,
        });
      }
    }

    return deliveries;
  }
}
