import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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

  @Post('templates')
  createTemplate(
    @CurrentUser() user: AuthUserContext,
    @Body() body: { name: string; keywords?: string[]; defaultExecutionMode?: ExecutionMode },
  ) {
    return this.lookaheadService.createTemplate(user, body);
  }

  @Patch('templates/:key')
  updateTemplate(
    @CurrentUser() user: AuthUserContext,
    @Param('key') key: string,
    @Body() body: { name?: string; keywords?: string[]; defaultExecutionMode?: ExecutionMode },
  ) {
    return this.lookaheadService.updateTemplate(user, key, body);
  }

  @Delete('templates/:key')
  deleteTemplate(@CurrentUser() user: AuthUserContext, @Param('key') key: string) {
    return this.lookaheadService.deleteTemplate(user, key);
  }

  @Post('templates/:key/items')
  addTemplateItem(
    @CurrentUser() user: AuthUserContext,
    @Param('key') key: string,
    @Body()
    body: {
      category: ConstraintCategory;
      title: string;
      detail?: string;
      materialQuery?: string;
      defaultQty?: number;
      unit?: string;
      recommendedAction?: UnblockActionType;
    },
  ) {
    return this.lookaheadService.addTemplateItem(user, key, body);
  }

  @Patch('templates/:key/items/:itemId')
  updateTemplateItem(
    @CurrentUser() user: AuthUserContext,
    @Param('key') key: string,
    @Param('itemId') itemId: string,
    @Body()
    body: Partial<{
      category: ConstraintCategory;
      title: string;
      detail: string;
      materialQuery: string;
      defaultQty: number;
      unit: string;
      recommendedAction: UnblockActionType;
    }>,
  ) {
    return this.lookaheadService.updateTemplateItem(user, key, itemId, body);
  }

  @Delete('templates/:key/items/:itemId')
  deleteTemplateItem(
    @CurrentUser() user: AuthUserContext,
    @Param('key') key: string,
    @Param('itemId') itemId: string,
  ) {
    return this.lookaheadService.deleteTemplateItem(user, key, itemId);
  }

  @Get('plans')
  listPlans(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
    @Query('buildingId') buildingId?: string,
  ) {
    return this.lookaheadService.listPlans(user, projectId, buildingId);
  }

  @Post('demo-bathroom')
  createBathroomDemo(
    @CurrentUser() user: AuthUserContext,
    @Body('projectId') projectId: string,
    @Body('buildingId') buildingId?: string,
    @Body('startDate') startDate?: string,
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra antes de cargar el plan.');
    }
    return this.lookaheadService.createBathroomDemoPlan(user, projectId, { buildingId, startDate });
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
  ) {
    if (!projectId) {
      throw new BadRequestException('Selecciona una obra antes de subir la planificación.');
    }
    return this.lookaheadService.uploadLookaheadPlan(user, projectId, file, { buildingId, startDate });
  }

  @Get('control')
  control(@CurrentUser() user: AuthUserContext, @Query('projectId') projectId: string,
    @Query('planId') planId: string, @Query('buildingId') buildingId?: string) {
    return this.lookaheadService.getControlSummary(user, { projectId, planId, buildingId });
  }

  @Post('plans/:planId/tasks/:taskId/automations')
  createAutomation(@CurrentUser() user: AuthUserContext, @Param('planId') planId: string,
    @Param('taskId') taskId: string, @Body() input: unknown) {
    return this.lookaheadService.createTaskAutomation(user, planId, taskId, input);
  }

  @Patch('plans/:planId/tasks/:taskId/automations/:id')
  editAutomation(@CurrentUser() user: AuthUserContext, @Param('planId') planId: string,
    @Param('taskId') taskId: string, @Param('id') id: string, @Body() input: unknown) {
    return this.lookaheadService.updateTaskAutomation(user, planId, taskId, id, input);
  }

  @Patch('plans/:planId/tasks/:taskId/completion')
  updateCompletion(@CurrentUser() user: AuthUserContext, @Param('planId') planId: string,
    @Param('taskId') taskId: string, @Body() input: unknown) {
    return this.lookaheadService.updateTaskCompletion(user, planId, taskId, input);
  }

  @Post('plans/:planId/activate')
  activate(@CurrentUser() user: AuthUserContext, @Param('planId') planId: string,
    @Body('transportMode') mode?: 'real' | 'sim') {
    return this.lookaheadService.activatePlan(user, planId, mode);
  }

  @Post('plans/:planId/checkin')
  checkin(@CurrentUser() user: AuthUserContext, @Param('planId') planId: string,
    @Body('week') week: number, @Body('transportMode') mode?: 'real' | 'sim') {
    return this.lookaheadService.triggerWeeklyCheckin(user, planId, week, mode);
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
    },
  ) {
    return this.lookaheadService.addManualConstraint(user, planId, taskId, body);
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
