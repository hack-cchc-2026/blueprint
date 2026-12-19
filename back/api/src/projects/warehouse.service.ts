import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type InternalDispatch } from '@destraba/database';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { requireWarehouse } from '../common/guards/project.guard';
import type { AuthUserContext } from '../common/tenant-context';
import { validationError } from '../common/validation';
import { GovernanceService } from '../governance/governance.service';
import { PrismaService } from '../prisma/prisma.service';

export const warehouseQuantity = z.number().finite().min(0.001).max(1_000_000_000)
  .multipleOf(0.001, 'usa hasta tres decimales');

const movement = z.object({
  idempotencyKey: z.string().uuid(), quantity: warehouseQuantity, unit: z.string().trim().min(1).max(24),
}).strict();
const createInput = movement.extend({ resourceId: z.string().trim().min(1), front: z.string().trim().min(2).max(120) });
const issueInput = movement.extend({ version: z.number().int().positive() });

// Every receipt and issue acquires the same row lock before checking replay keys and balances.
export async function lockProject(tx: Prisma.TransactionClient, ctx: AuthUserContext, projectId: string) {
  const [project] = await tx.$queryRaw<Array<{
    id: string; code: string; status: string; updatedAt: Date; workingHoursJson: Prisma.JsonObject;
  }>>`
    SELECT "id", "code", "status", "updatedAt", "workingHoursJson" FROM "Project"
    WHERE "id" = ${projectId} AND "tenantId" = ${ctx.tenantId} AND status = 'ACTIVE'
    FOR NO KEY UPDATE`;
  if (!project) throw new NotFoundException('Obra no encontrada en tu constructora.');
  return project;
}

export function validateMaterialUnit(unit: string, quantity: number, expected = unit) {
  if (unit !== expected) throw new BadRequestException('La unidad no coincide con el catálogo del material.');
  if (/^(un|ud|uds|unidad|unidades|pieza|piezas)$/i.test(unit) && !Number.isInteger(quantity)) {
    throw new BadRequestException('Ingresa una cantidad entera para este material.');
  }
}

type Balance = { onHandQty: number; reservedQty: number; availableQty: number };
export function issueBalance(stock: Balance, unit: string, remaining: number, quantity: number) {
  validateMaterialUnit(unit, quantity);
  if (quantity > remaining) throw new ConflictException('La entrega supera el saldo de la solicitud.');
  // Legacy stock columns are floats. Do arithmetic at the supported 0.001 precision.
  const onHandQty = new Prisma.Decimal(stock.onHandQty).minus(quantity).toDecimalPlaces(3);
  const availableQty = new Prisma.Decimal(stock.availableQty).minus(quantity).toDecimalPlaces(3);
  if (!onHandQty.isFinite() || !availableQty.isFinite() || !Number.isFinite(stock.reservedQty)
    || stock.reservedQty < 0 || availableQty.lt(0) || onHandQty.lt(stock.reservedQty)) {
    throw new ConflictException('Stock disponible insuficiente. Revisa las reservas de bodega.');
  }
  return { onHandQty: onHandQty.toNumber(), availableQty: availableQty.toNumber() };
}

function summary(row: InternalDispatch) {
  const remainingQty = row.quantity.minus(row.fulfilledQty).toNumber();
  return {
    id: row.id, resourceId: row.resourceId, front: row.front, unit: row.unit, version: row.version,
    quantity: row.quantity.toNumber(), fulfilledQty: row.fulfilledQty.toNumber(), remainingQty,
    status: !remainingQty ? 'FULFILLED' : row.fulfilledQty.isZero() ? 'PENDING' : 'PARTIAL',
    folio: row.lastFolio, updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class WarehouseService {
  constructor(private readonly prisma: PrismaService, private readonly governance: GovernanceService) {}

  async list(ctx: AuthUserContext, projectId: string, includeCompleted: boolean) {
    requireWarehouse(ctx, projectId, 'read');
    const project = await this.prisma.project.findFirst({
      where: { tenantId: ctx.tenantId, id: projectId, status: 'ACTIVE' }, select: { id: true },
    });
    if (!project) throw new NotFoundException('Obra no disponible.');
    const rows = await this.prisma.internalDispatch.findMany({
      where: {
        tenantId: ctx.tenantId, projectId,
        ...(!includeCompleted && { fulfilledQty: { lt: this.prisma.internalDispatch.fields.quantity } }),
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(summary);
  }

  async request(ctx: AuthUserContext, projectId: string, input: unknown) {
    requireWarehouse(ctx, projectId, 'request');
    const result = createInput.safeParse(input);
    if (!result.success) throw validationError(result.error);
    const { resourceId, quantity, front, unit } = result.data;
    return this.record(ctx, projectId, 'INTERNAL_DISPATCH_REQUESTED', result.data, async (tx, scope) => {
      const item = await tx.resourceItem.findFirst({ where: { ...scope, id: resourceId, resourceType: 'MATERIAL' } });
      if (!item) throw new NotFoundException('Material no encontrado en esta obra.');
      validateMaterialUnit(unit, quantity, item.unit);
      const id = randomUUID();
      return {
        detail: { requestId: id, sku: item.sku },
        save: (lastFolio: string) => tx.internalDispatch.create({
          data: { ...scope, id, resourceId, front, unit, quantity, lastFolio },
        }),
      };
    });
  }

  async fulfill(ctx: AuthUserContext, projectId: string, requestId: string, input: unknown) {
    requireWarehouse(ctx, projectId, 'fulfill');
    const result = issueInput.safeParse(input);
    if (!result.success) throw validationError(result.error);
    const { quantity, version, unit } = result.data;
    return this.record(ctx, projectId, 'INTERNAL_DISPATCH_ISSUED', { ...result.data, requestId }, async (tx, scope) => {
      const row = await tx.internalDispatch.findFirst({
        where: { ...scope, id: requestId }, include: { resource: true },
      });
      if (!row) throw new NotFoundException('Solicitud no encontrada en esta obra.');
      if (row.version !== version || row.resource.resourceType !== 'MATERIAL' || row.resource.unit !== row.unit) {
        throw new ConflictException('La solicitud cambió. Actualiza la bandeja antes de entregar.');
      }
      validateMaterialUnit(unit, quantity, row.unit);
      const stock = await tx.inventoryStock.findFirst({ where: { ...scope, resourceId: row.resourceId } });
      if (!stock) throw new ConflictException('No hay existencias de este material en bodega.');
      const balance = issueBalance(stock, unit, row.quantity.minus(row.fulfilledQty).toNumber(), quantity);
      await tx.inventoryStock.update({
        where: { ...scope, id: stock.id }, data: { ...balance, syncedAt: new Date() },
      });
      return {
        detail: { requestId, resourceId: row.resourceId, sku: row.resource.sku, front: row.front, ...balance },
        save: (lastFolio: string) => tx.internalDispatch.update({
          where: { ...scope, id: requestId, version },
          data: { fulfilledQty: { increment: quantity }, version: { increment: 1 }, lastFolio },
        }),
      };
    });
  }

  private record(
    ctx: AuthUserContext, projectId: string, action: string,
    input: { idempotencyKey: string } & Record<string, unknown>,
    prepare: (tx: Prisma.TransactionClient, scope: { tenantId: string; projectId: string }) => Promise<{
      detail: Record<string, unknown>; save: (folio: string) => Promise<InternalDispatch>;
    }>,
  ) {
    const scope = { tenantId: ctx.tenantId, projectId };
    const { idempotencyKey } = input;
    return this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const prior = await tx.auditLog.findFirst({
        where: { ...scope, action, payloadJson: { path: ['idempotencyKey'], equals: idempotencyKey } },
        select: { payloadJson: true, actorUserId: true, folio: true },
      });
      if (prior) {
        const payload = prior.payloadJson as Prisma.JsonObject;
        if (prior.actorUserId !== ctx.userId || !isDeepStrictEqual(payload.input, input)) {
          throw new ConflictException('La clave de reintento ya se usó en otro movimiento.');
        }
        return { id: payload.requestId, folio: prior.folio };
      }
      const operation = await prepare(tx, scope);
      const audit = await this.governance.appendAuditEntry(tx, {
        ...scope, actorUserId: ctx.userId, actorEmail: ctx.email, action,
        payload: { ...operation.detail, input, idempotencyKey },
      });
      const record = await operation.save(audit.folio!);
      return { id: record.id, folio: record.lastFolio };
    });
  }
}
