import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SupplyMonitor } from './supply-monitor';
import { AutomationsService } from './automations.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';

@Controller('automations')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AutomationsController {
  constructor(private readonly automationsService: AutomationsService, private readonly supply: SupplyMonitor) {}

  @Get('catalog')
  getCatalog(@CurrentUser() user: AuthUserContext) {
    return this.automationsService.getCatalog(user);
  }

  @Get('supply/team')
  supplyTeam(@CurrentUser() user: AuthUserContext, @Query('projectId') projectId: string) {
    return this.automationsService.supplyTeam(user, projectId);
  }

  @Get('supply')
  supplyCases(@CurrentUser() user: AuthUserContext, @Query('projectId') projectId: string) {
    return this.supply.list(user, projectId);
  }

  @Post('supply/:id/action')
  changeSupply(@CurrentUser() user: AuthUserContext, @Param('id') id: string,
    @Body() body: {action?:string;reason?:string}) {
    return this.supply.action(user, id, body);
  }

  @Post('missions/:id/trial-call')
  trial(@CurrentUser() user: AuthUserContext, @Param('id') id: string, @Headers('x-voice-trial-key') key: string,
    @Body() body: unknown) {
    return this.supply.trial(user,id,key,body);
  }

  @Post('supply/:id/availability')
  availability(@CurrentUser() user: AuthUserContext, @Param('id') id: string,
    @Headers('x-voice-trial-key') key: string, @Body() body: unknown) {
    return this.supply.requestAvailability(user, id, key, body);
  }

  @Get()
  listRules(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
  ) {
    return this.automationsService.listRules(user, projectId);
  }

  @Post()
  createRule(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.automationsService.createRule(user, body);
  }

  @Patch(':id')
  updateRule(
    @CurrentUser() user: AuthUserContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.automationsService.updateRule(user, id, body);
  }

  @Delete(':id')
  deleteRule(@CurrentUser() user: AuthUserContext, @Param('id') id: string) {
    return this.automationsService.deleteRule(user, id);
  }

  @Post('preview')
  preview(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.automationsService.preview(user, body);
  }

  @Post(':id/run')
  runRule(
    @CurrentUser() user: AuthUserContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.automationsService.runRule(user, id, body);
  }

  @Get('runs')
  listRuns(
    @CurrentUser() user: AuthUserContext,
    @Query('ruleId') ruleId?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.automationsService.listRuns(user, { ruleId, projectId });
  }

  @Get('missions')
  listMissions(
    @CurrentUser() user: AuthUserContext,
    @Query('projectId') projectId?: string,
    @Query('status') status?: string,
  ) {
    return this.automationsService.listMissions(user, { projectId, status });
  }

  @Post('missions/:id/advance')
  advanceMission(
    @CurrentUser() user: AuthUserContext,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.automationsService.advanceMission(user, id, body);
  }
}
