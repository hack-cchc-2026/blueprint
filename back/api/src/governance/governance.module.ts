import { HseAlertsService } from './hse-alerts.service';
import { Global, Module } from '@nestjs/common';
import { GovernanceService } from './governance.service';
import { RealtimeEventsService } from './realtime-events.service';
import { EventsController } from './events.controller';

@Global()
@Module({
  controllers: [EventsController],
  providers: [GovernanceService, RealtimeEventsService, HseAlertsService],
  exports: [GovernanceService, RealtimeEventsService, HseAlertsService],
})
export class GovernanceModule {}
