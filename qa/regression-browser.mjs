import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.argv[2];
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const { chromium } = await import(process.env.QA_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch();
try {
  const directory = await mkdtemp(join(tmpdir(), 'destraba-qa-'));
  process.env.QA_SCREENSHOT = join(directory, 'publication.png');
  for (const suite of [
    'browser', 'workspace-browser', 'd03-browser', 'd04', 'weekly-browser', 'erp-browser', 'automation-editor',
    'communications-browser', 'dispatch-browser', 'warehouse-browser', 'hse-browser', 'field-mobile',
    'navigation-browser', 'assistant-browser', 'continuous-supply-browser', 'lookahead-browser',
  ]) {
    console.log('Running ' + suite);
    const context = await browser.newContext(suite === 'field-mobile' ? { isMobile: true, hasTouch: true } : {});
    try {
      const page = await context.newPage();
      const errors = [];
      let streamCount = 0;
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.pathname !== '/api/v1/events/stream') return;
        streamCount++;
        if (url.search || !request.headers().authorization?.startsWith('Bearer ')) errors.push('Unsafe event subscription');
      });
      const { default: run } = await import('./' + suite + '.mjs');
      const result = await run(page, origin);
      assert.ok(streamCount > 0, 'No event subscription in ' + suite);
      assert.deepEqual(errors, []);
      console.log(result || suite + ' passed');
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
