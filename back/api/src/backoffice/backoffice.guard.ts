import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';

export interface BackofficeActor {
  mode: 'BACKOFFICE_KEY' | 'TENANT_ADMIN';
  tenantId?: string;
  userId?: string;
  email: string;
}

export type BackofficeRequest = Request & { backofficeActor?: BackofficeActor };

export function getBackofficeKey(): string {
  return process.env.BACKOFFICE_KEY?.trim() || 'destraba-backoffice-2026';
}

@Injectable()
export class BackofficeGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BackofficeRequest>();

    // 1. Internal backoffice key header (for Destraba SaaS onboarding team)
    const rawKey = req.headers['x-backoffice-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (key && key.trim() === getBackofficeKey()) {
      req.backofficeActor = {
        mode: 'BACKOFFICE_KEY',
        email: 'backoffice@destraba.cl',
      };
      return true;
    }

    // 2. Authenticated TENANT_ADMIN via Bearer JWT
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      try {
        const payload = await this.jwtService.verifyAsync<{
          sub: string;
          tenantId: string;
          email: string;
          tenantRole: string;
        }>(token);
        const user = await this.prisma.user.findFirst({
          where: { id: payload.sub, tenantId: payload.tenantId, isActive: true },
          include: { membership: true, tenant: true },
        });
        if (
          user?.membership?.role === 'TENANT_ADMIN' &&
          user.tenant.status === 'ACTIVE'
        ) {
          req.backofficeActor = {
            mode: 'TENANT_ADMIN',
            tenantId: user.tenantId,
            userId: user.id,
            email: user.email,
          };
          return true;
        }
      } catch {
        // fall through to Unauthorized
      }
    }

    throw new UnauthorizedException(
      'Acceso restringido al Backoffice de Destraba. Ingresa la clave interna o inicia sesión como Administrador.',
    );
  }
}
