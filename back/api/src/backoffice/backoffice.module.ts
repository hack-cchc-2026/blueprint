import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BackofficeController } from './backoffice.controller';
import { BackofficeService } from './backoffice.service';
import { BackofficeGuard } from './backoffice.guard';

@Module({
  imports: [AuthModule],
  controllers: [BackofficeController],
  providers: [BackofficeService, BackofficeGuard],
})
export class BackofficeModule {}
