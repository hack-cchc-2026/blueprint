'use strict';
const { randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const migrate = promisify(require('node:child_process').execFile);
const { PrismaClient } = require('@prisma/client');
const { pilotDatabase, fixtureOptions } = require('../qa/private-supply-setup.cjs');
const { provision } = require('./portal.cjs');

// The original isolated database is the durable index. Never use a project ID,
// database name, contact, or expiration supplied by the browser to prepare a run.
async function openRounds(base) {
  const isolated = base.SUPPLY_ISOLATE_RUN === 'true';
  const seed = { id: base.SUPPLY_PROJECT_ID, expires: base.SUPPLY_PILOT_EXPIRES_AT };
  const profile = isolated ? pilotDatabase(base) : undefined;
  const admin = new PrismaClient({ datasourceUrl: base.DATABASE_URL });
  async function provisionDatabase(round, fresh = false) {
    const settings = {
      ...base,
      SUPPLY_PROJECT_ID: round.id,
      SUPPLY_PILOT_EXPIRES_AT: new Date(round.expires).toISOString(),
    };
    const name = pilotDatabase(settings);
    const url = new URL(base.DATABASE_URL);
    url.pathname = '/' + name;
    settings.DATABASE_URL = url.href;
    if (isolated) {
      settings.WA_CLIENT_ID = name;
      settings.WA_PROFILE_ID = profile;
    }
    const cfg = fixtureOptions(settings);
    const rows = await admin.$queryRaw`SELECT 1 FROM pg_database WHERE datname=${name}`;
    if (fresh && rows.length) throw Error('Existing database');
    if (!rows.length) {
      if (!fresh && round.id !== seed.id) throw Error('Missing round database');
      // This identifier is generated and strictly validated by pilotDatabase.
      await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"');
    }
    await migrate('npm', ['run', 'db:migrate'], { env: settings, timeout: 60000 });
    if (fresh) {
      const db = new PrismaClient({ datasourceUrl: settings.DATABASE_URL });
      try {
        await provision(db, { ...cfg, projectId: round.id });
      } finally {
        await db.$disconnect();
      }
    }
    return settings;
  }
  const first = await provisionDatabase(seed);
  if (!isolated) return { settings: first, close: () => admin.$disconnect() };
  const index = new PrismaClient({ datasourceUrl: first.DATABASE_URL });
  await index.$executeRaw`CREATE TABLE IF NOT EXISTS "PilotCurrent" (
    singleton boolean PRIMARY KEY DEFAULT TRUE CHECK(singleton), id text UNIQUE NOT NULL, expires timestamptz NOT NULL)`;
  await index.$executeRaw`CREATE TABLE IF NOT EXISTS "PilotArchive" (
    id text PRIMARY KEY, closed_at timestamptz DEFAULT now(), snapshot jsonb NOT NULL)`;
  await index.$executeRaw`INSERT INTO "PilotCurrent"(id,expires) VALUES (${seed.id},${new Date(seed.expires)}) ON CONFLICT DO NOTHING`;
  const [current] = await index.$queryRaw`SELECT id,expires FROM "PilotCurrent"`;
  const settings = current.id === seed.id ? first : await provisionDatabase(current);
  const [prior] = await index.$queryRaw`SELECT id FROM "PilotArchive" ORDER BY closed_at DESC LIMIT 1`;
  return {
    settings,
    hasPrevious: !!prior,
    async previous() {
      const [row] = await index.$queryRaw`SELECT snapshot FROM "PilotArchive" ORDER BY closed_at DESC LIMIT 1`;
      return row?.snapshot;
    },
    async reset(expected, snapshot) {
      const next = { id: randomUUID(), expires: new Date(Date.now() + 3600000) };
      // Serialize all replicas with a compare-and-swap on the active run.
      // Commit only after migrations and fixture creation have succeeded.
      const configured = await index.$transaction(
        async (tx) => {
          const won =
            await tx.$executeRaw`UPDATE "PilotCurrent" SET id=${next.id},expires=${next.expires} WHERE id=${expected}`;
          if (!won) throw Error('Stale round');
          const prepared = await provisionDatabase(next, true);
          if (snapshot)
            await tx.$executeRaw`INSERT INTO "PilotArchive"(id,snapshot) VALUES (${expected},${JSON.stringify(snapshot)}::jsonb)`;
          return prepared;
        },
        { timeout: 135000 },
      );
      this.hasPrevious ||= !!snapshot;
      this.settings = configured;
    },
    async close() {
      await Promise.all([index.$disconnect(), admin.$disconnect()]);
    },
  };
}
module.exports = { openRounds };
