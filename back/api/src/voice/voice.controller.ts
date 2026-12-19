import {
  All,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { VoiceService } from './voice.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';

@Controller('voice')
export class VoiceController {
  constructor(private readonly voiceService: VoiceService) {}

  @Get('status')
  @UseGuards(JwtAuthGuard)
  status() {
    return this.voiceService.getStatus();
  }

  @Post('mode')
  @UseGuards(JwtAuthGuard)
  setMode(@Body('mode') mode: 'real' | 'sim') {
    return this.voiceService.setTransportMode(mode === 'sim' ? 'sim' : 'real');
  }

  @Post('call')
  @UseGuards(JwtAuthGuard)
  createCall(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.voiceService.createOutboundCall(user, body);
  }

  @Post('calls/:id/hangup')
  @UseGuards(JwtAuthGuard)
  hangupCall(@Param('id') id: string) {
    return this.voiceService.hangupByContextId(id);
  }

  @All('incoming')
  @Header('Content-Type', 'text/xml; charset=utf-8')
  incoming(@Req() req: Request, @Query('contextId') contextId?: string) {
    return this.voiceService.buildIncomingTwiml(req.headers.host, contextId);
  }

  @All('twiml')
  @Header('Content-Type', 'text/xml; charset=utf-8')
  twiml(@Req() req: Request, @Query('contextId') contextId?: string) {
    return this.voiceService.buildIncomingTwiml(req.headers.host, contextId);
  }
}
