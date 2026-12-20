import {
  All,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { VoiceService } from './voice.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, RequireTenantRoles } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';

@Controller('voice')
export class VoiceController {
  constructor(private readonly voiceService: VoiceService) {}

  @Get('status')
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() user: AuthUserContext, @Headers('x-voice-trial-key') key?: string) {
    return this.voiceService.getStatus(user, key);
  }

  @Post('mode')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @RequireTenantRoles('TENANT_ADMIN')
  setMode(@CurrentUser() user: AuthUserContext, @Body('mode') mode: unknown) {
    return this.voiceService.setTransportMode(user.tenantId, mode);
  }

  @Post('call')
  @UseGuards(JwtAuthGuard)
  createCall(@CurrentUser() user: AuthUserContext, @Body() body: unknown, @Headers('x-voice-trial-key') trialKey?: string) {
    return this.voiceService.createOutboundCall(user, body, { trialKey });
  }

  @Post('calls/:id/hangup')
  @UseGuards(JwtAuthGuard)
  hangupCall(@CurrentUser() user: AuthUserContext, @Param('id') id: string, @Headers('x-voice-trial-key') key?: string) {
    return this.voiceService.hangupByContextId(user, id, key);
  }

  @Post('callback')
  @HttpCode(204)
  callback(@Req() req: Request, @Query('contextId') contextId?: string) {
    if (!this.voiceService.verifyTwilioWebhook(req)) {
      throw new ForbiddenException('Firma de webhook Twilio inválida.');
    }
    return this.voiceService.acceptStatus(req.body, contextId);
  }

  @All('incoming')
  @Header('Content-Type', 'text/xml; charset=utf-8')
  incoming(@Req() req: Request, @Query('contextId') contextId?: string) {
    if (!this.voiceService.verifyTwilioWebhook(req)) {
      throw new ForbiddenException('Firma de webhook Twilio inválida.');
    }
    return this.voiceService.acceptWebhook(req, contextId);
  }

  @All('twiml')
  @Header('Content-Type', 'text/xml; charset=utf-8')
  twiml(@Req() req: Request, @Query('contextId') contextId?: string) {
    if (!this.voiceService.verifyTwilioWebhook(req)) {
      throw new ForbiddenException('Firma de webhook Twilio inválida.');
    }
    return this.voiceService.acceptWebhook(req, contextId);
  }
}
