import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BackofficeController } from './backoffice.controller';
import { BackofficeService } from './backoffice.service';
import { BackofficeGuard } from './backoffice.guard';

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'dev-insecure-secret-change-me',
    }),
  ],
  controllers: [BackofficeController],
  providers: [BackofficeService, BackofficeGuard],
})
export class BackofficeModule {}
