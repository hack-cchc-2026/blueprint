import { NextResponse } from 'next/server';
import { getIntegrationStatus } from '@/lib/comms';
import { dbHealthCheck, listRecentAudits } from '@/lib/db';
import { fetchErpSnapshot } from '@/lib/erp';
import { getSchedulerStatus } from '@/lib/scheduler';
import { readState } from '@/lib/store';
import { getWaStatus } from '@/lib/whatsapp';

export async function GET() {
  const state = readState();
  const [db, erp, audits] = await Promise.all([
    dbHealthCheck(),
    fetchErpSnapshot(state.project.businessCenterId),
    listRecentAudits(15),
  ]);

  const wa = getWaStatus();
  const scheduler = getSchedulerStatus();
  const integrations = getIntegrationStatus();

  return NextResponse.json({
    status: 'ok',
    uptimeSec: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    database: db,
    erp: {
      online: erp.online,
      url: erp.erpUrl,
      productsCount: erp.products.length,
      purchaseOrdersCount: erp.purchaseOrders.length,
      error: erp.error || null,
    },
    whatsapp: {
      status: wa.status,
      connectedPhone: wa.connectedPhone,
    },
    integrations,
    scheduler,
    security: {
      requireAuth: process.env.REQUIRE_AUTH === 'true',
      requireTwilioSignature: process.env.REQUIRE_TWILIO_SIGNATURE === 'true',
    },
    recentAudits: audits,
  });
}
