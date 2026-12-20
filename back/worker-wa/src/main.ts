import 'dotenv/config';
import path from 'node:path';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { createClient } from './client';
import { getWaConfig, WA_QUEUES, type WaInboundJob, type WaOutboundJob } from '@destraba/shared';
import { WhatsappSession } from './session';

const { clientId, tenantSlug, redisUrl } = getWaConfig();
// The authenticated device can outlive a demo. Redis queues and response
// windows always use the distinct run identifiers, never this profile ID.
const profile = process.env.HOSTED_PILOT === 'true' && /^supply_pilot_[0-9a-f]{32}$/.test(process.env.WA_PROFILE_ID ?? '')
  ? process.env.WA_PROFILE_ID! : clientId;
const authPath = path.resolve(process.env.WA_AUTH_PATH || '.wwebjs_auth', tenantSlug);

async function bootstrap() {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 3000 });
  let { prefix, statusKey } = getWaConfig();
  const logError = (err: Error) => console.error('[worker-wa] Redis:', err.message);
  redis.on('error', logError);
  const inbound = () => new Queue<WaInboundJob>(WA_QUEUES.INBOUND, {
    prefix,
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: { age: 86400, count: 500 },
    },
  }).on('error', logError);
  let inboundQueue = inbound();
  const session = new WhatsappSession(
    () => createClient(profile, authPath),
    state => redis.set(statusKey, JSON.stringify(state), 'EX', 30),
    data => inboundQueue.add('wa-message', {
      ...data,
      projectCode: process.env.WA_PROJECT_CODE?.trim() || undefined,
    }, {
      // WhatsApp IDs can contain ":" which is reserved by BullMQ.
      jobId: 'wa-' + Buffer.from(data.externalId).toString('base64url'),
    }),
    redis,
  );

  // Never replay a stalled outbound job whose provider result is unknown.
  const outbound = () => new Worker<WaOutboundJob>(
    WA_QUEUES.OUTBOUND,
    job => session.send(job.data),
    { prefix, connection: { url: redisUrl }, maxStalledCount: 0 },
  ).on('error', logError).on('failed', (job, err) => {
    console.error(`[worker-wa] Falló envío saliente (${job?.id}): ${err.message}`);
  });
  let outboundWorker = outbound();

  // Only the parent can switch queues. Keep Chromium and the device alive.
  if (process.env.HOSTED_PILOT === 'true') {
    let switching = false;
    process.on('message', async message => {
      if (message === 'pause-round') {
        session.pauseRound();
        return;
      }
      if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'new-round') return;
      try {
        if (switching || !('projectId' in message) || typeof message.projectId !== 'string' ||
            !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(message.projectId) ||
            message.projectId === process.env.SUPPLY_PROJECT_ID ||
            !('expires' in message) || typeof message.expires !== 'string') throw Error('Invalid round');
        switching = true;
        session.pauseRound();
        await Promise.all([outboundWorker.close(), inboundQueue.close()]);
        await redis.del(statusKey);
        process.env.SUPPLY_PROJECT_ID = message.projectId;
        process.env.SUPPLY_PILOT_EXPIRES_AT = message.expires;
        process.env.WA_CLIENT_ID = 'supply_pilot_' + message.projectId.replaceAll('-', '');
        process.env.WA_ROUND_IDLE = 'false';
        process.env.WA_PENDING_REPLIES = '';
        ({ prefix, statusKey } = getWaConfig());
        inboundQueue = inbound();
        await session.switchRound();
        outboundWorker = outbound();
        switching = false;
      } catch {
        console.error('[worker-wa] No se pudo cambiar de ronda.');
        await shutdown();
      }
    });
  }

  const shutdown = async () => {
    const timeout = setTimeout(() => process.exit(1), 8000);
    timeout.unref();
    await Promise.allSettled([session.stop(), outboundWorker.close(), inboundQueue.close()]);
    redis.disconnect();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  await session.start();
}

bootstrap().catch((err) => {
  console.error('[worker-wa] Error fatal:', err);
  process.exit(1);
});
