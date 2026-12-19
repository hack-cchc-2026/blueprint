import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AiService } from './ai.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Get('status')
  status() {
    return this.aiService.getStatus();
  }

  @Post('ask')
  ask(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.aiService.ask(user, body);
  }

  @Post('automation-draft')
  draftAutomation(@Body() body: unknown) {
    return this.aiService.draftAutomation(body);
  }

  @Post('plan')
  plan(@Body() body: unknown) {
    return this.aiService.plan(body);
  }

  @Post('classify')
  classify(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.aiService.classify(user, body);
  }
}
