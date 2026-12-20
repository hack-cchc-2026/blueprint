import { DecisionOutbox } from './decision-outbox';
import { FollowUpService } from './follow-up.service';
import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProjectGuard } from '../auth/project.guard';
import { ErpModule } from '../integrations/erp/erp.module';
import { VoiceModule } from '../voice/voice.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { LookaheadController } from './lookahead.controller';
import { LookaheadService } from './lookahead.service';
import { PlanRepository } from './plan-repository';
import { PlanningApiController } from './planning-api.controller';
import { PlanningApiService } from './planning-api.service';
import { WeeklyPlanningController } from './weekly-planning.controller';
import { WeeklyPlanningService } from './weekly-planning.service';

@Module({
  imports: [AiModule, ErpModule, VoiceModule, WhatsappModule],
  controllers: [WeeklyPlanningController, PlanningApiController, LookaheadController],
  providers: [
    DecisionOutbox,
    PlanRepository,
    FollowUpService,
    ProjectGuard,
    WeeklyPlanningService,
    PlanningApiService,
    LookaheadService,
  ],
  exports: [WeeklyPlanningService, PlanningApiService, LookaheadService],
})
export class WeeklyPlanningModule {}
