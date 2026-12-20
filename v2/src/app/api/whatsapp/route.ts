import { NextResponse } from 'next/server';
import {
  disconnectWhatsAppClient,
  getWaStatus,
  sendLiveWhatsAppMessage,
  startWhatsAppClient,
} from '@/lib/whatsapp';

export async function GET() {
  return NextResponse.json(getWaStatus());
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: 'connect' | 'disconnect' | 'test';
    phone?: string;
    message?: string;
    contactName?: string;
  };

  if (body.action === 'connect') {
    const status = await startWhatsAppClient();
    return NextResponse.json(status);
  }

  if (body.action === 'disconnect') {
    const status = await disconnectWhatsAppClient();
    return NextResponse.json(status);
  }

  if (body.action === 'test' && body.phone && body.message) {
    const result = await sendLiveWhatsAppMessage(body.phone, body.message, body.contactName);
    return NextResponse.json({ ...result, status: getWaStatus() });
  }

  return NextResponse.json({ error: 'Acción no válida' }, { status: 400 });
}
