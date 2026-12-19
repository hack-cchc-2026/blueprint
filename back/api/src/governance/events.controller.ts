import {
  Controller,
  Get,
  Body,
  Param,
  Post,
  Headers,
  Sse,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { sessionAllowed } from '../auth/demo-session';
import { HseAlertsService } from './hse-alerts.service';
import { Observable, concatMap, filter, takeUntil, timer } from 'rxjs';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeEventsService, type DomainStreamEvent } from './realtime-events.service';

@Controller('events')
export class EventsController {
  constructor(
    private readonly events: RealtimeEventsService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly hse: HseAlertsService,
  ) {}

  @Sse('stream')
  async stream(@Headers('authorization') authorization?: string): Promise<Observable<{ data: DomainStreamEvent }>> {
    const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1];
    if (!token) {
      throw new UnauthorizedException('Token requerido para suscribirse a eventos.');
    }
    let payload: { sub?: string; tenantId?: string; exp?: number };
    try {
      payload = await this.jwt.verifyAsync<{ sub?: string; tenantId?: string; exp?: number }>(token);
    } catch {
      throw new UnauthorizedException('Sesión inválida o expirada para SSE.');
    }
    if (!payload?.sub || !payload?.tenantId) {
      throw new UnauthorizedException('Token inválido.');
    }
    const access = async () => {
      const user = await this.prisma.user.findFirst({
        where: { id: payload.sub, tenantId: payload.tenantId, isActive: true, tenant: { status: 'ACTIVE' } },
        include: { membership: true, projectRoles: { where: { project: { status: 'ACTIVE' } } } },
      });
      if (!user?.membership || !sessionAllowed(user)) throw new UnauthorizedException();
      return { tenantRole: user.membership.role, projectRoles: user.projectRoles };
    };
    await access();
    if (!payload.exp) throw new UnauthorizedException();
    return this.events.streamForTenant(payload.tenantId).pipe(
      concatMap(async message => this.visible(await access(), message.data) ? message : null),
      filter((message): message is { data: DomainStreamEvent } => message !== null),
      takeUntil(timer(Math.max(0, payload.exp * 1000 - Date.now()))),
    );
  }

  private visible(user: Pick<AuthUserContext, 'tenantRole' | 'projectRoles'>, event: DomainStreamEvent) {
    return user.tenantRole !== 'MEMBER' || user.projectRoles.some(r => r.projectId === event.projectId);
  }

  @Get('hse')
  @UseGuards(JwtAuthGuard)
  recentHse(@CurrentUser() user: AuthUserContext) {
    return this.hse.list(user);
  }

  @Post('hse')
  @UseGuards(JwtAuthGuard)
  publishHse(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.hse.publish(user, body);
  }

  @Post('hse/:id/ack')
  @UseGuards(JwtAuthGuard)
  ackHse(@CurrentUser() user: AuthUserContext, @Param('id') id: string) {
    return this.hse.ack(user, id);
  }

  @Post('hse/:id/resolve')
  @UseGuards(JwtAuthGuard)
  resolveHse(@CurrentUser() user: AuthUserContext, @Param('id') id: string, @Body() body: unknown) {
    return this.hse.resolve(user, id, body);
  }
}
