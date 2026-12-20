import { ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { EventChannel, type Prisma } from '@destraba/database';
import { PrismaService } from '../prisma/prisma.service';
import { RoleSimulatorService } from './role-simulator.service';

export interface SendMissionEmailInput {
  tenantId: string;
  projectId?: string | null;
  toEmail: string;
  recipientName: string;
  subject: string;
  body: string;
  objective?: string;
  simulateReply?: boolean;
  forceSim?: boolean;
}

export interface SendMissionEmailResult {
  transport: 'resend' | 'sim';
  messageId: string;
  sentAt: string;
  simulatedReply?: {
    senderName: string;
    subject: string;
    body: string;
  };
}

@Injectable()
export class EmailChannelService {
  private readonly logger = new Logger(EmailChannelService.name);
  private readonly transportMode: 'real' | 'sim' = 'real';

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly roleSimulator?: RoleSimulatorService,
  ) {}

  get isRealConfigured(): boolean {
    return Boolean((process.env.RESEND_API_KEY || '').trim());
  }

  getStatus() {
    return {
      configured: this.isRealConfigured && process.env.NODE_ENV !== 'demo',
      transportMode: 'real' as const,
      provider: 'Resend HTTP API',
      fromAddress: process.env.EMAIL_FROM || 'Destraba Obras <onboarding@resend.dev>',
    };
  }

  async sendMissionEmail(input: SendMissionEmailInput): Promise<SendMissionEmailResult> {
    const sentAt = new Date().toISOString();
    let messageId = `mail_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let transport: 'resend' | 'sim' = 'resend';

    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const fromAddr = (process.env.EMAIL_FROM || 'Destraba Obras <onboarding@resend.dev>').trim();

    if (true) {
      if (process.env.NODE_ENV === 'demo') {
        throw new ForbiddenException('El correo real está restringido en la demo. Usa el simulador.');
      }
      if (!resendKey) throw new ServiceUnavailableException('Correo sin configurar.');
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromAddr, to: [input.toEmail], subject: input.subject, text: input.body }),
      });
      if (!res.ok) {
        this.logger.warn(`Resend rechazó la solicitud (HTTP ${res.status}).`);
        throw new ServiceUnavailableException('El proveedor rechazó el correo.');
      }
      const result = await res.json() as { id?: string };
      if (!result.id) throw new ServiceUnavailableException('Correo sin acuse del proveedor.');
      messageId = result.id;
      transport = 'resend';
    }

    await this.prisma.siteEvent
      .create({
        data: {
          tenantId: input.tenantId,
          projectId: input.projectId ?? null,
          channel: EventChannel.EMAIL,
          externalId: messageId,
          senderRef: fromAddr,
          senderName: 'Destraba (Correo saliente)',
          rawText: `Para: ${input.recipientName} <${input.toEmail}>\nAsunto: ${input.subject}\n\n${input.body}`,
          extractedJson: {
            direction: 'outbound',
            simulated: false,
            toEmail: input.toEmail,
            recipientName: input.recipientName,
            subject: input.subject,
            transport,
          } as Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    return {
      transport,
      messageId,
      sentAt,
    };
  }
}
