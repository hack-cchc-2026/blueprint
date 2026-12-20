import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import type { Request } from 'express';
import type { AuthUserContext } from '../common/tenant-context';

export interface BackofficeActor {
  mode: 'BACKOFFICE_KEY' | 'TENANT_ADMIN';
  tenantId?: string;
  userId?: string;
  email: string;
}

export type BackofficeRequest = Request & { user?: AuthUserContext; backofficeActor?: BackofficeActor };

export function getBackofficeKey(): string {
  return process.env.BACKOFFICE_KEY?.trim() || '';
}

@Injectable()
export class BackofficeGuard implements CanActivate {
  constructor(private readonly session: JwtAuthGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<BackofficeRequest>();

    // 1. Internal backoffice key header (for Destraba SaaS onboarding team)
    const rawKey = req.headers['x-backoffice-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (key?.trim() && key.trim() === getBackofficeKey()) {
      req.backofficeActor = {
        mode: 'BACKOFFICE_KEY',
        email: 'backoffice@destraba.cl',
      };
      return true;
    }

    // Share session validity, account status and current membership checks with the API.
    await this.session.canActivate(context);
    const user = req.user;
    if (user?.tenantRole === 'TENANT_ADMIN') {
      req.backofficeActor = {
        mode: 'TENANT_ADMIN',
        tenantId: user.tenantId,
        userId: user.userId,
        email: user.email,
      };
      return true;
    }

    throw new UnauthorizedException(
      'Acceso restringido al Backoffice de Destraba. Ingresa la clave interna o inicia sesión como Administrador.',
    );
  }
}
