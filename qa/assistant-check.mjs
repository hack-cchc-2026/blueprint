// Real provider, opt in by running this entry point. No production write mode.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import run from './assistant-live.mjs';
import { scenarios } from './assistant-scenarios.mjs';

const [target, pattern] = process.argv.slice(2);
const loopback = 'http://127.0.0.1:55588';
const origin = target === '--lab' ? loopback : target;
assert.ok(
  [loopback, 'https://dextraba.cl'].includes(origin),
  'Pass the explicit demo origin or use the isolated assistant lab.',
);
const filter = new RegExp(pattern || '.');
const catalog = JSON.parse(
  await readFile(new URL('../back/api/src/ai/assistant-catalog.json', import.meta.url), 'utf8'),
);
const covered = new Set(
  Object.values(scenarios)
    .flat()
    .map(([id]) => id.split('.')[0]),
);
assert.deepEqual(
  [...covered].sort(),
  Object.keys(catalog).sort(),
  'Provide a case for every assistant operation.',
);
const { chromium } = await import(process.env.QA_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch();
try {
  if (target === '--lab') {
    const { default: workflows } = await import('./assistant-workflows.mjs');
    await workflows(browser, origin, filter);
  } else {
    await run(browser, origin, { include: (role, id) => filter.test(role + '/' + id) });
  }
} finally {
  await browser.close();
}
