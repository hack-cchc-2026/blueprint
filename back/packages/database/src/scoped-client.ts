import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, PrismaClient } from '@prisma/client';

export type ProjectAction = 'plan.read' | 'plan.publish' | 'project.write';
export interface ProjectContext {
  readonly tenantId: string;
  readonly projectId: string;
  readonly actorId: string;
  readonly actorType: 'USER';
  readonly correlationId: string;
  readonly rolesVersion: number;
  readonly permissions: readonly ProjectAction[];
}

const storage = new AsyncLocalStorage<ProjectContext>();
export function currentProject(): ProjectContext {
  const ctx = storage.getStore();
  if (!ctx?.tenantId || !ctx.projectId || !ctx.actorId || !ctx.permissions.includes('plan.read')) {
    throw new Error('Falta contexto de obra autorizado');
  }
  return ctx;
}

export function inProject<T>(ctx: ProjectContext, fn: () => T): T {
  return storage.run(Object.freeze({ ...ctx, permissions: Object.freeze([...ctx.permissions]) }), fn);
}

const reads = new Set(['findUnique','findUniqueOrThrow','findFirst','findFirstOrThrow','findMany','count','aggregate','groupBy']);
const readable = new Set(['PlanVersion','GanttTask','BudgetAccount','ProjectBuilding','PlanningConstraint','PlanningDecision','ActionItem','AuditLog','QrPoint','ExternalContact','SiteEvent','ResourceItem','InventoryStock','PurchaseOrder','UserProjectRole','HseAlert','LookaheadState']);
const appendable = new Set(['PlanVersion','GanttTask','AuditLog']);
const relations = new Map(Prisma.dmmf.datamodel.models.map(model =>
  [model.name, new Set(model.fields.filter(f => f.kind === 'object').map(f => f.name))]));

function rejectRelations(model: string, value: unknown) {
  if (value === null || typeof value !== 'object' || value instanceof Date) return;
  for (const [key, child] of Object.entries(value)) {
    if (relations.get(model)?.has(key)) throw new Error('Relación fuera del alcance de obra');
    rejectRelations(model, child);
  }
}

// Prisma query extensions do not run independently for nested operations.
// Disallow traversals except tasks of the same version, whose composite
// foreign keys include both tenantId and projectId. Insert children separately.
export function scopedClient(prisma: PrismaClient) {
  return prisma.$extends({
    name: 'project-planning',
    query: {
      async $allOperations({ model, operation, args, query }) {
        const ctx = currentProject();
        const scope = { tenantId: ctx.tenantId, projectId: ctx.projectId };
        if (!model) throw new Error('SQL directo no permitido');
        const input = args as Record<string, any>;
        rejectRelations(model, input.select);
        if (input.include && (model !== 'PlanVersion' || Object.entries(input.include).some(
          ([key, value]) => key !== 'tasks' || value !== true,
        ))) throw new Error('Relación no permitida');
        if (input.cursor) throw new Error('Cursor de obra no permitido');
        for (const key of ['where', 'orderBy', 'having']) rejectRelations(model, input[key]);
        // Recheck the membership revision and active status within the
        // transaction that reads or publishes the plan.
        if (model === 'Project' && operation === 'findFirst') {
          const where: Prisma.ProjectWhereInput = {
            id: ctx.projectId, tenantId: ctx.tenantId, status: 'ACTIVE',
            tenant: { status: 'ACTIVE', users: { some: {
              id: ctx.actorId, isActive: true, membership: { rolesVersion: ctx.rolesVersion },
              ...(ctx.permissions.includes('plan.publish') && {
                projectRoles: { some: { projectId: ctx.projectId, role: 'SITE_ADMIN' } },
              }),
            } } },
          };
          return query({ ...input, where: { AND: [input.where ?? {}, where] } });
        }
        if (model === 'AuditCounter' && operation === 'upsert' && ctx.permissions.includes('plan.publish')) {
          // A publication can only advance its own chain lock and BIT counter.
          const id = input.where?.id;
          const key = 'project/' + ctx.projectId;
          if (id !== key && id !== key + '/BIT') throw new Error('Contador fuera del alcance de obra');
          return query({ where: { id }, create: { id, sequence: 1 }, update: { sequence: { increment: 1 } } });
        }
        if (reads.has(operation) && readable.has(model)) {
          // Unique keys must remain at the top level for findUnique.
          const where = input.where ?? {};
          return query({ ...input, where: { ...where, AND: [where.AND ?? [], scope].flat() } });
        }
        if (appendable.has(model) && ctx.permissions.includes('plan.publish') &&
          (operation === 'create' || operation === 'createMany')) {
          const scoped = (row: Record<string, unknown>) => {
            if (Object.keys(row).some(key => relations.get(model)?.has(key))) {
              throw new Error('Escritura anidada no permitida');
            }
            if ((row.tenantId !== undefined && row.tenantId !== ctx.tenantId) ||
                (row.projectId !== undefined && row.projectId !== ctx.projectId)) {
              throw new Error('Escritura fuera de la obra autorizada');
            }
            const actorKey = model === 'PlanVersion' ? 'authorId' : model === 'AuditLog' ? 'actorUserId' : null;
            if (actorKey && row[actorKey] !== ctx.actorId) throw new Error('Autor de obra no autorizado');
            return { ...row, ...scope };
          };
          return query({ ...input, data: Array.isArray(input.data) ? input.data.map(scoped) : scoped(input.data) });
        }
        throw new Error('Operación de obra no permitida');
      },
    },
  });
}

export type ScopedTransaction = Parameters<Parameters<ReturnType<typeof scopedClient>['$transaction']>[0]>[0];
