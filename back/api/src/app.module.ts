import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { VectorStoreModule } from './vector/vector-store.module';
import { GovernanceModule } from './governance/governance.module';
import { OmnichannelModule } from './omnichannel/omnichannel.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProjectsModule } from './projects/projects.module';
import { AiModule } from './ai/ai.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { VoiceModule } from './voice/voice.module';
import { WeeklyPlanningModule } from './planning/weekly-planning.module';
import { ContactsModule } from './contacts/contacts.module';
import { AutomationsModule } from './automations/automations.module';
import { BackofficeModule } from './backoffice/backoffice.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    PrismaModule,
    VectorStoreModule,
    GovernanceModule,
    OmnichannelModule,
    AuthModule,
    UsersModule,
    ProjectsModule,
    ContactsModule,
    AutomationsModule,
    BackofficeModule,
    AiModule,
    WhatsappModule,
    VoiceModule,
    WeeklyPlanningModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
