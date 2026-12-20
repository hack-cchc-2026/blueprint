import { Injectable, Logger } from '@nestjs/common';
import { NotificationDispatcherService } from '../omnichannel/notification-dispatcher.service';
import { PrismaService } from '../prisma/prisma.service';

const maxAttempts = 5;
const leaseMs = 5 * 60_000;

@Injectable()
export class DecisionOutbox {
  private readonly log = new Logger(DecisionOutbox.name);
  private timer?: NodeJS.Timeout;
  private draining = false;

  constructor(
    private readonly db: PrismaService,
    private readonly dispatcher: NotificationDispatcherService,
  ) {}

  modes(tenantId: string) {
    return this.dispatcher.modes(tenantId);
  }

  onApplicationBootstrap() {
    this.wake();
    this.timer = setInterval(() => this.wake(), 15_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  wake() {
    if (this.draining) return;
    this.draining = true;
    void this.drain()
      .catch(() => this.log.error('No se pudo procesar la cola de avisos de decisiones.'))
      .finally(() => { this.draining = false; });
  }

  private async drain() {
    const expired = { status: 'PROCESSING', availableAt: { lte: new Date() } };
    // A crash after contacting a real provider is ambiguous. Keep it for review
    // instead of automatically making another call or sending another message.
    await this.db.decisionNotification.updateMany({
      where: { ...expired, OR: [{ callMode: 'real' }, { whatsappMode: 'real' }, { attempts: { gte: maxAttempts } }] },
      data: { status: 'REVIEW' },
    });
    await this.db.decisionNotification.updateMany({
      where: { ...expired, callMode: 'sim', whatsappMode: 'sim', attempts: { lt: maxAttempts } },
      data: { status: 'PENDING' },
    });
    const pending = await this.db.decisionNotification.findMany({
      where: { status: 'PENDING', availableAt: { lte: new Date() } },
      select: { decisionId: true }, orderBy: { availableAt: 'asc' }, take: 25,
    });
    for (const item of pending) await this.deliver(item.decisionId);
  }

  async deliver(decisionId: string) {
    const claim = await this.db.decisionNotification.updateMany({
      where: { decisionId, status: 'PENDING', availableAt: { lte: new Date() } },
      data: { status: 'PROCESSING', attempts: { increment: 1 }, availableAt: new Date(Date.now() + leaseMs) },
    });
    if (claim.count !== 1) return;

    const { decision, tenantId, projectId, attempts, callMode, whatsappMode } =
      await this.db.decisionNotification.findUniqueOrThrow({
        where: { decisionId },
        include: { decision: { include: {
          project: { select: { name: true, status: true } }, tenant: { select: { status: true } },
        } } },
      });
    const finish = (status: string, availableAt = new Date()) => this.db.decisionNotification.updateMany({
      where: { decisionId, attempts, status: 'PROCESSING' }, data: { status, availableAt },
    });
    if (decision.status !== 'APPROVED' || decision.tenant.status !== 'ACTIVE' || decision.project.status !== 'ACTIVE') {
      await finish('SKIPPED');
      return;
    }

    const { title, costClp, recoverDays, folio, project: { name } } = decision;
    let status: string;
    try {
      const deliveries = await this.dispatcher.dispatch({
        tenantId, projectId, projectName: name, eventType: 'DECISION_APPROVED',
        decision: { id: decisionId, actorId: decision.decidedByUserId, callMode: callMode === 'real' ? 'real' : 'sim',
          whatsappMode: whatsappMode === 'real' ? 'real' : 'sim' },
        whatsappMessage: `✅ *Decisión Aprobada · ${folio}*\nObra: ${name}\nMedida: ${title}\nCosto autorizado: $${BigInt(costClp).toLocaleString('es-CL')} CLP · Recupera ${recoverDays} día(s).`,
        voiceObjective: `Informar que jefatura aprobó la decisión ${folio} en ${name}: ${title}, recuperando ${recoverDays} días.`,
      });
      status = !deliveries.length ? 'SKIPPED'
        : deliveries.every(d => d.status === 'ok') ? 'PROCESSED' : 'REVIEW';
    } catch {
      status = callMode === 'sim' && whatsappMode === 'sim' && attempts < maxAttempts ? 'PENDING' : 'REVIEW';
    }
    await finish(status, status === 'PENDING' ? new Date(Date.now() + 15_000 * 2 ** (attempts - 1)) : undefined);
  }
}
