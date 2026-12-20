// Copy JSON on every read/write, so the tests cannot pass on in-memory mutations alone.
module.exports = function voicePrisma() {
  const rows = new Map();
  const matches = (row, where) => Object.entries(where).every(([key, value]) =>
    key === 'OR' || row[key] === value);
  const db = {
    tenant: { findFirst: async () => ({ id: 'one', name: 'QA' }) },
    project: { findFirst: async ({ where }) => where.id === 'missing' ? null : { name: 'Private' } },
    $transaction: async fn => fn(db),
    $queryRaw: async (_, id, tenantId) => [await db.voiceCall.findFirst({ where: { id, tenantId } })],
    voiceCall: {
      findFirst: async ({ where }) => structuredClone([...rows.values()].find(row => matches(row, where))),
      findMany: async ({ where }) => structuredClone([...rows.values()].reverse().filter(row => matches(row, where))),
      create: async ({ data }) => rows.set(data.id, structuredClone(data)),
      update: async ({ where, data }) => Object.assign(rows.get(where.id), structuredClone(data)),
    },
  };
  return db;
};
