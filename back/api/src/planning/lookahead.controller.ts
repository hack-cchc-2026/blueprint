import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import {
  LookaheadService,
  type ConstraintCategory,
  type ExecutionMode,
  type TaskAutomationChannel,
  type TaskAutomationOwner,
  type TaskAutomationSchedule,
  type TaskCompletionStatus,
  type UnblockActionType,
} from './lookahead.service';

@Controller('planning/lookahead')
@UseGuards(JwtAuthGuard)
export class LookaheadController {
  constructor(private readonly lookaheadService: LookaheadService) {}

  @Get('templates')
  listTemplates(@CurrentUser() user: AuthUserContext) {
    return this.lookaheadService.listTemplates(user);
  }

  @Get('sample-csv')
  getSampleCsv(@Query('startDate') startDate?: string) {
    return this.lookaheadService.getSampleCsvContent(startDate);
  }

  @Get('directory')
  getDirectory(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra para consultar el directorio.');
    }
    return this.lookaheadService.getDirectory(user, projectId);
  }

  @Get('plans')
  listPlans(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
    @Query('buildingId') buildingId?: string,
  ) {
    return this.lookaheadService.listPlans(user, projectId, buildingId);
  }

  @Get('plans/:planId')
  getPlan(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
  ) {
    return this.lookaheadService.getPlanById(user, planId);
  }

  @Get('control')
  getControlSummary(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
    @Query('buildingId') buildingId?: string,
    @Query('planId') planId?: string,
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra para consultar seguimiento y control.');
    }
    return this.lookaheadService.getControlSummary(user, {
      projectId,
      buildingId,
      planId,
    });
  }

  @Post('demo-bathroom')
  createBathroomDemo(
    @CurrentUser() user: AuthUserContext,
    @Body()
    body: {
      projectId?: string;
      buildingId?: string;
      startDate?: string;
      endDate?: string;
      title?: string;
    },
  ) {
    if (!body?.projectId) {
      throw new BadRequestException('Selecciona una obra antes de cargar el plan.');
    }
    return this.lookaheadService.createBathroomDemoPlan(user, body.projectId, {
      buildingId: body.buildingId,
      startDate: body.startDate,
      endDate: body.endDate,
      title: body.title,
    });
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  uploadPlan(
    @CurrentUser() user: AuthUserContext,
    @UploadedFile() file: Express.Multer.File,
    @Body('projectId') projectId: string,
    @Body('buildingId') buildingId?: string,
    @Body('startDate') startDate?: string,
    @Body('endDate') endDate?: string,
    @Body('title') title?: string,
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra antes de subir la planificación.');
    }
    return this.lookaheadService.uploadLookaheadPlan(user, projectId, file, {
      buildingId,
      startDate,
      endDate,
      title,
    });
  }

  @Post('plans/:planId/activate')
  activatePlan(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
  ) {
    return this.lookaheadService.activatePlan(user, planId);
  }

  @Post('plans/:planId/weekly-checkin')
  triggerWeeklyCheckin(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Body('weekNumber') weekNumber?: number,
  ) {
    return this.lookaheadService.triggerWeeklyCheckin(
      user,
      planId,
      weekNumber ? Number(weekNumber) : undefined,
    );
  }

  @Patch('plans/:planId/tasks/:taskId/mode')
  updateTaskMode(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Body('executionMode') executionMode: ExecutionMode,
  ) {
    if (executionMode !== 'POR_LA_CASA' && executionMode !== 'SUBCONTRATISTA') {
      throw new BadRequestException('Modalidad inválida (POR_LA_CASA o SUBCONTRATISTA).');
    }
    return this.lookaheadService.updateTaskExecutionMode(
      user,
      planId,
      taskId,
      executionMode,
    );
  }

  @Patch('plans/:planId/tasks/:taskId/completion')
  updateTaskCompletion(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Body()
    body: {
      completionStatus: TaskCompletionStatus;
      delayReason?: string;
      moveToNextWeek?: boolean;
    },
  ) {
    if (!['PENDING', 'COMPLETED', 'DELAYED'].includes(body?.completionStatus)) {
      throw new BadRequestException('Estado de ejecución inválido.');
    }
    return this.lookaheadService.updateTaskCompletion(user, planId, taskId, body);
  }

  @Post('plans/:planId/tasks/:taskId/automations')
  createTaskAutomation(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Body()
    body: {
      constraintId?: string;
      name?: string;
      objectivePrompt?: string;
      channels?: TaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      expectedFields?: string[];
      executionOwner?: TaskAutomationOwner;
      generateWithAi?: boolean;
    },
  ) {
    return this.lookaheadService.createTaskAutomation(user, planId, taskId, body || {});
  }

  @Patch('plans/:planId/tasks/:taskId/automations/:autoId')
  updateTaskAutomation(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('autoId') autoId: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      enabled?: boolean;
      executionOwner?: TaskAutomationOwner;
      channels?: TaskAutomationChannel[];
      targetType?: 'ROLE' | 'CONTACT';
      targetRole?: string;
      targetContactId?: string;
      targetName?: string;
      targetRoleLabel?: string;
      targetPhone?: string;
      targetEmail?: string;
      objectivePrompt?: string;
      expectedFields?: string[];
      schedulePolicy?: TaskAutomationSchedule;
    },
  ) {
    return this.lookaheadService.updateTaskAutomation(
      user,
      planId,
      taskId,
      autoId,
      body || {},
    );
  }

  @Post('plans/:planId/tasks/:taskId/automations/:autoId/run')
  runTaskAutomation(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('autoId') autoId: string,
  ) {
    return this.lookaheadService.runSingleTaskAutomation(user, planId, taskId, autoId);
  }

  @Post('plans/:planId/tasks/:taskId/automations/:autoId/advance')
  advanceTaskAutomation(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('autoId') autoId: string,
    @Body()
    body: {
      action: 'SIMULATE_CONTACT_REPLY' | 'NO_ANSWER_NEXT_CHANNEL';
      replyText?: string;
    },
  ) {
    if (
      body?.action !== 'SIMULATE_CONTACT_REPLY' &&
      body?.action !== 'NO_ANSWER_NEXT_CHANNEL'
    ) {
      throw new BadRequestException('Acción de avance inválida.');
    }
    return this.lookaheadService.advanceTaskAutomation(user, planId, taskId, autoId, body);
  }

  @Post('plans/:planId/tasks/:taskId/suggest')
  regenerateSuggestions(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
  ) {
    return this.lookaheadService.regenerateAiSuggestions(user, planId, taskId);
  }

  @Post('plans/:planId/tasks/:taskId/constraints')
  addManualConstraint(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Body()
    body: {
      category: ConstraintCategory;
      title: string;
      detail?: string;
      materialQuery?: string;
      requiredQty?: number;
      unit?: string;
      saveToTemplate?: boolean;
      createAutomation?: boolean;
      generateAutomationWithAi?: boolean;
    },
  ) {
    return this.lookaheadService.addManualConstraint(user, planId, taskId, body);
  }

  @Post('plans/:planId/tasks/:taskId/constraints/:constraintId/resolve')
  resolveConstraint(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('constraintId') constraintId: string,
    @Body('released') released?: boolean,
  ) {
    return this.lookaheadService.resolveConstraint(
      user,
      planId,
      taskId,
      constraintId,
      released !== false,
    );
  }

  @Post('plans/:planId/tasks/:taskId/constraints/:constraintId/review')
  reviewConstraint(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('constraintId') constraintId: string,
    @Body() body: { decision: 'APPROVE' | 'REJECT'; saveToTemplate?: boolean },
  ) {
    if (body.decision !== 'APPROVE' && body.decision !== 'REJECT') {
      throw new BadRequestException('Decisión inválida (APPROVE o REJECT).');
    }
    return this.lookaheadService.reviewConstraint(
      user,
      planId,
      taskId,
      constraintId,
      body.decision,
      body.saveToTemplate !== false,
    );
  }

  @Post('plans/:planId/tasks/:taskId/constraints/:constraintId/unblock')
  triggerUnblock(
    @CurrentUser() user: AuthUserContext,
    @Param('planId') planId: string,
    @Param('taskId') taskId: string,
    @Param('constraintId') constraintId: string,
    @Body('action') action: UnblockActionType,
  ) {
    const allowed: UnblockActionType[] = [
      'VERIFY_ERP',
      'CALL_SUPPLIER',
      'WHATSAPP_SUBCONTRACTOR',
      'CALL_SUBCONTRACTOR',
      'CALL_FIELD_CHIEF',
      'WHATSAPP_FIELD_CHIEF',
      'MARK_RELEASED',
    ];
    if (!allowed.includes(action)) {
      throw new BadRequestException('Acción de destrabe no válida.');
    }
    return this.lookaheadService.triggerUnblockAction(
      user,
      planId,
      taskId,
      constraintId,
      action,
    );
  }
}
