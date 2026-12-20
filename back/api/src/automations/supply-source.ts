import {
  evaluateAutomationPipeline,
  normalizeContactPhone,
  type AutomationRuleDefinition,
  type SiteWorkingItem,
} from '@destraba/shared';
import type { AutomationRule } from '@destraba/database';
import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { normalized } from '../common/normalized';
import type { ContactsService } from '../contacts/contacts.service';
import type { PrismaService } from '../prisma/prisma.service';
import { projectionInclude, siteProjection } from '../planning/site-projection';
import { channels, digits, masked, type Audience, type Role, type Scope } from './supply-policy';
import { skipField } from './supply-pilot';

export const supplyRoles = (): readonly Role[] => skipField() ? ['WAREHOUSE_KEEPER', 'SUPPLIER', 'SITE_CHIEF'] : channels;

const userId = z.string().min(1).max(128).regex(/^[\w-]+$/).optional();
export const Assignees = z.object({
  FIELD_WORKER: userId, WAREHOUSE_KEEPER: userId, SITE_CHIEF: userId,
}).strict().default({});
type InternalRole = keyof z.infer<typeof Assignees>;

export async function supplyTeam(db: PrismaService, scope: Scope) {
  const people = await db.userProjectRole.findMany({
    where: {
      ...scope, role: { in: ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SITE_CHIEF'] },
      project: { status: 'ACTIVE' }, user: { isActive: true, membership: { isNot: null } },
    },
    select: { role: true, userId: true, user: { select: { fullName: true, phone: true } } },
    orderBy: [{ user: { fullName: 'asc' } }, { userId: 'asc' }],
  });
  const disabled = await db.notificationRule.findMany({
    where: {
      tenantId: scope.tenantId, userId: { in: people.map(p => p.userId) },
      enabled: false, eventType: 'STOCK_SHORTAGE', channel: 'WHATSAPP',
    },
    select: { userId: true },
  });
  const optedOut = new Set(disabled.map(d => d.userId));
  return people.map(({ role, userId, user }) => {
    const phone = normalizeContactPhone(user.phone);
    return {
      role: role as InternalRole, id: userId, name: user.fullName, phone: phone || '',
      reason: !phone ? 'Teléfono no válido.' : optedOut.has(userId) ? 'Avisos de stock desactivados.' : null,
    };
  });
}

export async function teamOptions(db: PrismaService, scope: Scope) {
  return (await supplyTeam(db, scope)).map(person => ({ ...person, phone: masked(person.phone) }));
}

function assigned(team: Awaited<ReturnType<typeof supplyTeam>>, role: InternalRole, id?: string) {
  const matches = team.filter(p => p.role === role && (!id || p.id === id));
  if (matches.length === 1) return matches[0];
  return { id: '', name: '', phone: '', reason: id
    ? 'El titular elegido ya no tiene este cargo activo en la obra.'
    : 'Selecciona un titular para este cargo en la obra.' };
}

export async function validateTeam(db: PrismaService, scope: Scope, params: Record<string, unknown>, activating: boolean) {
  const ids = Assignees.parse(params.assignees);
  if (!activating && !Object.keys(ids).length) return;
  const team = await supplyTeam(db, scope);
  const used = new Set<string>();
  for (const role of ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SITE_CHIEF'] as const) {
    if (!supplyRoles().includes(role)) continue;
    if (role === 'SITE_CHIEF' && !params.notifyChief && !ids[role]) continue;
    if (!activating && !ids[role]) continue;
    const person = assigned(team, role, ids[role]);
    if (person.reason) throw new ConflictException(person.reason);
    if (used.has(digits(person.phone))) throw new ConflictException('El mismo teléfono figura en más de un cargo.');
    used.add(digits(person.phone));
  }
}

export function definition(rule: AutomationRule): AutomationRuleDefinition {
  return {
    ...rule,
    trigger: rule.triggerJson,
    conditions: rule.conditionsJson,
    actions: rule.actionsJson,
  } as unknown as AutomationRuleDefinition;
}

export async function resolveAudience(
  db: PrismaService,
  contacts: ContactsService,
  scope: Scope,
  supplier: string | null,
  material: string,
  params: Record<string, unknown>,
) {
  const ids = Assignees.parse(params.assignees);
  const team = await supplyTeam(db, scope);
  const external = await contacts.resolveBestExternalContact({
    ...scope,
    supplierName: supplier,
    materialName: material,
    contactType: 'SUPPLIER',
    ...(params.targetMode === 'SPECIFIC_CONTACT' && { contactId: String(params.contactId) }),
  });
  const supplierContact = external?.contactType === 'SUPPLIER' ? external : null;
  const phone = normalizeContactPhone(supplierContact?.phone);
  const audience: Audience = {
    FIELD_WORKER: assigned(team, 'FIELD_WORKER', ids.FIELD_WORKER),
    WAREHOUSE_KEEPER: assigned(team, 'WAREHOUSE_KEEPER', ids.WAREHOUSE_KEEPER),
    SITE_CHIEF: assigned(team, 'SITE_CHIEF', ids.SITE_CHIEF),
    SUPPLIER: {
      id: supplierContact?.id || '', name: supplierContact?.name || '', phone: phone || '',
      reason: !supplierContact ? 'Falta un proveedor único para esta orden.' : !phone ? 'Teléfono no válido.' : null,
    },
  };
  const roles: Role[] = supplyRoles().filter((r) => r !== 'SITE_CHIEF' || params.notifyChief === true);
  for (const role of roles) {
    if (
      audience[role].phone &&
      roles.some((other) => other !== role && digits(audience[other].phone) === digits(audience[role].phone))
    ) {
      audience[role].reason = 'El mismo teléfono figura en más de un cargo.';
    }
  }
  return audience;
}

export type Candidate = {
  caseKey: string;
  orderId: string | null;
  constraintIds: string[];
  title: string;
  supplier: string | null;
  material: string;
  unit: string;
  remaining: number;
  available: number;
  blocked: boolean;
};

export async function candidates(db: PrismaService, scope: Scope, rule: AutomationRuleDefinition, now: Date) {
  const project = await db.project.findFirst({
    where: { tenantId: scope.tenantId, id: scope.projectId, status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
    include: {
      ...projectionInclude,
      purchaseOrders: {
        include: { resource: { include: { stocks: true } } },
      },
    },
  });
  if (!project) return [];
  const projection = siteProjection(project);
  const weekly = rule.trigger.type === 'WEEKLY_PLAN_SHORTAGE';
  const open = projection.open.filter((c) => c.notifiedAt && (c.shortageQty ?? 0) > 0);
  const source = new Map<string, Candidate>();
  const items: SiteWorkingItem[] = [];
  type Order = (typeof project.purchaseOrders)[number];
  const linked = (po: Order) =>
    open.filter(
      (c) =>
        c.erpPoNumber === po.poNumber &&
        normalized(c.supplySku || c.erpSku || c.materialName || '') ===
          normalized(c.supplySku || c.erpSku ? po.resource.sku : po.resource.name),
    );
  const add = (po: Order | undefined, rows: typeof open) => {
    const c = rows[0];
    const sku = po?.resource.sku || c.supplySku || c.erpSku || c.materialName!;
    const material = po?.resource.name || c.materialName!;
    const number = po?.poNumber || c?.erpPoNumber;
    const supplier = po?.supplierName || c?.supplySupplier || null;
    const unit = po?.resource.unit || c.unit || 'unidad';
    const delay = po?.promisedDate ? Math.max(0, Math.floor((+now - +po.promisedDate) / 86400000)) : 0;
    const total = rows.reduce((sum, row) => sum + (row.shortageQty || 0), 0);
    const remaining = po ? Math.min(po.remainingQty, total || po.remainingQty) : total;
    const title = [number || c.sourceRef, material].join(' · ');
    const caseKey = number ? JSON.stringify([number, normalized(sku)]) : 'demand/' + c.id;
    const available = po?.resource.stocks[0]?.availableQty ?? rows.reduce((n, r) => n + (r.availableQty || 0), 0);
    const candidate = {
      caseKey,
      orderId: po?.id ?? null,
      constraintIds: rows.map((r) => r.id).sort(),
      title,
      material,
      supplier,
      unit,
      available,
      remaining,
      blocked: rows.some(
        (r) =>
          r.isHardGate ||
          r.unit !== unit ||
          (!!r.supplySupplier && normalized(r.supplySupplier) !== normalized(supplier || '')),
      ),
    };
    for (const row of weekly ? rows : [rows.length === 1 ? c : undefined]) {
      const id = weekly ? row!.id : po!.id;
      const impact = row && projection.impacts.get(row.id);
      source.set(id, candidate);
      items.push({
        id,
        entityId: id,
        entityType: weekly ? 'CONSTRAINT' : 'PURCHASE_ORDER',
        ...scope,
        projectName: project.name,
        wbsCode: row?.wbsCode,
        title,
        subtitle: [supplier, row?.taskName, row?.sourceRef, row?.cause].join(' '),
        sku,
        amountClp: impact?.amountClp ?? null,
        slipDays: impact?.delayDays ?? null,
        isCriticalPath: impact?.isCriticalPath ?? null,
        category4m: 'MATERIALES',
        isHseCritical: false,
        shortageQty: row?.shortageQty ?? remaining,
        unit,
        materialName: material,
        poNumber: number || undefined,
        supplierName: supplier || undefined,
        poDispatchRequested: po?.dispatchRequested,
        poDelayDays: delay,
        overdueHours: delay * 24,
        budgetUsagePct: 0,
        vars: { obra: project.name, material, faltante: remaining },
      });
    }
  };
  const represented = new Set<string>();
  for (const po of project.purchaseOrders) {
    if (po.status !== 'OPEN' || po.remainingQty <= 0) continue;
    const rows = linked(po);
    rows.forEach((c) => represented.add(c.id));
    if (!weekly || rows.length) add(po, rows);
  }
  if (weekly)
    for (const row of open) {
      if (represented.has(row.id) || !row.materialName) continue;
      // An ERP-only order may have no local purchase order. Never substitute a closed local order.
      if (row.erpPoNumber && (!row.erpSku || project.purchaseOrders.some((po) => po.poNumber === row.erpPoNumber)))
        continue;
      const rows = row.erpPoNumber
        ? open.filter((other) => other.erpPoNumber === row.erpPoNumber && other.erpSku === row.erpSku)
        : [row];
      rows.forEach((c) => represented.add(c.id));
      add(undefined, rows);
    }
  const result = evaluateAutomationPipeline({ rule, candidateItems: items, referenceDate: now });
  const matches = new Map<string, Candidate>();
  for (const item of result.matchedItems) {
    const candidate = source.get(item.entityId)!;
    matches.set(candidate.caseKey, candidate);
  }
  return [...matches.values()];
}
