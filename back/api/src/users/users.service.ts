import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { validationError, onDuplicate } from '../common/validation';
import { ProjectRoles, TenantRoles } from '@destraba/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUserContext } from '../common/tenant-context';

const AssignmentsSchema = z.array(z.object({
  projectId: z.string().min(1),
  role: z.enum(ProjectRoles),
})).refine(
  rows => new Set(rows.map(row => row.projectId + ':' + row.role)).size === rows.length,
  'El mismo cargo no puede repetirse en una obra.',
);

const CreateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().email(),
  password: z.string().min(8),
  phone: z.string().optional(),
  tenantRole: z.enum(TenantRoles).default('MEMBER'),
  projectAssignments: AssignmentsSchema.default([]),
});

const UpdateRolesSchema = z.object({
  tenantRole: z.enum(TenantRoles).optional(),
  isActive: z.boolean().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  projectAssignments: AssignmentsSchema.optional(),
});

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async listByTenant(ctx: AuthUserContext) {
    const users = await this.prisma.user.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: 'asc' },
      include: {
        projectRoles: {
          include: { project: { select: { id: true, name: true, code: true } } },
        },
      },
    });

    return users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      phone: u.phone,
      tenantRole: u.tenantRole,
      isActive: u.isActive,
      createdAt: u.createdAt,
      projectRoles: u.projectRoles.map((r) => ({
        projectId: r.projectId,
        projectName: r.project.name,
        projectCode: r.project.code,
        role: r.role,
      })),
    }));
  }

  async create(ctx: AuthUserContext, input: unknown) {
    const parsed = CreateUserSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    if (parsed.data.tenantRole === 'TENANT_ADMIN' && ctx.tenantRole !== 'TENANT_ADMIN') {
      throw new ForbiddenException('Solo un administrador puede crear otro administrador.');
    }

    const email = parsed.data.email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) {
      throw new ConflictException('Ya existe un usuario con ese correo.');
    }

    // Validar que los proyectos asignados pertenecen al mismo tenant
    if (parsed.data.projectAssignments.length > 0) {
      const projectIds = [...new Set(parsed.data.projectAssignments.map((p) => p.projectId))];
      const ownedCount = await this.prisma.project.count({
        where: { tenantId: ctx.tenantId, id: { in: projectIds } },
      });
      if (ownedCount !== projectIds.length) {
        throw new BadRequestException('Una o más obras no pertenecen a tu constructora.');
      }
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          tenantId: ctx.tenantId,
          email,
          passwordHash,
          fullName: parsed.data.fullName,
          phone: parsed.data.phone,
          tenantRole: parsed.data.tenantRole,
        },
      });

      for (const assign of parsed.data.projectAssignments) {
        await tx.userProjectRole.create({
          data: {
            tenantId: ctx.tenantId,
            userId: user.id,
            projectId: assign.projectId,
            role: assign.role,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: ctx.tenantId,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          action: 'USER_CREATED',
          payloadJson: { targetEmail: user.email, tenantRole: user.tenantRole },
        },
      });

      return user;
    }).catch(onDuplicate('Ya existe un usuario con ese correo.'));

    return {
      id: created.id,
      email: created.email,
      fullName: created.fullName,
      phone: created.phone,
      tenantRole: created.tenantRole,
      isActive: created.isActive,
    };
  }

  async updateRoles(ctx: AuthUserContext, userId: string, input: unknown) {
    const parsed = UpdateRolesSchema.safeParse(input);
    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const target = await this.prisma.user.findFirst({
      where: { id: userId, tenantId: ctx.tenantId },
    });
    if (!target) {
      throw new NotFoundException('Usuario no encontrado en tu constructora.');
    }

    if (parsed.data.projectAssignments) {
      const projectIds = [...new Set(parsed.data.projectAssignments.map((p) => p.projectId))];
      if (projectIds.length > 0) {
        const ownedCount = await this.prisma.project.count({
          where: { tenantId: ctx.tenantId, id: { in: projectIds } },
        });
        if (ownedCount !== projectIds.length) {
          throw new BadRequestException('Una o más obras no pertenecen a tu constructora.');
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      if (
        parsed.data.tenantRole !== undefined ||
        parsed.data.isActive !== undefined ||
        parsed.data.phone !== undefined
      ) {
        await tx.user.update({
          where: { id: target.id },
          data: {
            ...(parsed.data.tenantRole !== undefined ? { tenantRole: parsed.data.tenantRole } : {}),
            ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
            ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone || null } : {}),
          },
        });
      }

      if (parsed.data.projectAssignments) {
        await tx.userProjectRole.deleteMany({
          where: { tenantId: ctx.tenantId, userId: target.id },
        });

        for (const assign of parsed.data.projectAssignments) {
          await tx.userProjectRole.create({
            data: {
              tenantId: ctx.tenantId,
              userId: target.id,
              projectId: assign.projectId,
              role: assign.role,
            },
          });
        }
      }

      await tx.auditLog.create({
        data: {
          tenantId: ctx.tenantId,
          actorUserId: ctx.userId,
          actorEmail: ctx.email,
          action: 'USER_ROLES_UPDATED',
          payloadJson: { targetUserId: target.id, changes: parsed.data },
        },
      });
    });

    return { ok: true };
  }
}
