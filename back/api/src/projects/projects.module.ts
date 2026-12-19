import { Module } from '@nestjs/common';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { WarehouseService } from './warehouse.service';

@Module({
  imports: [WhatsappModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, WarehouseService],
})
export class ProjectsModule {}
