// Run only in the isolated QA worker container. Fake the phone, keep real IPC and Redis.
'use strict';
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');
const { Queue, QueueEvents } = require('bullmq');
const { WA_QUEUES } = require('@destraba/shared');
const url = 'redis://redis:6379/9';
const clientId = id => 'supply_pilot_' + id.replaceAll('-', '');
const prefix = id => 'destraba:wa:piloto-obra:' + clientId(id);
const expires = new Date(Date.now()+120000).toISOString();

if (process.send) {
  let clients = 0;
  require('./worker-wa/dist/client').createClient = () => {
    assert.equal(++clients, 1);
    const client = Object.assign(new EventEmitter(), {
      info:{wid:{user:'56900000001'}},
      async initialize() { client.emit('ready'); },
      async getNumberId(to) { return {_serialized:to+'@c.us'}; },
      async sendMessage() { return {id:{_serialized:'test'},ack:2}; },
      async logout() { process.exit(5); },
      async destroy() { process.send('destroyed'); },
    });
    return client;
  };
  require('./worker-wa/dist/main');
} else {
  run().catch(error => { console.error(error); process.exit(1); });
}

async function run() {
  const a = randomUUID(), b = randomUUID();
  const redis = new (require('ioredis'))(url);
  const worker = fork(__filename, [], {env:{
    PATH:process.env.PATH, REDIS_URL:url, WA_DEFAULT_TENANT_SLUG:'piloto-obra',
    WA_CLIENT_ID:clientId(a), WA_PROFILE_ID:clientId(a), SUPPLY_PROJECT_ID:a,
    SUPPLY_PILOT_EXPIRES_AT:expires, HOSTED_PILOT:'true', SUPPLY_PILOT:'true',
    SUPPLY_WHATSAPP_SENDER:'+56900000001', SUPPLY_SKIP_FIELD:'true', SUPPLY_CHIEF_FOLLOWUP:'true',
    SUPPLY_WAREHOUSE_KEEPER_PHONE:'+56900000003', SUPPLY_SITE_CHIEF_PHONE:'+56900000004',
  }});
  let destroyed = false;
  worker.on('message', () => { destroyed = true; });
  async function ready(id) {
    for (let i=0;i<100;i++) {
      const state = JSON.parse(await redis.get(prefix(id)+':status'));
      if (state?.status === 'CONNECTED') return state.sessionId;
      await wait(100);
    }
    throw Error('Device did not connect');
  }
  async function send(id,sessionId,to='56900000003') {
    const config = {prefix:prefix(id),connection:{url}};
    const queue = new Queue(WA_QUEUES.OUTBOUND,config);
    const events = new QueueEvents(WA_QUEUES.OUTBOUND,config);
    try {
      await events.waitUntilReady();
      const job = await queue.add('test',{projectId:id,sessionId,to,supplyStepId:randomUUID(),
        ...(to.endsWith('4') ? {supplyReference:'#D12345678',
          message:'👋 Hola Claudio, soy el asistente de Dextraba.\n\n*📋 Decisión de jefatura · Obra*\n\n¿Qué decisión registramos?'}
          : {message:'👋 Hola Pancho, soy el asistente de Dextraba.\n\n*Obra*\nMensaje de prueba.'})});
      return await job.waitUntilFinished(events,5000);
    } finally {
      await Promise.all([queue.close(),events.close()]);
    }
  }
  try {
    const first = await ready(a);
    await assert.rejects(send(a,first,'56900000002'),/fuera del piloto/);
    assert.ok((await send(a,first)).delivered);
    worker.send('pause-round');
    await wait(100);
    await assert.rejects(send(a,first),/fuera del piloto/);
    worker.send({type:'new-round',projectId:b,expires});
    const second = await ready(b);
    assert.notEqual(first,second);
    assert.equal(await redis.get(prefix(a)+':status'),null);
    await assert.rejects(send(b,first),/sesión de WhatsApp/);
    assert.ok((await send(b,second,'56900000004')).delivered);
    assert.equal(destroyed,false);
  } finally {
    redis.disconnect();
    const exit = once(worker,'exit');
    worker.kill('SIGTERM');
    assert.equal((await exit)[0],0);
  }
  assert.ok(destroyed);
  console.log('PASS one client, two isolated queues, idle and stale sends rejected, no logout');
}
