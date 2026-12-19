import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';
import { WeeklyPlanningService } from './weekly-planning.service';

@Controller('planning/weekly')
@UseGuards(JwtAuthGuard)
export class WeeklyPlanningController {
  constructor(private readonly weeklyService: WeeklyPlanningService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentUser() user: AuthUserContext,
    @UploadedFile() file: Express.Multer.File,
    @Body('projectId') projectId: string,
    @Body('autoDispatch') autoDispatch?: string,
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra antes de subir la planificación.');
    }
    return this.weeklyService.uploadWeeklyPlan(
      user,
      projectId,
      file,
      autoDispatch !== 'false',
    );
  }

  @Get('alerts')
  listAlerts(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
  ) {
    return this.weeklyService.listUploads(user, projectId);
  }

  @Post('alerts/:alertId/action')
  executeAction(
    @CurrentUser() user: AuthUserContext,
    @Param('alertId') alertId: string,
    @Body('action')
    action: 'call_warehouse' | 'whatsapp_manager' | 'call_manager' | 'approve' | 'dismiss',
  ) {
    if (
      !['call_warehouse', 'whatsapp_manager', 'call_manager', 'approve', 'dismiss'].includes(
        action,
      )
    ) {
      throw new BadRequestException('Acción de agente no válida.');
    }
    return this.weeklyService.executeAlertAction(user, alertId, action);
  }
}
