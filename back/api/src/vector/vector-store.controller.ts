import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';
import { VectorStoreService } from './vector-store.service';

@Controller('vector')
@UseGuards(JwtAuthGuard)
export class VectorStoreController {
  constructor(private readonly vectorStore: VectorStoreService) {}

  @Get('stats')
  stats(@CurrentUser() user: AuthUserContext, @Query('projectId') projectId?: string) {
    return this.vectorStore.getStats(user.tenantId, projectId || undefined);
  }

  @Get('documents')
  documents(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
    @Query('sourceType') sourceType?: string,
    @Query('limit') limit?: string,
  ) {
    return this.vectorStore.listRecent(
      user.tenantId,
      projectId || undefined,
      sourceType || undefined,
      limit ? Number(limit) : 30,
    );
  }

  @Post('search')
  search(
    @CurrentUser() user: AuthUserContext,
    @Body()
    body: {
      query?: string;
      projectId?: string;
      sourceTypes?: string[];
      limit?: number;
    },
  ) {
    const query = (body?.query || '').trim();
    if (query.length < 2) {
      throw new BadRequestException('Escribe una consulta de al menos 2 caracteres.');
    }
    const isPortfolioRole =
      user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER';
    const allowedProjectIds = isPortfolioRole ? null : user.projectRoles.map((r) => r.projectId);

    return this.vectorStore.search({
      tenantId: user.tenantId,
      query,
      projectId: body.projectId || undefined,
      allowedProjectIds,
      sourceTypes: Array.isArray(body.sourceTypes) ? body.sourceTypes : undefined,
      limit: body.limit,
    });
  }

  @Post('sync')
  sync(
    @CurrentUser() user: AuthUserContext,
    @Body() body: { projectId?: string },
  ) {
    if (user.tenantRole !== 'TENANT_ADMIN' && user.tenantRole !== 'OPERATIONS_MANAGER') {
      throw new ForbiddenException('Solo administradores pueden reindexar la memoria vectorial.');
    }
    return this.vectorStore.syncTenant(user.tenantId, body?.projectId || undefined);
  }
}
