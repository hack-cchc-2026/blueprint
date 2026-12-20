import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { initializeBudget, Prisma } from '@destraba/database';
import { DEFAULT_WORKING_HOURS } from '@destraba/shared';
import { PrismaService } from '../prisma/prisma.service';
import { GovernanceService } from '../governance/governance.service';
import { VectorStoreService } from '../vector/vector-store.service';
import { DefontanaProvider } from '../integrations/erp/defontana';
import type { StoredErpConfig } from '../integrations/erp/config';
import type { BackofficeActor } from './backoffice.guard';
import { validationError } from '../common/validation';

const BuildingInputSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(100),
  floors: z.coerce.number().int().min(1).max(120).default(5),
});

const ContactInputSchema = z.object({
  name: z.string().trim().min(2).max(120),
  company: z.string().trim().max(120).optional(),
  contactType: z.enum(['SUPPLIER', 'SUBCONTRACTOR', 'INSPECTOR', 'INTERNAL', 'OTHER']).default('SUPPLIER'),
  specialty: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  preferredChannel: z.enum(['CALL', 'WHATSAPP', 'EMAIL']).default('CALL'),
});

const ErpConfigSchema = z.object({
  provider: z.enum(['defontana', 'cordillera']),
  displayName: z.string().trim().max(80).optional(),
  baseUrl: z.string().trim().url(),
  client: z.string().trim().min(1).max(100),
  user: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
  companyId: z.string().trim().min(1).max(100),
  businessCenterId: z.string().trim().min(1).max(100),
  storageId: z.string().trim().min(1).max(100),
  includeUnits: z.boolean().optional(),
});

const OnboardCompanySchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  companySlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'Solo minúsculas, números y guiones')
    .min(2)
    .max(40)
    .optional(),
  rut: z.string().trim().max(30).optional(),
  corporateFixedHrMonthlyClp: z.coerce.number().int().min(0).default(0),
  adminFullName: z.string().trim().min(2).max(100),
  adminEmail: z.string().trim().email(),
  adminPhone: z.string().trim().max(40).optional(),
  adminPassword: z.string().min(8).max(120),
  projectCode: z.string().trim().toUpperCase().min(2).max(20).default('OBRA-01'),
  projectName: z.string().trim().min(2).max(120),
  projectLocation: z.string().trim().max(160).optional(),
  siteFixedDailyClp: z.coerce.number().int().min(0).default(1200000),
  workingDays: z.array(z.string()).min(1).optional(),
  workingStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  workingEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  buildings: z.array(BuildingInputSchema).min(1).max(20).optional(),
  contacts: z.array(ContactInputSchema).max(50).optional(),
  erpConfig: ErpConfigSchema.nullable().optional(),
});

interface ParsedGanttRow {
  wbsCode: string;
  name: string;
  durationDays: number;
  plannedStart?: string;
  plannedEnd?: string;
  predecessors: string[];
  status: string;
}

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 34);
  return base.length >= 2 ? base : 'constructora';
}

function normalizeHeader(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function parseGanttBuffer(buffer: Buffer, filename: string): ParsedGanttRow[] {
  if (!/\.(csv|xlsx|xls)$/i.test(filename)) {
    throw new BadRequestException('La Carta Gantt debe ser un archivo CSV o Excel (.xlsx).');
  }
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new BadRequestException('El archivo de Carta Gantt no contiene hojas.');
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
    defval: '',
  });
  if (!rawRows.length) {
    throw new BadRequestException('El archivo de Carta Gantt está vacío.');
  }

  const tasks: ParsedGanttRow[] = [];
  const seenCodes = new Set<string>();

  for (let idx = 0; idx < rawRows.length && tasks.length < 250; idx++) {
    const raw = rawRows[idx];
    const row: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      row[normalizeHeader(k)] = String(v ?? '').trim();
    }

    const name =
      row.nombre ||
      row.partida ||
      row.actividad ||
      row.tarea ||
      row.task ||
      row.task_name ||
      row.name ||
      row.descripcion ||
      '';
    if (!name) continue;

    let wbs =
      row.wbs ||
      row.wbs_code ||
      row.codigo ||
      row.code ||
      row.id ||
      row.edt ||
      `1.${idx + 1}`;
    wbs = wbs.slice(0, 24);
    if (seenCodes.has(wbs)) wbs = `${wbs}-${idx + 1}`;
    seenCodes.add(wbs);

    const durRaw =
      row.duracion ||
      row.duracion_dias ||
      row.dias ||
      row.duration ||
      row.duration_days ||
      '5';
    const durParsed = parseInt(durRaw.replace(/[^\d]/g, ''), 10);
    const durationDays = Number.isFinite(durParsed) && durParsed > 0 ? Math.min(durParsed, 365) : 5;

    const plannedStart = row.inicio || row.fecha_inicio || row.start || row.planned_start || undefined;
    const plannedEnd = row.termino || row.fin || row.fecha_fin || row.end || row.planned_end || undefined;
    const predRaw = row.predecesoras || row.predecesora || row.predecessors || row.dep || '';
    const predecessors = predRaw
      ? predRaw
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    const statusRaw = (row.estado || row.status || 'PENDING').toUpperCase();
    const status = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'DELAYED'].includes(statusRaw)
      ? statusRaw
      : 'PENDING';

    tasks.push({
      wbsCode: wbs,
      name: name.slice(0, 180),
      durationDays,
      plannedStart,
      plannedEnd,
      predecessors,
      status,
    });
  }

  if (!tasks.length) {
    throw new BadRequestException(
      'No se encontraron partidas válidas. Incluye al menos una columna "Nombre" o "Partida".',
    );
  }
  return tasks;
}

@Injectable()
export class BackofficeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly governance: GovernanceService,
    private readonly vectorStore: VectorStoreService,
  ) {}

  async listTenants(actor: BackofficeActor) {
    const where =
      actor.mode === 'TENANT_ADMIN' && actor.tenantId
        ? { id: actor.tenantId }
        : { status: 'ACTIVE' };

    const tenants = await this.prisma.tenant.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        projects: {
          where: { status: 'ACTIVE' },
          select: {
            id: true,
            code: true,
            name: true,
            location: true,
            siteFixedDailyClp: true,
            erpConfigJson: true,
            _count: { select: { buildings: true, ganttTasks: true, lookaheadPlans: true } },
          },
        },
        _count: {
          select: {
            users: true,
            projects: true,
            externalContacts: true,
            vectorDocuments: true,
          },
        },
      },
    });

    return {
      actorMode: actor.mode,
      tenants: tenants.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        rut: t.rut,
        corporateFixedHrMonthlyClp: t.corporateFixedHrMonthlyClp,
        createdAt: t.createdAt.toISOString(),
        counts: t._count,
        projects: t.projects.map((p) => {
          const erp = p.erpConfigJson as Partial<StoredErpConfig> | null;
          return {
            id: p.id,
            code: p.code,
            name: p.name,
            location: p.location,
            siteFixedDailyClp: p.siteFixedDailyClp,
            erpProvider: erp?.provider ?? null,
            erpDisplayName: erp?.displayName ?? null,
            erpBaseUrl: erp?.baseUrl ?? null,
            buildingsCount: p._count.buildings,
            ganttTasksCount: p._count.ganttTasks,
            lookaheadPlansCount: p._count.lookaheadPlans,
          };
        }),
      })),
    };
  }

  async testErpConnection(input: unknown) {
    const parsed = ErpConfigSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }
    const cfg = parsed.data;
    try {
      const provider = new DefontanaProvider({
        baseUrl: new URL(cfg.baseUrl).origin,
        client: cfg.client,
        user: cfg.user,
        password: cfg.password,
        includeUnits: Boolean(cfg.includeUnits),
      });
      const batch = await provider.pull({
        companyId: cfg.companyId,
        businessCenterId: cfg.businessCenterId,
        storageId: cfg.storageId,
      });
      return {
        ok: true,
        itemsCount: batch.items.length,
        ordersCount: batch.orders.length,
        sampleItems: batch.items.slice(0, 5).map((i) => ({
          sku: i.sku,
          name: i.name,
          availableQty: i.availableQty,
        })),
      };
    } catch (err) {
      return {
        ok: false,
        itemsCount: 0,
        ordersCount: 0,
        sampleItems: [],
        error: err instanceof Error ? err.message : 'No pudimos conectar con el ERP.',
      };
    }
  }

  async onboardCompany(
    actor: BackofficeActor,
    rawPayload: unknown,
    ganttFile?: Express.Multer.File,
  ) {
    const parsed = OnboardCompanySchema.safeParse(rawPayload);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }
    const data = parsed.data;
    const email = data.adminEmail.trim().toLowerCase();

    const existingEmail = await this.prisma.user.findUnique({ where: { email } });
    if (existingEmail) {
      throw new ConflictException(`Ya existe una cuenta registrada con el correo ${email}.`);
    }

    let slug = data.companySlug || slugify(data.companyName);
    const existingSlug = await this.prisma.tenant.findUnique({ where: { slug } });
    if (existingSlug) {
      if (data.companySlug) {
        throw new ConflictException(`El identificador "${slug}" ya está en uso.`);
      }
      slug = `${slug.slice(0, 32)}-${Math.floor(100 + Math.random() * 900)}`;
    }

    const ganttRows = ganttFile ? parseGanttBuffer(ganttFile.buffer, ganttFile.originalname) : [];
    const passwordHash = await bcrypt.hash(data.adminPassword, 10);

    const workingHoursJson = {
      days: data.workingDays?.length ? data.workingDays : DEFAULT_WORKING_HOURS.days,
      start: data.workingStart || DEFAULT_WORKING_HOURS.start,
      end: data.workingEnd || DEFAULT_WORKING_HOURS.end,
      timezone: DEFAULT_WORKING_HOURS.timezone,
    };

    const buildingsInput = data.buildings?.length
      ? data.buildings
      : [{ code: 'ED-01', name: 'Edificio 1', floors: 5 }];

    const created = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          slug,
          name: data.companyName,
          rut: data.rut || null,
          corporateFixedHrMonthlyClp: data.corporateFixedHrMonthlyClp,
        },
      });

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          email,
          passwordHash,
          fullName: data.adminFullName,
          phone: data.adminPhone || null,
          membership: { create: { role: 'TENANT_ADMIN' } },
        },
      });

      const project = await tx.project.create({
        data: {
          tenantId: tenant.id,
          code: data.projectCode,
          name: data.projectName,
          location: data.projectLocation || null,
          siteFixedDailyClp: data.siteFixedDailyClp,
          workingHoursJson: workingHoursJson as Prisma.InputJsonValue,
          erpConfigJson: data.erpConfig
            ? (data.erpConfig as unknown as Prisma.InputJsonValue)
            : undefined,
        },
      });

      await initializeBudget(tx, project);

      for (const b of buildingsInput) {
        await tx.projectBuilding.create({
          data: {
            tenantId: tenant.id,
            projectId: project.id,
            code: b.code.toUpperCase(),
            name: b.name,
            floors: b.floors,
          },
        });
      }

      await tx.userProjectRole.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          projectId: project.id,
          role: 'SITE_ADMIN',
        },
      });

      let contactsCount = 0;
      if (data.contacts?.length) {
        for (const c of data.contacts) {
          await tx.externalContact.create({
            data: {
              tenantId: tenant.id,
              projectId: project.id,
              name: c.name,
              company: c.company || null,
              contactType: c.contactType,
              specialty: c.specialty || null,
              phone: c.phone || null,
              email: c.email || null,
              preferredChannel: c.preferredChannel,
            },
          });
          contactsCount++;
        }
      }

      let ganttTasksCount = 0;
      if (ganttRows.length) {
        const planVersion = await tx.planVersion.create({
          data: {
            tenantId: tenant.id,
            projectId: project.id,
            versionNumber: 1,
            kind: 'BASE',
            label: `Carta Gantt Inicial (${ganttFile?.originalname || 'Onboarding'})`,
            startDate: ganttRows[0]?.plannedStart || new Date().toISOString().slice(0, 10),
            calendarJson: workingHoursJson as Prisma.InputJsonValue,
            siteFixedDailyClp: BigInt(data.siteFixedDailyClp),
            authorId: user.id,
            isActive: true,
          },
        });

        for (const row of ganttRows) {
          await tx.ganttTask.create({
            data: {
              tenantId: tenant.id,
              projectId: project.id,
              planVersionId: planVersion.id,
              wbsCode: row.wbsCode,
              name: row.name,
              durationDays: row.durationDays,
              plannedStart: row.plannedStart || null,
              plannedEnd: row.plannedEnd || null,
              predecessorsJson: row.predecessors as Prisma.InputJsonValue,
              status: row.status,
            },
          });
          ganttTasksCount++;
        }
      }

      await this.governance.appendAuditEntry(tx, {
        tenantId: tenant.id,
        projectId: project.id,
        actorEmail: actor.email,
        action: 'SAAS_ONBOARDING_COMPLETED',
        folioPrefix: 'ONB',
        payload: {
          companyName: tenant.name,
          projectCode: project.code,
          buildingsCount: buildingsInput.length,
          ganttTasksCount,
          contactsCount,
          erpProvider: data.erpConfig?.provider ?? null,
        },
      });

      return {
        tenant,
        user,
        project,
        buildingsCount: buildingsInput.length,
        ganttTasksCount,
        contactsCount,
      };
    });

    // Immediately build the pgvector knowledge base for the newly onboarded company
    const vectorSync = await this.vectorStore.syncTenant(created.tenant.id);

    return {
      tenant: {
        id: created.tenant.id,
        slug: created.tenant.slug,
        name: created.tenant.name,
      },
      adminUser: {
        id: created.user.id,
        email: created.user.email,
        fullName: created.user.fullName,
      },
      project: {
        id: created.project.id,
        code: created.project.code,
        name: created.project.name,
      },
      buildingsCount: created.buildingsCount,
      ganttTasksCount: created.ganttTasksCount,
      contactsCount: created.contactsCount,
      erpConnected: Boolean(data.erpConfig),
      vectorSync,
    };
  }

  async configureProjectErp(
    actor: BackofficeActor,
    tenantId: string,
    projectId: string,
    input: unknown,
  ) {
    if (actor.mode === 'TENANT_ADMIN' && actor.tenantId !== tenantId) {
      throw new ForbiddenException('No puedes configurar otra constructora.');
    }
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
    });
    if (!project) throw new NotFoundException('Obra no encontrada.');

    const erpConfig = input === null ? null : ErpConfigSchema.parse(input);

    await this.prisma.project.update({
      where: { id: project.id },
      data: {
        erpConfigJson: erpConfig
          ? (erpConfig as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
    });

    await this.governance.appendAuditEntry(this.prisma, {
      tenantId,
      projectId,
      actorEmail: actor.email,
      action: 'PROJECT_ERP_CONFIGURED',
      folioPrefix: 'ERP',
      payload: { provider: erpConfig?.provider ?? null, baseUrl: erpConfig?.baseUrl ?? null },
    });

    const vectorSync = await this.vectorStore.syncTenant(tenantId, projectId);
    return { ok: true, erpProvider: erpConfig?.provider ?? null, vectorSync };
  }

  async uploadProjectGantt(
    actor: BackofficeActor,
    tenantId: string,
    projectId: string,
    file?: Express.Multer.File,
  ) {
    if (actor.mode === 'TENANT_ADMIN' && actor.tenantId !== tenantId) {
      throw new ForbiddenException('No puedes cargar planes en otra constructora.');
    }
    if (!file) throw new BadRequestException('Adjunta un archivo CSV o XLSX de Carta Gantt.');

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
    });
    if (!project) throw new NotFoundException('Obra no encontrada.');

    const rows = parseGanttBuffer(file.buffer, file.originalname);

    const latest = await this.prisma.planVersion.findFirst({
      where: { tenantId, projectId },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    const nextVersion = (latest?.versionNumber ?? 0) + 1;

    await this.prisma.$transaction(async (tx) => {
      await tx.planVersion.updateMany({
        where: { tenantId, projectId, isActive: true },
        data: { isActive: false },
      });

      const planVersion = await tx.planVersion.create({
        data: {
          tenantId,
          projectId,
          versionNumber: nextVersion,
          kind: nextVersion === 1 ? 'BASE' : 'REBASELINE',
          label: `Carta Gantt v${nextVersion} (${file.originalname})`,
          startDate: rows[0]?.plannedStart || new Date().toISOString().slice(0, 10),
          calendarJson: project.workingHoursJson as Prisma.InputJsonValue,
          siteFixedDailyClp: BigInt(project.siteFixedDailyClp),
          isActive: true,
        },
      });

      for (const row of rows) {
        await tx.ganttTask.create({
          data: {
            tenantId,
            projectId,
            planVersionId: planVersion.id,
            wbsCode: row.wbsCode,
            name: row.name,
            durationDays: row.durationDays,
            plannedStart: row.plannedStart || null,
            plannedEnd: row.plannedEnd || null,
            predecessorsJson: row.predecessors as Prisma.InputJsonValue,
            status: row.status,
          },
        });
      }

      await this.governance.appendAuditEntry(tx, {
        tenantId,
        projectId,
        actorEmail: actor.email,
        action: 'BACKOFFICE_GANTT_UPLOADED',
        folioPrefix: 'PLN',
        payload: { filename: file.originalname, tasksCount: rows.length, versionNumber: nextVersion },
      });
    });

    const vectorSync = await this.vectorStore.syncTenant(tenantId, projectId);
    return { ok: true, tasksCount: rows.length, versionNumber: nextVersion, vectorSync };
  }

  async syncTenantVector(actor: BackofficeActor, tenantId: string, projectId?: string) {
    if (actor.mode === 'TENANT_ADMIN' && actor.tenantId !== tenantId) {
      throw new ForbiddenException('No puedes sincronizar otra constructora.');
    }
    return this.vectorStore.syncTenant(tenantId, projectId);
  }
}
