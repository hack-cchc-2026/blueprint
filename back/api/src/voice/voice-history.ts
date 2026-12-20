import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@destraba/database';
import { legacyVoicePath, readLegacyHistory } from '../common/legacy-history';
import type { AuthUserContext } from '../common/tenant-context';
import type { PrismaService } from '../prisma/prisma.service';
import type { VoiceCallContext } from './voice.service';

const asJson = (call: VoiceCallContext): Prisma.InputJsonValue => JSON.parse(JSON.stringify(call));

function record(call: VoiceCallContext): Prisma.VoiceCallCreateManyInput {
  if (!call.tenantId) throw new BadRequestException('Falta la empresa de la llamada.');
  const { id, tenantId, projectId, requestId, requestedBy, createdAt } = call;
  const transportMode = call.transportMode ?? (call.callSid?.startsWith('SIM_') ? 'sim' : 'real');
  return { id, tenantId, projectId, requestId, requestedBy, transportMode,
    createdAt: new Date(createdAt), payload: asJson({ ...call, transportMode }) };
}

export class VoiceHistory {
  constructor(private readonly db: PrismaService) {}

  async importLegacy() {
    for (const raw of await readLegacyHistory(legacyVoicePath())) {
      const call = raw as VoiceCallContext;
      if (!call || typeof call.id !== 'string' || !call.id || typeof call.tenantId !== 'string' ||
          typeof call.createdAt !== 'string' || !Number.isFinite(Date.parse(call.createdAt)) ||
          !Array.isArray(call.logs) || !call.logs.every(log => log && typeof log.timestamp === 'string') ||
          !Array.isArray(call.transcript) || !call.transcript.every(turn => turn && typeof turn.text === 'string') ||
          typeof call.status !== 'string' ||
          ![call.requestId, call.requestedBy, call.projectId, call.callSid].every(v => v == null || typeof v === 'string') ||
          (call.transportMode != null && !['real', 'sim'].includes(call.transportMode))) {
        console.warn('[Voice] Se omitió una llamada histórica inválida.');
        continue;
      }
      const owner = await this.db.tenant.findFirst({
        where: { id: call.tenantId, ...(call.projectId != null && { projects: { some: { id: call.projectId } } }) },
        select: { id: true },
      });
      if (owner) await this.db.voiceCall.createMany({ data: [record(call)], skipDuplicates: true });
    }
  }

  async create(call: VoiceCallContext, tx: Prisma.TransactionClient = this.db) {
    try {
      await tx.voiceCall.create({ data: record(call) });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('Ya hay un intento registrado. Consulta su estado antes de volver a marcar.');
      }
      throw error;
    }
  }

  async find(where: Prisma.VoiceCallWhereInput) {
    const row = await this.db.voiceCall.findFirst({ where, select: { payload: true } });
    return row?.payload as unknown as VoiceCallContext | undefined;
  }

  async list(user: AuthUserContext, transportMode: 'sim' | 'real') {
    const rows = await this.db.voiceCall.findMany({
      where: {
        tenantId: user.tenantId, transportMode,
        OR: [
          { project: { status: 'ACTIVE', ...(user.tenantRole === 'MEMBER' &&
            { userRoles: { some: { userId: user.userId } } }) } },
          ...(user.tenantRole === 'TENANT_ADMIN' ? [{ projectId: null }] : []),
        ],
      },
      select: { payload: true }, orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
    });
    return rows.map(row => row.payload as unknown as VoiceCallContext);
  }

  // The media stream, provider callback and operator may each run on a different API replica.
  // Lock only while merging the updates, never during an external call.
  async save(call: VoiceCallContext, claimStream = false) {
    const next = structuredClone(call);
    return this.db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<Array<{ payload: VoiceCallContext }>>`
        SELECT payload FROM "VoiceCall" WHERE id = ${next.id} AND "tenantId" = ${next.tenantId} FOR UPDATE`;
      if (!row) throw new NotFoundException('Llamada no encontrada.');
      const current = row.payload;
      if ((claimStream && (current.streamSid || current.endedAt)) ||
          (current.callSid && next.callSid && current.callSid !== next.callSid)) {
        throw new ConflictException('Llamada no disponible.');
      }
      if (current.endedAt && current.transportMode === 'sim') return current;
      const merged = { ...current, ...next };
      if (current.endedAt || (current.status === 'in-progress' && !next.endedAt)) {
        merged.status = current.status;
        merged.endedAt = current.endedAt;
      }
      // Live appends fragments in place, sometimes after a callback has already
      // read the same number of turns. Never replace a turn with its earlier prefix.
      current.transcript.forEach((turn, index) => {
        const update = merged.transcript[index];
        if (!update || (turn.role === update.role && turn.text.startsWith(update.text))) {
          merged.transcript[index] = turn;
        }
      });
      const logs = new Map([...current.logs, ...next.logs].map(log =>
        [JSON.stringify([log.timestamp, log.source, log.event, log.detail]), log]));
      merged.logs = [...logs.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(-250);
      await tx.voiceCall.update({ where: { id: next.id, tenantId: next.tenantId }, data: { payload: asJson(merged) } });
      return merged;
    });
  }
}
