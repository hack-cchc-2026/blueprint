import { SupplyMonitor } from './supply-monitor';
import { Global, Module, forwardRef } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { GovernanceModule } from '../governance/governance.module';
import { VoiceModule } from '../voice/voice.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AutomationsController } from './automations.controller';
import { AutomationsService } from './automations.service';

@Global()
@Module({
  imports: [
    GovernanceModule,
    ContactsModule,
    forwardRef(() => VoiceModule),
    forwardRef(() => WhatsappModule),
  ],
  controllers: [AutomationsController],
  providers: [AutomationsService, SupplyMonitor],
  exports: [AutomationsService],
})
export class AutomationsModule {}
