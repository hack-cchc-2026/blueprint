import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { OmnichannelModule } from './omnichannel/omnichannel.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { ProjectsModule } from './projects/projects.module';
import { AiModule } from './ai/ai.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { VoiceModule } from './voice/voice.module';
import { WeeklyPlanningModule } from './planning/weekly-planning.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    PrismaModule,
    OmnichannelModule,
    AuthModule,
    UsersModule,
    ProjectsModule,
    AiModule,
    WhatsappModule,
    VoiceModule,
    WeeklyPlanningModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
