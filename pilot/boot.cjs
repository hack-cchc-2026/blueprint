'use strict';
require('reflect-metadata');
const { spawn } = require('node:child_process');
const { openRounds } = require('./rounds.cjs');
const env = process.env;

async function boot() {
  if (
    env.NODE_ENV !== 'production' ||
    env.AUTO_SEED_DEMO !== 'false' ||
    env.SUPPLY_PILOT !== 'true' ||
    env.VOICE_TRANSPORT !== 'real' ||
    env.WA_TRANSPORT !== 'real' ||
    env.EMAIL_TRANSPORT !== 'sim' ||
    !/^[a-f0-9]{64}$/.test(env.PILOT_OPERATOR_KEY) ||
    !env.SUPPLY_PROJECT_ID ||
    !Number.isFinite(Date.parse(env.SUPPLY_PILOT_EXPIRES_AT)) ||
    env.WA_DEFAULT_TENANT_SLUG !== 'piloto-obra'
  )
    throw Error('Config');
  const database = new URL(env.DATABASE_URL);
  const redis = new URL(env.REDIS_URL);
  if (database.searchParams.has('options') || database.searchParams.has('schema')) throw Error('Schema');
  env.HOSTED_PILOT = 'true';
  redis.pathname = '/9';
  env.REDIS_URL = redis.href;
  const rounds = await openRounds({ ...env });
  let shuttingDown = false;
  let dispose;
  async function launch() {
    delete env.SUPPLY_RULE_ID;
    delete env.SUPPLY_CONSTRAINT_ID;
    Object.assign(env, rounds.settings);
    const { NestFactory } = require('@nestjs/core');
    const { AppModule } = require('../api/dist/app.module');
    const { attachVoiceMediaStreamServer } = require('../api/dist/voice/voice-realtime.bridge');
    const app = await NestFactory.create(AppModule, { logger: ['warn', 'error'] });
    app.setGlobalPrefix('api/v1');
    let worker, stopped;
    const stop = () => {
      if (!worker || stopped) return stopped;
      stopped = new Promise((resolve) => {
        if (worker.exitCode != null || worker.signalCode != null) return resolve();
        worker.once('exit', resolve);
        const result = worker.kill('SIGTERM');
        if (result?.then) result.then(resolve, resolve);
      });
      return stopped;
    };
    const reload = async () => {
      await dispose();
      if (!shuttingDown) await launch();
    };
    const portal = await require('./portal.cjs').attach(app, stop, rounds, () => reload().catch(fail));
    dispose = async () => {
      portal.dispose();
      await stop();
      await app.close();
    };
    attachVoiceMediaStreamServer(app);
    await app.listen(Number(env.PORT), '0.0.0.0');
    if (portal.active) {
      const workerEnv = Object.fromEntries(
        Object.entries(env).filter(([k]) =>
          /^(PATH|HOME|NODE_ENV|HOSTED_PILOT|REDIS_URL|PUPPETEER_.*|WA_.*|SUPPLY_(CHIEF_FOLLOWUP|PILOT|PILOT_EXPIRES_AT|WHATSAPP_SENDER|PROJECT_ID|.*_PHONE))$/.test(
            k,
          ),
        ),
      );
      worker = spawn(process.execPath, ['worker-wa/dist/main.js'], { stdio: 'inherit', env: workerEnv });
      worker.once('exit', () => console.log('Worker finalizado.'));
    }
    console.log('Piloto preparado.');
  }
  process.once('SIGTERM', async () => {
    shuttingDown = true;
    await dispose?.();
    await rounds.close();
    process.exit(0);
  });
  await launch();
}
function fail(error) {
  console.error(
    'No se pudo iniciar el piloto',
    error.name,
    error.code,
    error.stack?.split('\n').find((l) => l.includes('at ') && l.includes('/pilot/')),
  );
  process.exit(1);
}
boot().catch(fail);
