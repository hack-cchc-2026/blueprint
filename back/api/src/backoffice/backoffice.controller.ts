import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { BackofficeGuard, type BackofficeRequest } from './backoffice.guard';
import { BackofficeService } from './backoffice.service';

@Controller('backoffice')
@UseGuards(BackofficeGuard)
export class BackofficeController {
  constructor(private readonly backoffice: BackofficeService) {}

  @Get('tenants')
  listTenants(@Req() req: BackofficeRequest) {
    return this.backoffice.listTenants(req.backofficeActor!);
  }

  @Post('erp/test')
  testErp(@Body() body: unknown) {
    return this.backoffice.testErpConnection(body);
  }

  @Post('onboarding')
  @UseInterceptors(
    FileInterceptor('ganttFile', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  onboardCompany(
    @Req() req: BackofficeRequest,
    @Body() body: Record<string, unknown>,
    @UploadedFile() ganttFile?: Express.Multer.File,
  ) {
    let payload: unknown = body;
    if (typeof body?.payload === 'string') {
      try {
        payload = JSON.parse(body.payload);
      } catch {
        throw new BadRequestException('El payload JSON del onboarding es inválido.');
      }
    }
    return this.backoffice.onboardCompany(req.backofficeActor!, payload, ganttFile);
  }

  @Put('tenants/:tenantId/projects/:projectId/erp')
  configureProjectErp(
    @Req() req: BackofficeRequest,
    @Param('tenantId') tenantId: string,
    @Param('projectId') projectId: string,
    @Body() body: { erpConfig: unknown },
  ) {
    return this.backoffice.configureProjectErp(
      req.backofficeActor!,
      tenantId,
      projectId,
      body?.erpConfig ?? null,
    );
  }

  @Post('tenants/:tenantId/projects/:projectId/gantt')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  uploadGantt(
    @Req() req: BackofficeRequest,
    @Param('tenantId') tenantId: string,
    @Param('projectId') projectId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.backoffice.uploadProjectGantt(
      req.backofficeActor!,
      tenantId,
      projectId,
      file,
    );
  }

  @Post('tenants/:tenantId/vector/sync')
  syncVector(
    @Req() req: BackofficeRequest,
    @Param('tenantId') tenantId: string,
    @Body() body?: { projectId?: string },
  ) {
    return this.backoffice.syncTenantVector(
      req.backofficeActor!,
      tenantId,
      body?.projectId,
    );
  }
}
