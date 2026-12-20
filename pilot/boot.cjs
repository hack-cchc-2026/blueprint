'use strict';
require('reflect-metadata');
const { execFileSync, spawn } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
const env = process.env;

async function boot() {
  if (env.NODE_ENV !== 'production' || env.AUTO_SEED_DEMO !== 'false' || env.SUPPLY_PILOT !== 'true' ||
      env.VOICE_TRANSPORT !== 'real' || env.WA_TRANSPORT !== 'real' || env.EMAIL_TRANSPORT !== 'sim' ||
      !/^[a-f0-9]{64}$/.test(env.PILOT_OPERATOR_KEY) || !env.SUPPLY_PROJECT_ID ||
      !Number.isFinite(Date.parse(env.SUPPLY_PILOT_EXPIRES_AT)) ||
      env.WA_DEFAULT_TENANT_SLUG !== 'piloto-obra') throw Error('Config');
  const database = new URL(env.DATABASE_URL);
  const redis = new URL(env.REDIS_URL);
  if (database.searchParams.has('options') || database.searchParams.has('schema')) throw Error('Schema');
  env.HOSTED_PILOT = 'true';
  const { fixtureOptions, pilotDatabase } = require('../qa/private-supply-setup.cjs');
  const name = pilotDatabase(env);
  if (env.SUPPLY_ISOLATE_RUN === 'true') env.WA_CLIENT_ID = name;
  const admin = new PrismaClient();
  try {
    const rows = await admin.$queryRaw`SELECT 1 FROM pg_database WHERE datname=${name}`;
    // PostgreSQL does not bind identifiers. Only use the generated pilot name.
    if (!rows.length) await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"');
  } finally {
    await admin.$disconnect();
  }
  database.pathname = '/' + name;
  redis.pathname = '/9';
  env.DATABASE_URL = database.href;
  env.REDIS_URL = redis.href;
  fixtureOptions(env);
  execFileSync('npm', ['run','db:migrate'], {stdio:'inherit'});

  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../api/dist/app.module');
  const { attachVoiceMediaStreamServer } = require('../api/dist/voice/voice-realtime.bridge');
  const app = await NestFactory.create(AppModule, {logger:['warn','error']});
  app.setGlobalPrefix('api/v1');
  let worker;
  const stop = () => worker?.kill('SIGTERM');
  const active = await require('./portal.cjs').attach(app, stop);
  attachVoiceMediaStreamServer(app);
  await app.listen(Number(env.PORT), '0.0.0.0');
  if (active) {
    const workerEnv = Object.fromEntries(Object.entries(env).filter(([k]) =>
      /^(PATH|HOME|NODE_ENV|HOSTED_PILOT|REDIS_URL|PUPPETEER_.*|WA_.*|SUPPLY_(CHIEF_FOLLOWUP|PILOT|PILOT_EXPIRES_AT|WHATSAPP_SENDER|PROJECT_ID|.*_PHONE))$/.test(k)));
    worker = spawn(process.execPath, ['worker-wa/dist/main.js'], {stdio:'inherit', env:workerEnv});
    worker.once('exit', () => console.log('Worker finalizado.'));
  }
  process.once('SIGTERM', async () => {
    stop();
    await app.close();
    process.exit(0);
  });
  console.log('Piloto preparado.');
}
boot().catch(error => {
  console.error('No se pudo iniciar el piloto', error.name, error.code, error.stack?.split('\n').find(l=>l.includes('at ') && l.includes('/pilot/')));
  process.exit(1);
});
