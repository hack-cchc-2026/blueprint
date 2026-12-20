import { allocateReceipt } from '../planning/supply-lifecycle';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DispatchRequestSchema, openOrder, previewVersion, supplierMessage } from './dispatch';
import { QueueAcceptanceUnknown, WhatsappService } from '../whatsapp/whatsapp.service';
import { z } from 'zod';
import { validationError, onDuplicate } from '../common/validation';
import { DEFAULT_WORKING_HOURS, WorkingHoursPatchSchema, WorkingHoursSchema } from '@destraba/shared';
import { initializeBudget, Prisma } from '@destraba/database';
import { GovernanceService } from '../governance/governance.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUserContext } from '../common/tenant-context';
import { erpBinding, projectErpBinding } from '../integrations/erp/config';
import { ErpService } from '../integrations/erp/erp.service';
import { requireWarehouse, warehousePermissions } from '../common/guards/project.guard';
import { lockProject, validateMaterialUnit, warehouseQuantity } from './warehouse.service';

const CreateProjectSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  location: z.string().optional(),
  siteFixedDailyClp: z.number().int().min(0).max(2147483647).default(1200000),
  workingHours: WorkingHoursSchema.optional(),
}).strict();

const BuildingFields = z.object({
  code: z.string().trim().toUpperCase().min(2).max(20),
  name: z.string().trim().min(2).max(80),
  floors: z.number().int().min(1).max(120).default(5),
  location: z.string().trim().min(1).max(200).nullish(),
  // The Web Mercator basemap ends before the poles.
  latitude: z.number().min(-85.051128).max(85.051128).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
}).strict();

function pairedCoordinates({ latitude, longitude }: Partial<z.infer<typeof BuildingFields>>) {
  if (latitude === undefined || latitude === null) return latitude === longitude;
  return longitude != null;
}
const coordinateError = { path: ['location'], message: 'Indica o quita la latitud y la longitud juntas.' };
const CreateBuildingSchema = BuildingFields.refine(pairedCoordinates, coordinateError);

const MaterialReceiptSchema = z.object({
  purchaseOrderId: z.string().trim().min(1).max(100).optional(),
  guide: z.string().trim().min(1).max(100).toUpperCase().optional(),
  idempotencyKey: z.string().uuid('usa un identificador válido').optional(),
  quantity: warehouseQuantity,
  material: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('new'),
      sku: z.string().trim().toUpperCase().min(1).max(40),
      name: z.string().trim().min(2).max(120),
      unit: z.string().trim().min(1).max(24),
    }).strict(),
    z.object({ kind: z.literal('existing'), resourceId: z.string().trim().min(1) }).strict(),
  ]),
}).strict();

const RevisionSchema = z.object({
  expectedUpdatedAt: z.string().datetime('usa la fecha de la última actualización').optional(),
}).strict();
const hasChanges = (changes: object) => Object.keys(changes).some(key => key !== 'expectedUpdatedAt');
const UpdateProjectSchema = CreateProjectSchema.pick({ name: true, siteFixedDailyClp: true })
  .partial().extend(RevisionSchema.shape).refine(hasChanges, 'Indica qué modificar.');
const UpdateBuildingSchema = BuildingFields.partial().extend(RevisionSchema.shape)
  .refine(pairedCoordinates, coordinateError)
  .refine(hasChanges, 'Indica qué modificar.');
const UpdateHoursSchema = WorkingHoursPatchSchema.extend(RevisionSchema.shape)
  .refine(hasChanges, 'Indica qué modificar.');

function checkRevision(current: Date, expected?: string) {
  if (expected && current.getTime() !== Date.parse(expected)) {
    throw new ConflictException('Los datos cambiaron. Actualiza la vista antes de guardar.');
  }
}

function nextRevision(current: Date) {
  return new Date(Math.max(Date.now(), current.getTime() + 1));
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsappService,
    private readonly governance: GovernanceService,
    private readonly erp: ErpService,
  ) {}

  private audit(tx: Prisma.TransactionClient, ctx: AuthUserContext, projectId: string, action: string, payload: Prisma.InputJsonObject) {
    return this.governance.appendAuditEntry(tx, {
      tenantId: ctx.tenantId, projectId, actorUserId: ctx.userId, actorEmail: ctx.email, action, payload,
    });
  }

  async list(ctx: AuthUserContext) {
    const isPortfolioRole =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';

    const allowedProjectIds = ctx.projectRoles.map((r) => r.projectId);

    const projects = await this.prisma.project.findMany({
      where: {
        tenantId: ctx.tenantId, status: 'ACTIVE',
        ...(!isPortfolioRole ? { id: { in: allowedProjectIds } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: {
        buildings: { orderBy: { code: 'asc' } },
        budgetAccounts: { orderBy: { code: 'asc' } },
        resources: {
          where: { resourceType: 'MATERIAL' },
          select: { id: true, sku: true, name: true, unit: true },
          orderBy: { name: 'asc' },
        },
        stocks: {
          orderBy: { resource: { name: 'asc' } },
          include: { resource: true },
        },
        purchaseOrders: {
          include: { resource: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    return projects.map(project => {
      const binding = erpBinding(ctx, project);
      const warehouse = warehousePermissions(ctx, project.id);
      const { erpConfigJson: _credentials, ...visible } = project;
      return {
        ...visible, resources: warehouse.read ? project.resources : undefined, warehouse,
        erpName: binding?.name, erpReadOnly: projectErpBinding(ctx, project).kind !== 'local',
      };
    });
  }

  async create(ctx: AuthUserContext, input: unknown) {
    const parsed = CreateProjectSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const project = await this.prisma.$transaction(async (tx) => {
      const p = await tx.project.create({
        data: {
          tenantId: ctx.tenantId,
          code: parsed.data.code,
          name: parsed.data.name,
          location: parsed.data.location,
          siteFixedDailyClp: parsed.data.siteFixedDailyClp,
          workingHoursJson: parsed.data.workingHours ?? DEFAULT_WORKING_HOURS,
        },
      }).catch(onDuplicate('Ya existe una obra con ese código en tu constructora.'));

      await initializeBudget(tx, p);

      await this.audit(tx, ctx, p.id, 'PROJECT_CREATED', { code: p.code, name: p.name, siteFixedDailyClp: p.siteFixedDailyClp });

      return p;
    });

    await this.erp.ensureWarehouse(project);
    return project;
  }

  async updateProject(ctx: AuthUserContext, projectId: string, input: unknown) {
    const parsed = UpdateProjectSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { expectedUpdatedAt, ...changes } = parsed.data;

    return this.prisma.$transaction(async tx => {
      const current = await lockProject(tx, ctx, projectId);
      checkRevision(current.updatedAt, expectedUpdatedAt);
      const project = await tx.project.update({
        where: { id: projectId, tenantId: ctx.tenantId, status: 'ACTIVE' },
        data: { ...changes, updatedAt: nextRevision(current.updatedAt) },
        omit: { erpConfigJson: true },
      });
      await this.audit(tx, ctx, projectId, 'PROJECT_UPDATED', changes);
      return project;
    });
  }

  async addBuilding(ctx: AuthUserContext, projectId: string, input: unknown) {
    const parsed = CreateBuildingSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    return this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const building = await tx.projectBuilding.create({
        data: { tenantId: ctx.tenantId, projectId, ...parsed.data },
      }).catch(onDuplicate('Ya existe un edificio con ese código en esta obra.'));
      await this.audit(tx, ctx, projectId, 'BUILDING_CREATED', { buildingId: building.id, ...parsed.data });
      return building;
    });
  }

  private async findBuilding(tx: Prisma.TransactionClient, ctx: AuthUserContext, projectId: string,
    buildingId: string, expectedUpdatedAt?: string) {
    await lockProject(tx, ctx, projectId);
    const where = { id: buildingId, tenantId: ctx.tenantId, projectId };
    const current = await tx.projectBuilding.findFirst({ where, select: { updatedAt: true } });
    if (!current) throw new NotFoundException('Edificio no encontrado en esta obra.');
    checkRevision(current.updatedAt, expectedUpdatedAt);
    return { where, updatedAt: current.updatedAt };
  }

  async updateBuilding(ctx: AuthUserContext, projectId: string, buildingId: string, input: unknown) {
    const parsed = UpdateBuildingSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { expectedUpdatedAt, ...changes } = parsed.data;

    return this.prisma.$transaction(async tx => {
      const { where, updatedAt } = await this.findBuilding(tx, ctx, projectId, buildingId, expectedUpdatedAt);
      const building = await tx.projectBuilding.update({
        where, data: { ...changes, updatedAt: nextRevision(updatedAt) },
      }).catch(onDuplicate('Ya existe un edificio con ese código en esta obra.'));
      await this.audit(tx, ctx, projectId, 'BUILDING_UPDATED', { buildingId, ...changes });
      return building;
    });
  }

  async deleteBuilding(ctx: AuthUserContext, projectId: string, buildingId: string, query: unknown = {}) {
    const parsed = RevisionSchema.safeParse(query);
    if (!parsed.success) throw validationError(parsed.error);
    return this.prisma.$transaction(async tx => {
      const { where } = await this.findBuilding(tx, ctx, projectId, buildingId, parsed.data.expectedUpdatedAt);
      const { code, name, floors } = await tx.projectBuilding.delete({ where });
      await this.audit(tx, ctx, projectId, 'BUILDING_DELETED', { buildingId, code, name, floors });
      return { ok: true };
    });
  }

  async deleteProject(ctx: AuthUserContext, projectId: string, query: unknown = {}) {
    const parsed = RevisionSchema.safeParse(query);
    if (!parsed.success) throw validationError(parsed.error);
    return this.prisma.$transaction(async tx => {
      const project = await lockProject(tx, ctx, projectId);
      checkRevision(project.updatedAt, parsed.data.expectedUpdatedAt);
      const updated = await tx.project.update({
        where: { tenantId_id: { tenantId: ctx.tenantId, id: projectId } },
        data: { status: 'DELETED', updatedAt: nextRevision(project.updatedAt) },
      });
      await this.audit(tx, ctx, projectId, 'PROJECT_DELETED', { code: project.code, name: project.name });
      return { ok: true, id: projectId, status: updated.status };
    });
  }

  async receiveMaterial(ctx: AuthUserContext, projectId: string, input: unknown) {
    const permissions = requireWarehouse(ctx, projectId, 'receive');
    const parsed = MaterialReceiptSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { quantity, material, idempotencyKey, guide, purchaseOrderId } = parsed.data;
    if (purchaseOrderId && !guide) throw new BadRequestException('Indica la guía de la orden de compra.');
    if (!permissions.catalog) {
      if (material.kind !== 'existing') throw new ForbiddenException('Selecciona un material del catálogo de la obra.');
      if (!idempotencyKey) throw new BadRequestException('Falta el identificador de la entrada de material.');
    }
    const scope = { tenantId: ctx.tenantId, projectId };

    return this.prisma.$transaction(async tx => {
      const project = await lockProject(tx, ctx, projectId);
      if (idempotencyKey) {
        const prior = await tx.auditLog.findFirst({
          where: { ...scope, action: 'MATERIAL_RECEIVED', payloadJson: { path: ['idempotencyKey'], equals: idempotencyKey } },
          select: { payloadJson: true, actorUserId: true, folio: true },
        });
        if (prior) {
          const saved = prior.payloadJson as Prisma.JsonObject;
          if (prior.actorUserId !== ctx.userId || saved.quantity !== quantity ||
              (saved.guide ?? undefined) !== guide || (saved.purchaseOrderId ?? undefined) !== purchaseOrderId ||
              !isDeepStrictEqual(saved.material, material)) {
            throw new ConflictException('El identificador ya se usó para otra entrada de material.');
          }
          return { ...(saved.receipt as Prisma.JsonObject), folio: prior.folio };
        }
      }

      const resource = material.kind === 'new'
        ? await tx.resourceItem.create({
            data: { ...scope, resourceType: 'MATERIAL', sku: material.sku, name: material.name, unit: material.unit },
          }).catch(onDuplicate('Ese código ya existe en la obra. Selecciona el material o usa otro código.'))
        : await tx.resourceItem.findFirst({
            where: { ...scope, id: material.resourceId, resourceType: 'MATERIAL' },
          });
      if (!resource) throw new NotFoundException('Material no encontrado en esta obra.');

      validateMaterialUnit(resource.unit, quantity);
      const pendingErpReceiptQty = projectErpBinding(ctx, project).kind === 'local' ? 0 : quantity;
      const resourceId = resource.id;
      if (guide && await tx.auditLog.findFirst({
        where: { ...scope, action: 'MATERIAL_RECEIVED', AND: [
          { payloadJson: { path: ['guide'], equals: guide } },
          { payloadJson: { path: ['resourceId'], equals: resourceId } },
        ] }, select: { id: true },
      })) throw new ConflictException('Esta guía ya se registró para el material.');
      let poNumber: string | undefined;
      if (purchaseOrderId) {
        const order = await tx.purchaseOrder.findFirst({
          where: { ...scope, resourceId, id: purchaseOrderId, status: 'OPEN' },
        });
        if (!order || order.remainingQty < quantity) {
          throw new ConflictException('La orden no corresponde al material o no tiene saldo suficiente.');
        }
        const remainingQty = new Prisma.Decimal(order.remainingQty).minus(quantity).toNumber();
        poNumber = order.poNumber;
        await tx.purchaseOrder.update({
          where: { ...scope, id: order.id },
          data: { remainingQty, dispatchedQty: new Prisma.Decimal(order.dispatchedQty).plus(quantity).toNumber(),
            status: remainingQty ? 'OPEN' : 'CLOSED' },
        });
      }
      const stock = await tx.inventoryStock.upsert({
        where: { projectId_resourceId: { projectId, resourceId } },
        create: { ...scope, resourceId, onHandQty: quantity, availableQty: quantity, pendingErpReceiptQty },
        update: {
          onHandQty: { increment: quantity }, availableQty: { increment: quantity }, syncedAt: new Date(),
          pendingErpReceiptQty: { increment: pendingErpReceiptQty },
        },
      });
      const allocations = pendingErpReceiptQty ? [] :
        await allocateReceipt(tx, scope, resource, quantity, poNumber, guide);
      const receipt = { ...stock, allocations, syncedAt: stock.syncedAt.toISOString() };
      const audit = await this.audit(tx, ctx, projectId, 'MATERIAL_RECEIVED', {
        resourceId, sku: resource.sku, quantity, unit: resource.unit, allocations,
        ...(purchaseOrderId && { purchaseOrderId, poNumber }), ...(guide && { guide }),
        ...(idempotencyKey && { idempotencyKey, material, receipt }),
      });
      return { ...receipt, folio: audit.folio };
    });
  }

  async dispatchPreview(ctx: AuthUserContext, projectId: string, orderId: string) {
    const order = await openOrder(this.prisma, ctx.tenantId, projectId, orderId);
    const { recipient, reason } = await supplierMessage(this.prisma, order);
    if (!recipient) return { reason };
    const state = await this.whatsapp.getDispatchTransport(ctx).catch(() => null);
    if (!state) {
      return { reason: 'WhatsApp no está conectado para esta constructora. Revisa el vínculo en WhatsApp.' };
    }
    return { recipient: {
      ...recipient, transportMode: state.transportMode, previewVersion: previewVersion(order, recipient, state),
    } };
  }

  async requestDispatch(ctx: AuthUserContext, projectId: string, orderId: string, input: unknown) {
    const parsed = DispatchRequestSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { expectedRemainingQty, whatsapp } = parsed.data;
    const scope = { id: orderId, tenantId: ctx.tenantId, projectId, project: { status: 'ACTIVE' } };
    const simulated = whatsapp?.transportMode === 'sim';
    const jobId = whatsapp && !simulated ? 'dispatch-' + randomUUID() : null;
    const state = whatsapp ? await this.whatsapp.getDispatchTransport(ctx) : null;

    // Validate the snapshot and claim the order before contacting the provider.
    const target = await this.prisma.$transaction(async tx => {
      await lockProject(tx, ctx, projectId);
      const order = await openOrder(tx, ctx.tenantId, projectId, orderId);
      if (order.remainingQty !== expectedRemainingQty) throw new ConflictException('El saldo cambió. Actualiza la vista.');
      if (whatsapp) {
        // A concurrent directory edit must settle before we re-read the confirmed destination.
        await tx.$queryRaw`SELECT id FROM "ExternalContact"
          WHERE id = ${whatsapp.contactId} AND "tenantId" = ${ctx.tenantId}
            AND ("projectId" = ${projectId} OR "projectId" IS NULL) FOR SHARE`;
      }
      const recipient = whatsapp ? (await supplierMessage(tx, order)).recipient : null;
      if (whatsapp && (!recipient || !state || state.transportMode !== whatsapp.transportMode ||
          this.whatsapp.getTransportMode(ctx.tenantId) !== whatsapp.transportMode ||
          recipient.contactId !== whatsapp.contactId || recipient.phone !== whatsapp.phone ||
          recipient.message !== whatsapp.message || previewVersion(order, recipient, state) !== whatsapp.previewVersion)) {
        throw new ConflictException('Cambió el proveedor, la orden o la conexión de WhatsApp. Vuelve a abrir la solicitud.');
      }
      if (simulated) return recipient;
      const { count } = await tx.purchaseOrder.updateMany({
        where: {
          ...scope, status: 'OPEN', dispatchRequested: false, remainingQty: expectedRemainingQty,
          dispatchWaJobId: order.dispatchWaJobId, supplierName: order.supplierName,
          resourceId: order.resourceId, poNumber: order.poNumber,
        },
        data: { dispatchRequested: true, dispatchWaJobId: jobId, dispatchWaStatus: jobId ? 'PENDING' : null },
      });
      if (!count) throw new ConflictException('La orden cambió o el despacho ya se solicitó. Actualiza la vista.');
      await this.audit(tx, ctx, projectId, 'DISPATCH_REQUESTED', {
        orderId, poNumber: order.poNumber, quantity: expectedRemainingQty,
        ...(recipient ? { jobId, contactId: recipient.contactId } : {}),
      });
      return recipient;
    });
    if (!target || !whatsapp) return { ok: true, status: 'INTERNAL' };
    try {
      await this.whatsapp.sendMessage(ctx, {
        projectId, to: target.phone, message: target.message, transportMode: whatsapp.transportMode,
      }, { dispatchJobId: jobId ?? undefined, dispatchSessionId: state?.sessionId });
      return { ok: true, status: simulated ? 'SIMULATED' : 'PENDING' };
    } catch (err) {
      if (!jobId) throw err;
      const uncertain = err instanceof QueueAcceptanceUnknown;
      const status = uncertain ? 'UNKNOWN' : 'FAILED';
      await this.prisma.$transaction(async tx => {
        const { count } = await tx.purchaseOrder.updateMany({
          where: { id: orderId, tenantId: ctx.tenantId, projectId, dispatchWaJobId: jobId, dispatchWaStatus: 'PENDING' },
          data: { dispatchRequested: uncertain, dispatchWaStatus: status },
        });
        if (count) await this.audit(tx, ctx, projectId, 'DISPATCH_WHATSAPP_' + status, { orderId, jobId });
      });
      if (uncertain) return { ok: false, status: 'UNKNOWN' };
      throw err;
    }
  }

  async updateWorkingHours(ctx: AuthUserContext, projectId: string, input: unknown) {
    const parsed = UpdateHoursSchema.safeParse(input);
    if (!parsed.success) throw validationError(parsed.error);
    const { expectedUpdatedAt, ...changes } = parsed.data;

    return this.prisma.$transaction(async tx => {
      const current = await lockProject(tx, ctx, projectId);
      checkRevision(current.updatedAt, expectedUpdatedAt);
      const hours = WorkingHoursSchema.safeParse({ ...current.workingHoursJson, ...changes });
      if (!hours.success) throw validationError(hours.error);
      const project = await tx.project.update({
        where: { id: projectId, tenantId: ctx.tenantId, status: 'ACTIVE' },
        data: { workingHoursJson: hours.data, updatedAt: nextRevision(current.updatedAt) },
        omit: { erpConfigJson: true },
      });
      await this.audit(tx, ctx, projectId, 'WORKING_HOURS_UPDATED', hours.data);
      return project;
    });
  }
}
