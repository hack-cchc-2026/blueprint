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
  const steps = record.map((s) => ({
    stage: s.role,
    channel: s.role === 'SUPPLIER_CALL' ? 'CALL' : 'WHATSAPP',
    ...(s.role === 'CHIEF_DECISION' && { detail: '¿Qué quieres revisar?' }),
    evidence: true,
    status: 'REPLIED',
    at,
  }));
  steps.push(
    { stage: 'CHIEF_PLAN', channel: 'INTERNAL', status: 'BOTH', at },
    { stage: 'CHIEF_PLAN_ACK', channel: 'WHATSAPP', status: 'SENT', at },
  );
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
      assert.equal(path, 'start');
      Object.assign(state, {
        enabled: true,
        created: at,
        cases: [
          {
            stage: 'CONTACT_SUPPLIER',
            owner: 'Jefatura',
            steps: [...steps.slice(0, 3), { ...steps[3], status: 'PENDING', evidence: false }],
          },
        ],
        calls: [{ status: 'in-progress', at }],
      });
      return route.fulfill({ status: 204 });
    }
    const replies = state.enabled ? record.slice(0, 3) : record;
    return route.fulfill({ json: path === 'report' ? replies : state });
  });
  await page.goto(origin + '/live-demo#operador=' + key);
  await page.getByRole('button', { name: 'Entrar a mi constructora' }).click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const start = 'Crear empresa y activar seguimiento';
  await button(start).waitFor();
  assert.equal(page.url(), origin + '/live-demo');
  const print = button('Imprimir informe');
  const checkHeader = async () => {
    const heading = page.locator('.dx-demo-heading');
    await heading.getByText(work.name).waitFor();
    for (const text of [work.task, work.material, 'Ensayo del', 'Ver ensayo anterior', 'Ocultar demo', 'Ensayo cerrado'])
      assert.equal(await heading.getByText(text).count(), 0, text);
  };
  await checkHeader();
  assert.equal(await print.count(), 0);
  assert.ok(!(await page.evaluate((k) => JSON.stringify([localStorage, sessionStorage]).includes(k), key)));
  await button(start).click();
  await button('Cancelar').click();
  assert.deepEqual(posts, []);
  await button(start).click();
  await page.getByRole('dialog').getByRole('button', { name: start }).click();
  await page.locator('.dx-demo-stock').getByText('2 cajas', { exact: true }).waitFor();
  const chat = page.getByRole('region', { name: 'Respuestas del equipo' });
  const phones = chat.getByRole('region');
  assert.equal(await phones.count(), 3);
  const [field, store, chief] = [contact.field, contact.store, contact.chief].map((name) =>
    chat.getByRole('region', { name, exact: true }),
  );
  await field.getByText('2 cajas', { exact: true }).waitFor();
  await store.getByText(record[1].text).waitFor();
  await store.getByText(record[2].text, { exact: true }).waitFor();
  await chief.getByText('Sin mensajes todavía').waitFor();
  assert.equal(await field.getByText(record[1].text).count(), 0);
  assert.equal(await store.getByText('2 cajas', { exact: true }).count(), 0);
  await chat.getByText('Resumen para Tomás').waitFor();
  await chat.getByText('¿Cuánto falta en terreno?').waitFor();
  await page.getByText('2/4 respondieron').waitFor();
  await checkHeader();
  assert.equal(await print.count(), 0);
  await page
    .locator('.dx-demo-call')
    .getByText(/En curso/)
    .waitFor();
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-active.png', fullPage: true });
  const pause = 'Finalizar seguimiento';
  await button(pause).click();
  await button('Cancelar').click();
  assert.deepEqual(posts, ['start']);
  // The next poll shows the automatic close after the chief's decision.
  Object.assign(state, {
    enabled: false,
    closed: false,
    canReset: false,
    created: at,
    finished: true,
    connected: true,
    cases: [{ stage: 'REVIEW', owner: 'Jefatura', steps }],
    calls: [{ status: 'completed', at, summary: 'Disponibilidad en tres días, entre las 09:00 y las 12:00.' }],
  });
  await chief.getByText('¿Qué quieres revisar?').waitFor();
  await chief.getByText('3', { exact: true }).waitFor();
  assert.equal(await chat.getByText('¿Qué quieres revisar?').count(), 1);
  assert.equal(await chat.getByText(record[3].text).count(), 0);
  await page.locator('.dx-demo-call').getByText(record[3].text).waitFor();
  await page.getByText('4/4 respondieron').waitFor();
  await page.getByText('3 unidades menos', { exact: true }).waitFor();
  await page.getByText(/Revisar ambos. Seguimiento finalizado/).waitFor();
  assert.equal(await button('Finalizar seguimiento').count(), 0);
  assert.equal(await page.getByText('Borrador de jefatura').count(), 0);
  await print.waitFor();
  await checkHeader();
  Object.assign(state, { closed: true, finished: false, canReset: true });
  await page.getByRole('button', { name: /Actualizado a las/ }).click();
  await page.getByText('WhatsApp siguió vinculado al cerrar el ensayo.').waitFor();
  await print.waitFor();
  await checkHeader();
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
    const boxes = await Promise.all([field, store, chief].map((phone) => phone.boundingBox()));
    const axis = width === 1360 ? 'x' : 'y';
    assert.ok(boxes[0][axis] < boxes[1][axis] && boxes[1][axis] < boxes[2][axis]);
    const panel = await page.locator('.dx-demo').boundingBox();
    assert.ok(panel.width > width * 0.9, 'The demo should fill the page at ' + width);
    if (process.env.QA_DEMO_SCREENSHOTS)
      await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-' + width + '.png', fullPage: true });
  }
  // A long brief must scroll within its phone and be fully visible in the printed report.
  const brief = steps.find((step) => step.stage === 'CHIEF_DECISION');
  const original = brief.detail;
  brief.detail = 'Informe de jefatura\n' + 'Revisar el faltante de terreno.\n'.repeat(35);
  await page.getByRole('button', { name: /Actualizado a las/ }).click();
  await chief.getByText(/Informe de jefatura/).waitFor();
  const isScrollable = (node) => node.scrollHeight > node.clientHeight;
  assert.ok(await chief.getByRole('list').evaluate(isScrollable));
  await page.emulateMedia({ media: 'print' });
  assert.equal(await chief.getByRole('list').evaluate(isScrollable), false);
  await page.emulateMedia({ media: 'screen' });
  brief.detail = original;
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
  assert.equal(await chat.getByText('Sin mensajes todavía').count(), 3);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-reset.png', fullPage: true });
  await checkHeader();
  assert.equal(await print.count(), 0);
  await page.goto(origin + '/automatizaciones?demo=obra#operador=' + key);
  await button('Activar seguimiento').waitFor();
  assert.equal(page.url(), origin + '/live-demo');
  await page.goto(origin + '/automatizaciones');
  await button('Demo en vivo').click();
  await page.getByLabel('Llave del operador').waitFor();
  assert.equal(page.url(), origin + '/live-demo');
  assert.deepEqual(posts, ['start', 'reset']);
}
