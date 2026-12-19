import { Module } from '@nestjs/common';
import { VoiceModule } from '../voice/voice.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { WeeklyPlanningController } from './weekly-planning.controller';
import { WeeklyPlanningService } from './weekly-planning.service';

@Module({
  imports: [VoiceModule, WhatsappModule],
  controllers: [WeeklyPlanningController],
  providers: [WeeklyPlanningService],
  exports: [WeeklyPlanningService],
})
export class WeeklyPlanningModule {}
