import assert from 'node:assert/strict';

// Only a disposable QA workspace and intercepted requests can use this fixture.
export default async function liveDemo(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  page.setDefaultTimeout(10000);
  const key = 'a'.repeat(64);
  const at = new Date().toISOString();
  const contact = {
    field: 'Tomás · Terreno',
    store: 'Loreto · Bodega',
    chief: 'Isabel · Jefatura',
    supplier: 'Daniel · Proveedor',
  };
  const work = {
    name: 'Edificio Alerce',
    task: 'Revestimiento en segundo piso',
    material: 'Cerámicos esmaltados',
    required: 42,
    stock: 8,
  };
  const record = [
    { role: 'FIELD_WORKER', text: '2 cajas', quantity: { label: '2 cajas', value: 2, comparable: false } },
    { role: 'WAREHOUSE_KEEPER', text: 'Si hay todo disponible' },
    { role: 'WAREHOUSE_CLARIFY', text: '5', quantity: { label: '5 unidades', value: 5, comparable: true } },
    { role: 'SUPPLIER_CALL', text: 'Tengo disponibilidad en tres días.' },
    { role: 'CHIEF_DECISION', text: '3' },
  ];
  const steps = record.map((s) => ({ stage: s.role, evidence: true, status: 'REPLIED', at }));
  steps.push({ stage: 'CHIEF_PLAN', status: 'BOTH', at }, { stage: 'CHIEF_PLAN_ACK', status: 'SENT', at });
  let previous;
  const state = {
    runId: 'one',
    canReset: false,
    hasPrevious: false,
    connected: true,
    voiceReady: true,
    sender: '0001',
    model: 'gpt-live-1.2',
    expires: at,
    people: contact,
    work,
    closed: false,
    finished: false,
    enabled: false,
    calls: [],
    cases: [],
  };
  const posts = [];
  await page.route('**/demo-obra/**', async (route) => {
    const req = route.request();
    assert.equal(req.headers().authorization, 'Bearer ' + key);
    const path = new URL(req.url()).pathname.split('/').at(-1);
    if (req.method() === 'POST') {
      assert.equal(req.headers()['x-demo-run'], state.runId);
      posts.push(path);
      if (path === 'reset') {
        previous = { data: structuredClone(state), replies: record };
        Object.assign(state, {
          runId: 'two',
          hasPrevious: true,
          canReset: false,
          created: at,
          finished: false,
          enabled: false,
          connected: true,
          closed: false,
          cases: [],
          calls: [],
        });
        return route.fulfill({ status: 204 });
      }
      Object.assign(state, {
        enabled: false,
        closed: true,
        canReset: true,
        created: at,
        finished: true,
        connected: true,
        cases: [{ stage: 'REVIEW', owner: 'Jefatura', steps }],
        calls: [{ status: 'completed', at, summary: 'Disponibilidad en tres días, entre las 09:00 y las 12:00.' }],
      });

      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: path === 'previous' ? previous : path === 'report' ? record : state });
  });
  await page.goto(origin + '/automatizaciones?demo=obra#operador=' + key);
  await page.getByRole('button', { name: 'Entrar a mi constructora' }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const start = 'Crear empresa y activar seguimiento';
  await button(start).waitFor();
  assert.ok(!page.url().includes(key));
  assert.ok(!(await page.evaluate((k) => JSON.stringify([localStorage, sessionStorage]).includes(k), key)));
  await button(start).click();
  await button('Cancelar').click();
  assert.deepEqual(posts, []);
  await button(start).click();
  await page.getByRole('dialog').getByRole('button', { name: start }).click();
  await page.getByText('2 cajas', { exact: true }).waitFor();
  await page.getByText('3 unidades menos', { exact: true }).waitFor();
  await page.getByText(/Revisar ambos. Seguimiento finalizado/).waitFor();
  assert.equal(await button('Finalizar seguimiento').count(), 0);
  assert.equal(await page.getByText('Borrador de jefatura').count(), 0);
  await page.getByText('Ensayo cerrado', { exact: true }).waitFor();
  await page.getByText('WhatsApp siguió vinculado al cerrar el ensayo.').waitFor();
  assert.deepEqual(posts, ['start']);
  assert.equal(await page.locator('.dx-demo img').count(), 0);
  assert.ok(
    !(await page
      .locator('.dx-demo')
      .getByText(/Adquisiciones/)
      .count()),
  );
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
    if (process.env.QA_DEMO_SCREENSHOTS)
      await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-' + width + '.png', fullPage: true });
  }
  const reset = 'Reiniciar ensayo';
  await button(reset).click();
  await page.getByText(/WhatsApp conservará su sesión/).waitFor();
  await button('Cancelar').click();
  assert.deepEqual(posts, ['start']);
  await button(reset).click();
  await page.getByRole('dialog').getByRole('button', { name: reset }).click();
  await button('Activar seguimiento').waitFor();
  assert.deepEqual(posts, ['start', 'reset']);
  assert.equal(await page.getByText('2 cajas', { exact: true }).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-reset.png', fullPage: true });
  await button('Ver ensayo anterior').click();
  await page.getByText('2 cajas', { exact: true }).waitFor();
  assert.equal(await button(reset).count(), 0);
  await button('Volver al ensayo actual').click();
  await button('Activar seguimiento').waitFor();
  assert.deepEqual(posts, ['start', 'reset']);
  await button('Ocultar demo').click();
  await page.getByLabel('Llave del operador').waitFor();
}
