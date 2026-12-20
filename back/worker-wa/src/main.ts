import 'dotenv/config';
import path from 'node:path';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { createClient } from './client';
import { getWaConfig, WA_QUEUES, type WaInboundJob, type WaOutboundJob } from '@destraba/shared';
import { WhatsappSession } from './session';

const { clientId, tenantSlug, redisUrl, prefix, statusKey } = getWaConfig();
// The authenticated device can outlive a demo. Redis queues and response
// windows always use the distinct run identifiers, never this profile ID.
const profile = process.env.HOSTED_PILOT === 'true' && /^supply_pilot_[0-9a-f]{32}$/.test(process.env.WA_PROFILE_ID ?? '')
  ? process.env.WA_PROFILE_ID! : clientId;
const authPath = path.resolve(process.env.WA_AUTH_PATH || '.wwebjs_auth', tenantSlug);

async function bootstrap() {
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, commandTimeout: 3000 });
  const inboundQueue = new Queue<WaInboundJob>(WA_QUEUES.INBOUND, {
    prefix,
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: true,
      removeOnFail: { age: 86400, count: 500 },
    },
  });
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
  const outboundWorker = new Worker<WaOutboundJob>(
    WA_QUEUES.OUTBOUND,
    job => session.send(job.data),
    { prefix, connection: { url: redisUrl }, maxStalledCount: 0 },
  );
  const logError = (err: Error) => console.error('[worker-wa] Redis:', err.message);
  redis.on('error', logError);
  inboundQueue.on('error', logError);
  outboundWorker.on('error', logError);
  outboundWorker.on('failed', (job, err) => {
    console.error(`[worker-wa] Falló envío saliente (${job?.id}): ${err.message}`);
  });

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
