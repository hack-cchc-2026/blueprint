import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  CONTACT_TYPE_4M,
  CONTACT_TYPE_LABELS,
  ContactTypes,
  contactChannels,
  type ContactType,
} from '@destraba/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { GovernanceService } from '../governance/governance.service';
import { authorizeProjectAccess } from '../common/guards/project.guard';
import { validationError } from '../common/validation';
import type { AuthUserContext } from '../common/tenant-context';

const ContactChannelEnum = z.enum(['CALL', 'WHATSAPP', 'EMAIL']);

const CreateContactSchema = z
  .object({
    projectId: z.string().trim().nullable().optional(),
    name: z.string().trim().min(2, 'Ingresa el nombre del contacto').max(120),
    company: z.string().trim().max(140).nullable().optional(),
    contactType: z.enum(ContactTypes).default('SUPPLIER'),
    specialty: z.string().trim().max(160).nullable().optional(),
    roleLabel: z.string().trim().max(120).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    email: z.string().trim().email('Ingresa un correo electrónico válido').nullable().optional().or(z.literal('')),
    preferredChannel: ContactChannelEnum.default('CALL'),
    slaMinutes: z.number().int().min(5).max(720).default(30),
    erpSupplierMatch: z.string().trim().max(140).nullable().optional(),
    agentNotes: z.string().trim().max(600).nullable().optional(),
  })
  .refine(
    (val) => Boolean((val.phone && val.phone.trim()) || (val.email && val.email.trim())),
    {
      message: 'Ingresa al menos un teléfono o un correo electrónico para que Destraba pueda contactarlo.',
      path: ['phone'],
    },
  );

const UpdateContactSchema = z.object({
  projectId: z.string().trim().nullable().optional(),
  name: z.string().trim().min(2).max(120).optional(),
  company: z.string().trim().max(140).nullable().optional(),
  contactType: z.enum(ContactTypes).optional(),
  specialty: z.string().trim().max(160).nullable().optional(),
  roleLabel: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email('Ingresa un correo válido').nullable().optional().or(z.literal('')),
  preferredChannel: ContactChannelEnum.optional(),
  slaMinutes: z.number().int().min(5).max(720).optional(),
  erpSupplierMatch: z.string().trim().max(140).nullable().optional(),
  agentNotes: z.string().trim().max(600).nullable().optional(),
  isActive: z.boolean().optional(),
});

function normText(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function companyKey(value?: string | null) {
  return normText(value).replace(/\b(spa|ltda|s\.?a)\.?$/, '').trim();
}

function validatedChannels(phone?: string | null, email?: string | null, preferredChannel?: string) {
  const channels = contactChannels({
    phone, email, preferredChannel: ContactChannelEnum.safeParse(preferredChannel).data,
  });
  if (channels.phoneError || channels.emailError) {
    throw new BadRequestException(channels.phoneError || channels.emailError!);
  }
  return { phone: channels.phone, email: channels.email, preferredChannel: channels.preferredChannel };
}

@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly governance?: GovernanceService,
  ) {}

  private ensureCanWriteContact(ctx: AuthUserContext, projectId?: string | null) {
    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';
    if (isElevated) return;

    if (!projectId) {
      throw new ForbiddenException(
        'Solo administración u operaciones pueden crear contactos globales para toda la constructora. Selecciona una obra asignada.',
      );
    }
    authorizeProjectAccess(ctx, projectId, 'write');
  }

  getTypesCatalog() {
    return ContactTypes.map((type) => ({
      value: type,
      label: CONTACT_TYPE_LABELS[type],
      category4m: CONTACT_TYPE_4M[type],
    }));
  }

  async list(
    ctx: AuthUserContext,
    filters?: { projectId?: string; contactType?: string; search?: string },
  ) {
    const isElevated =
      ctx.tenantRole === 'TENANT_ADMIN' || ctx.tenantRole === 'OPERATIONS_MANAGER';
    const assignedProjectIds = ctx.projectRoles.map((r) => r.projectId);

    if (filters?.projectId) {
      authorizeProjectAccess(ctx, filters.projectId, 'read');
    }

    const projectWhere = filters?.projectId
      ? { OR: [{ projectId: filters.projectId }, { projectId: null }] }
      : isElevated
        ? {}
        : { OR: [{ projectId: { in: assignedProjectIds } }, { projectId: null }] };

    const contacts = await this.prisma.externalContact.findMany({
      where: {
        tenantId: ctx.tenantId,
        isActive: true,
        ...(filters?.contactType ? { contactType: filters.contactType } : {}),
        ...projectWhere,
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        agentMissions: {
          where: {
            tenantId: ctx.tenantId,
            status: { in: ['IN_PROGRESS', 'PROCESSING', 'WAITING_REPLY'] },
            ...(filters?.projectId
              ? { projectId: filters.projectId }
              : isElevated ? {} : { projectId: { in: assignedProjectIds } }),
          },
          select: { id: true, status: true, currentChannel: true, entityTitle: true },
        },
      },
      orderBy: [{ contactType: 'asc' }, { name: 'asc' }],
    });

    const openPos = await this.prisma.purchaseOrder.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: 'OPEN',
        ...(filters?.projectId
          ? { projectId: filters.projectId }
          : isElevated
            ? {}
            : { projectId: { in: assignedProjectIds } }),
      },
      include: {
        resource: { select: { name: true, unit: true } },
        project: { select: { name: true } },
      },
    });

    const q = normText(filters?.search);

    return contacts
      .filter((c) => {
        if (!q) return true;
        const hay = normText(
          `${c.name} ${c.company || ''} ${c.specialty || ''} ${c.roleLabel || ''} ${c.phone || ''} ${c.email || ''} ${c.erpSupplierMatch || ''}`,
        );
        return hay.includes(q);
      })
      .map((c) => {
        const typeKey = (ContactTypes.includes(c.contactType as ContactType)
          ? c.contactType
          : 'SUPPLIER') as ContactType;
        const matchNeedle = companyKey(c.erpSupplierMatch || c.company);
        const linkedPos = matchNeedle
          ? openPos
              .filter((po) => {
                if (c.projectId && po.projectId !== c.projectId) return false;
                return companyKey(po.supplierName) === matchNeedle;
              })
              .map((po) => ({
                id: po.id,
                poNumber: po.poNumber,
                supplierName: po.supplierName,
                resourceName: po.resource.name,
                remainingQty: po.remainingQty,
                unit: po.resource.unit,
                dispatchRequested: po.dispatchRequested,
                projectName: po.project.name,
              }))
          : [];

        return {
          id: c.id,
          projectId: c.projectId,
          projectName: c.project?.name || null,
          projectCode: c.project?.code || null,
          name: c.name,
          company: c.company,
          contactType: typeKey,
          contactTypeLabel: CONTACT_TYPE_LABELS[typeKey],
          category4m: CONTACT_TYPE_4M[typeKey],
          specialty: c.specialty,
          roleLabel: c.roleLabel,
          phone: c.phone,
          email: c.email,
          preferredChannel: c.preferredChannel as 'CALL' | 'WHATSAPP' | 'EMAIL',
          slaMinutes: c.slaMinutes,
          erpSupplierMatch: c.erpSupplierMatch,
          agentNotes: c.agentNotes,
          isActive: c.isActive,
          linkedOpenPos: linkedPos,
          activeMissionsCount: c.agentMissions.length,
          createdAt: c.createdAt,
        };
      });
  }

  async create(ctx: AuthUserContext, input: unknown) {
    const parsed = CreateContactSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const data = parsed.data;
    const projectId = data.projectId && data.projectId.length > 0 ? data.projectId : null;
    this.ensureCanWriteContact(ctx, projectId);

    if (projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: projectId, tenantId: ctx.tenantId, status: 'ACTIVE' },
      });
      if (!proj) {
        throw new BadRequestException('La obra seleccionada no pertenece a tu constructora.');
      }
    }

    const created = await this.prisma.externalContact.create({
      data: {
        tenantId: ctx.tenantId,
        projectId,
        name: data.name,
        company: data.company?.trim() || null,
        contactType: data.contactType,
        specialty: data.specialty?.trim() || null,
        roleLabel: data.roleLabel?.trim() || null,
        ...validatedChannels(data.phone, data.email, data.preferredChannel),
        slaMinutes: data.slaMinutes,
        erpSupplierMatch: data.erpSupplierMatch?.trim() || data.company?.trim() || null,
        agentNotes: data.agentNotes?.trim() || null,
      },
    });

    await this.governance
      ?.appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'DIR',
        action: 'EXTERNAL_CONTACT_CREATED',
        payload: {
          contactId: created.id,
          name: created.name,
          company: created.company,
          contactType: created.contactType,
        },
      })
      .catch(() => null);

    return created;
  }

  async update(ctx: AuthUserContext, id: string, input: unknown) {
    const parsed = UpdateContactSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const existing = await this.prisma.externalContact.findFirst({
      where: { id, tenantId: ctx.tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Contacto no encontrado en el directorio.');
    }

    const nextProjectId =
      parsed.data.projectId !== undefined
        ? parsed.data.projectId && parsed.data.projectId.length > 0
          ? parsed.data.projectId
          : null
        : existing.projectId;

    this.ensureCanWriteContact(ctx, existing.projectId);
    this.ensureCanWriteContact(ctx, nextProjectId);
    if (nextProjectId && !await this.prisma.project.findFirst({
      where: { tenantId: ctx.tenantId, id: nextProjectId, status: 'ACTIVE' },
      select: { id: true },
    })) {
      throw new BadRequestException('La obra seleccionada no está disponible.');
    }

    const nextPhone =
      parsed.data.phone !== undefined ? parsed.data.phone?.trim() || null : existing.phone;
    const nextEmail =
      parsed.data.email !== undefined ? parsed.data.email?.trim() || null : existing.email;

    const channels = validatedChannels(nextPhone, nextEmail, parsed.data.preferredChannel ?? existing.preferredChannel);

    const updated = await this.prisma.externalContact.update({
      where: { id: existing.id, tenantId: ctx.tenantId, projectId: existing.projectId },
      data: {
        projectId: nextProjectId,
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.company !== undefined
          ? { company: parsed.data.company?.trim() || null }
          : {}),
        ...(parsed.data.contactType !== undefined
          ? { contactType: parsed.data.contactType }
          : {}),
        ...(parsed.data.specialty !== undefined
          ? { specialty: parsed.data.specialty?.trim() || null }
          : {}),
        ...(parsed.data.roleLabel !== undefined
          ? { roleLabel: parsed.data.roleLabel?.trim() || null }
          : {}),
        ...channels,
        ...(parsed.data.slaMinutes !== undefined
          ? { slaMinutes: parsed.data.slaMinutes }
          : {}),
        ...(parsed.data.erpSupplierMatch !== undefined
          ? { erpSupplierMatch: parsed.data.erpSupplierMatch?.trim() || null }
          : {}),
        ...(parsed.data.agentNotes !== undefined
          ? { agentNotes: parsed.data.agentNotes?.trim() || null }
          : {}),
        ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
      },
    });

    await this.governance
      ?.appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: updated.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'DIR',
        action: 'EXTERNAL_CONTACT_UPDATED',
        payload: { contactId: updated.id, name: updated.name },
      })
      .catch(() => null);

    return updated;
  }

  async remove(ctx: AuthUserContext, id: string) {
    const existing = await this.prisma.externalContact.findFirst({
      where: { id, tenantId: ctx.tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Contacto no encontrado.');
    }

    this.ensureCanWriteContact(ctx, existing.projectId);

    await this.prisma.externalContact.update({
      where: { id: existing.id, tenantId: ctx.tenantId, projectId: existing.projectId },
      data: { isActive: false },
    });

    await this.governance
      ?.appendAuditEntry(this.prisma, {
        tenantId: ctx.tenantId,
        projectId: existing.projectId,
        actorUserId: ctx.userId,
        actorEmail: ctx.email,
        folioPrefix: 'DIR',
        action: 'EXTERNAL_CONTACT_REMOVED',
        payload: { contactId: existing.id, name: existing.name },
      })
      .catch(() => null);

    return { ok: true };
  }

  async resolveBestExternalContact(params: {
    tenantId: string;
    projectId?: string | null;
    contactId?: string | null;
    supplierName?: string | null;
    materialName?: string | null;
    contactType?: string | null;
    byTypeOnly?: boolean;
  }) {
    const contacts = await this.prisma.externalContact.findMany({
      where: {
        tenantId: params.tenantId,
        isActive: true,
        ...(params.projectId
          ? { OR: [{ projectId: params.projectId }, { projectId: null }] }
          : { projectId: null }),
        ...(params.contactId ? { id: params.contactId }
          : params.contactType ? { contactType: params.contactType } : {}),
      },
      orderBy: [{ projectId: 'desc' }, { createdAt: 'asc' }],
    });

    // Never substitute a different person for an explicit request. Do not guess
    // when two people are equally qualified for an automatic match.
    const usable = (contact?: typeof contacts[number]) => {
      if (!contact) return null;
      const { phone, email, phoneError, emailError } = contactChannels({ phone: contact.phone, email: contact.email });
      return phoneError || emailError ? null : { ...contact, phone, email };
    };
    if (params.contactId) {
      const chosen = contacts.find(c => c.id === params.contactId);
      if (params.supplierName && companyKey(chosen?.erpSupplierMatch || chosen?.company) !== companyKey(params.supplierName)) return null;
      return usable(chosen);
    }
    const unique = (rows: typeof contacts) => {
      const local = rows.filter(c => c.projectId === params.projectId);
      const candidates = local.length ? local : rows;
      return candidates.length === 1 ? usable(candidates[0]) : null;
    };
    if (params.byTypeOnly) return params.contactType ? unique(contacts) : null;
    const supplier = companyKey(params.supplierName);
    if (supplier) {
      return unique(contacts.filter(c => companyKey(c.erpSupplierMatch || c.company) === supplier));
    }
    const material = normText(params.materialName);
    if (material.length < 4) return null;
    return unique(contacts.filter(c =>
      normText(c.specialty).split(/[,;]+/).some(term => {
        const key = term.trim();
        return key.length >= 4 && (material.includes(key) || key.includes(material));
      }),
    ));
  }
}
