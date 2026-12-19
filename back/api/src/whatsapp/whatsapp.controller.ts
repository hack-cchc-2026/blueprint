import { Body, Controller, Get, Header, Param, Post, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { WhatsappService } from './whatsapp.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUserContext } from '../common/tenant-context';

@Controller('whatsapp')
@UseGuards(JwtAuthGuard)
export class WhatsappController {
  constructor(private readonly whatsappService: WhatsappService) {}

  @Get('status')
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() user: AuthUserContext) {
    return this.whatsappService.getStatus(user);
  }

  @Post('mode')
  setMode(@Body('mode') mode: 'real' | 'sim') {
    return this.whatsappService.setTransportMode(mode === 'sim' ? 'sim' : 'real');
  }

  @Post('send')
  send(@CurrentUser() user: AuthUserContext, @Body() body: unknown) {
    return this.whatsappService.sendMessage(user, body);
  }

  @Get('send/:jobId')
  @Header('Cache-Control', 'no-store')
  sendStatus(@CurrentUser() user: AuthUserContext, @Param('jobId') jobId: string) {
    return this.whatsappService.getSendStatus(user, jobId);
  }

  @Get('messages')
  @Header('Cache-Control', 'no-store')
  messages(@CurrentUser() user: AuthUserContext) {
    return this.whatsappService.listMessages(user);
  }

  @Get('messages/:eventId/media')
  async media(
    @CurrentUser() user: AuthUserContext,
    @Param('eventId') eventId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.whatsappService.getMediaFile(user, eventId);
    const safeName = file.filename.replace(/["\\\r\n]/g, '_');
    res.setHeader('Content-Type', file.mimetype);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.buffer);
  }
}
