import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

// Run with the isolated web, API and mock. This also exercises a direct link after reload.
export default async function erpBrowser(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const base = origin + '/api/v1/';
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const table = name => page.getByRole('table', { name, exact: true });
  page.setDefaultTimeout(10000);
  assert.equal((await (await page.request.get(base + 'health')).json()).demo, true);
  await page.goto(origin + '/');
  await page.locator('form input').first().fill('admin@andes.cl');
  await page.locator('form input').nth(1).fill('Destraba2026!');
  await button('Entrar a mi constructora').click();
  await page.getByRole('heading', { name: 'Conjunto Cordillera', exact: true }).first().waitFor();
  const fromProjects = performance.now();
  await page.getByRole('link', { name: 'Abastecimiento ERP' }).click();
  await page.waitForURL(origin + '/erp');
  await table('Bodega').waitFor();
  assert.equal(await field('Escenario').count(), 0);
  assert.match(await field('Obra').locator('option:checked').innerText(), /Cordillera/);

  const writes = [];
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (req.method() !== 'GET' && path.startsWith('/api/') && !path.includes('/erp/')) writes.push(path);
  });
  const preview = async (name, status = 200) => {
    const done = page.waitForResponse(r => r.url().endsWith('/erp/preview'));
    await button(name).click();
    const response = await done;
    assert.equal(response.status(), status);
    return response.json();
  };
  assert.equal((await preview('Actualizar ERP')).shortages, null);
  await table('Bodega').getByText('SAN-WC-01').waitFor();
  await table('Órdenes de compra').getByText('OC-412').waitFor();
  const sample = ext => fileURLToPath(new URL('../datasets/planificacion-semanal-cordillera.' + ext, import.meta.url));
  await field('Plan semanal').setInputFiles(sample('csv'));
  const compare = 'Comparar con plan';
  const partial = await preview(compare);
  assert.deepEqual(partial.shortages.map(s => [s.wbsCode, s.availableQty, s.shortageQty, s.poNumber]),
    [['SEM-01', 5, 15, 'OC-412']]);
  const shortage = table('Faltantes por partida').getByRole('row').filter({ hasText: 'SEM-01' });
  const order = table('Órdenes de compra').getByRole('row').filter({ hasText: 'OC-412' });
  await shortage.scrollIntoViewIfNeeded();
  await shortage.getByText('15', { exact: true }).waitFor();
  assert.deepEqual((await shortage.getByRole('cell').allInnerTexts()).slice(2), ['20', '5', '15', 'unidad', 'OC-412']);
  await order.scrollIntoViewIfNeeded();
  await order.getByText('Sanitarios del Pacífico S.A.', { exact: true }).waitFor();
  assert.deepEqual((await order.getByRole('cell').allInnerTexts()).slice(2), ['SAN-WC-01', '20', '5', '15']);
  const elapsed = Math.round(performance.now() - fromProjects);
  console.log('T1 · Obras a OC-412 con cantidades y proveedor visibles, simulación Chromium', elapsed, 'ms');
  assert.ok(elapsed < 120000, 'Se excedió el objetivo de dos minutos');
  await field('Plan semanal').setInputFiles(sample('xlsx'));
  assert.equal(await shortage.count(), 0);
  assert.deepEqual((await preview(compare)).shortages, partial.shortages);

  // Change the remote app through its own UI. Neither page shares application data.
  const erpOrigin = process.env.QA_ERP_ORIGIN;
  assert.match(erpOrigin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(erpOrigin, origin);
  const erp = await page.context().newPage();
  erp.setDefaultTimeout(10000);
  await erp.goto(erpOrigin);
  await erp.selectOption('#building', 'ED-S');
  await erp.fill('#code', 'WC-402');
  await erp.getByRole('button', { name: 'Crear WC' }).click();
  await erp.locator('#unitList').getByText('WC-402').waitFor();
  async function receive(count) {
    await erp.fill('#received', String(count));
    await erp.getByRole('button', { name: 'Guardar recepción' }).click();
    await erp.getByText(count + ' de 20 recibidos', { exact: true }).waitFor();
  }
  await receive(20);
  assert.deepEqual((await preview(compare)).shortages, []);
  await page.getByText('0 faltantes', { exact: true }).waitFor();
  await table('Unidades planificadas').getByRole('row').filter({ hasText: 'WC-402' }).getByText('Edificio Sur').waitFor();
  await erp.check('#outage');
  await erp.getByText('Consulta de órdenes interrumpida.').waitFor();
  await preview(compare, 503);
  await page.getByText('El ERP no está disponible.').waitFor();
  assert.equal(await table('Bodega').count(), 0);
  await erp.uncheck('#outage');
  await erp.getByText('Consulta de órdenes restablecida.').waitFor();
  await receive(5);
  await erp.setViewportSize({ width: 320, height: 740 });
  assert.ok(await erp.evaluate(() => document.documentElement.scrollWidth <= innerWidth));


  // A late success must not replace a new file.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pending = page.waitForRequest('**/erp/preview');
  await page.route('**/erp/preview', async route => {
    await held;
    await route.fulfill({ json: { ...partial, shortages: [] } });
  }, { times: 1 });
  await button(compare).click();
  await pending;
  try {
    await field('Plan semanal').setInputFiles(sample('csv'));
    assert.deepEqual((await preview(compare)).shortages, partial.shortages);
    await shortage.waitFor();
  } finally {
    release();
  }
  const planned = table('Unidades planificadas').getByRole('row').filter({ hasText: 'WC-401' });
  await planned.getByText('SAN-WC-01').waitFor();
  await shortage.waitFor();
  await page.setViewportSize({ width: 320, height: 740 });
  for (const name of ['Unidades planificadas', 'Faltantes por partida', 'Bodega', 'Órdenes de compra']) {
    assert.ok(await table(name).evaluate(t => t.scrollWidth <= t.parentElement.clientWidth), name + ' overflows');
  }
  await field('Plan semanal').setInputFiles({
    name: 'precision.csv', mimeType: 'text/csv',
    buffer: Buffer.from('WBS,Partida,Material,Cantidad,Unidad\nS,Enfierradura,MAT-FIERRO-A630,12000.0004,kg'),
  });
  await preview(compare);
  await table('Faltantes por partida').getByText('0,0004', { exact: true }).waitFor();
  await page.reload();
  await planned.getByText(/Edificio Norte/).waitFor();
  assert.equal(await planned.count(), 1);
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile viewport overflow');
  assert.deepEqual(writes, []);
  // Upload directly from Trabas y Decisiones. Do not run another comparison first.
  await page.setViewportSize({ width: 1366, height: 950 });
  await receive(12);
  await page.getByRole('link', { name: 'Trabas y Decisiones' }).click();
  await field('Obra').selectOption(partial.projectId);
  const submit = async (status = 201) => {
    const response = page.waitForResponse('**/planning/weekly/upload');
    await button('Subir plan').click();
    const result = await response;
    assert.equal(result.status(), status);
    return result.json();
  };
  const file = field('Archivo de planificación semanal');
  await file.setInputFiles(sample('csv'));
  const uploaded = await submit();
  assert.equal(uploaded.alerts[0].shortageQty, 8);
  await page.getByText(/Consulta a Cordillera ERP/).waitFor();
  await page.getByText('Faltan 8 unidades · WC Cerámico Completo').waitFor();
  await page.getByText('OC-412 · despacho por confirmar').waitFor();
  const active = page.locator('section').filter({ hasText: 'Restricciones activas en Planificación' });
  await active.getByText(/SEM-01 .Instalación WC/).waitFor();
  await erp.check('#outage');
  await erp.getByText('Consulta de órdenes interrumpida.').waitFor();
  await file.setInputFiles(sample('xlsx'));
  await submit(503);
  await page.getByRole('alert').filter({ hasText: 'El ERP no está disponible.' }).waitFor();
  await erp.uncheck('#outage');
  await erp.getByText('Consulta de órdenes restablecida.').waitFor();
  await receive(20);
  assert.equal((await submit()).alertCount, 0);
  await page.getByText('Sin quiebres de material para esta semana.').waitFor();
  await active.getByText(/SEM-01 .Instalación WC/).waitFor({ state: 'hidden' });
  await receive(5);
  await file.setInputFiles(sample('csv'));
  assert.equal((await submit()).alerts[0].shortageQty, 15);
  await page.getByRole('link', { name: 'Planificación', exact: true }).click();
  await field('Seleccionar obra').selectOption(partial.projectId);
  await page.locator('[data-skeleton="lookahead"]').waitFor({ state: 'hidden' });
  await field('Seleccionar obra').selectOption(partial.projectId);
  assert.ok(await button('Subir Excel / CSV').isEnabled(), 'Reselecting the current project must not restart loading');
  const upload = async (file, status) => {
    const response = page.waitForResponse('**/planning/lookahead/upload');
    await field('Archivo Lookahead').setInputFiles(file);
    const result = await response;
    assert.equal(result.status(), status, await result.text().then(v => v.slice(0,180)));
    return result.json();
  };
  const csv = text => ({ name: 'prueba.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  await upload(csv(''), 400);
  await upload(csv('semana,wbs,tarea,fecha_inicio\n'), 400);
  assert.match((await upload(csv('semana,wbs,tarea,fecha_inicio\n1,A,Tarea,2026-02-30'), 400)).message, /Fila 2/);
  const initial = await upload(fileURLToPath(new URL('../datasets/planificacion-bano-3-semanas.csv',import.meta.url)), 201);
  assert.equal(initial.tasks.flatMap(t => t.constraints.filter(c => c.approvalStatus === 'APPROVED')).length, 13);
  await button('Agregar restricción').click();
  await page.locator('#checklist form select').selectOption('SEGURIDAD');
  await page.getByPlaceholder(/Confirmar color/).fill('QA · Verificar baranda del frente antes de iniciar');
  await page.locator('#checklist form input[type=checkbox]').uncheck();
  const added = page.waitForResponse('**/constraints');
  await button('Guardar restricción').click();
  const plan = await (await added).json();
  const approved = plan.tasks.flatMap(t => t.constraints.filter(c => c.approvalStatus === 'APPROVED'));
  assert.equal(approved.length, 14);
  assert.equal(approved.filter(c => c.releaseStatus === 'BLOQUEADA').length, 6);
  assert.equal(approved.filter(c => c.releaseStatus === 'LIBERADA').length, 0);
  const wc = plan.tasks[1].constraints[0].erp;
  assert.deepEqual([wc.requiredQty,wc.availableQty,wc.shortageQty,wc.poRemainingQty],[6,5,1,15]);
  await field('Semana').selectOption('2');
  await field('Estado de partida').selectOption('Bloqueada');
  await field('Responsable de partida').selectOption('Subcontratista');
  await page.locator('#checklist').getByText(/Faltan 1 unidad/).first().waitFor();
  await field('Responsable de partida').selectOption('');
  const changed = page.waitForResponse('**/mode');
  await button('Por la casa').click();
  const updated = await (await changed).json();
  assert.equal(updated.tasks[1].owner, 'Jefatura de obra');
  await erp.check('#outage');
  await erp.getByText('Consulta de órdenes interrumpida.').waitFor();
  await upload(fileURLToPath(new URL('../datasets/planificacion-bano-3-semanas.csv',import.meta.url)), 503);
  await erp.uncheck('#outage');
  await erp.getByText('Consulta de órdenes restablecida.').waitFor();
  await page.reload();
  await page.getByText(new RegExp('v' + updated.version + ' · ' + updated.updatedBy)).first().waitFor();
  await field('Semana').selectOption('2');
  await field('Responsable de partida').selectOption('Jefatura de obra');
  await page.locator('#checklist').getByText(/Faltan 1 unidad/).first().waitFor();
  const chief = await page.context().browser().newPage();
  try {
    chief.setDefaultTimeout(10000);
    await chief.goto(origin);
    await chief.locator('form input').first().fill('jefe@andes.cl');
    await chief.locator('form input').nth(1).fill('Destraba2026!');
    await chief.getByRole('button', {name:'Entrar a mi constructora'}).click();
    await chief.getByRole('link',{ name:'Planificación',exact:true }).click();
    await chief.getByText(new RegExp('v' + updated.version + ' · ' + updated.updatedBy)).first().waitFor();
    await chief.getByText(/QA · Verificar baranda/).first().waitFor();
    for (const width of [320,390,768]) {
      await chief.setViewportSize({width, height:844});
      assert.equal(await chief.evaluate(() => document.documentElement.scrollWidth), width);
    }
  } finally { await chief.close(); }
  console.log('Lookahead · 0/14 released, 6 blocked, WC 6/5/1, OC-412 balance 15, filters and author after reload passed');
  await page.getByRole('link', { name: 'Consultas rápidas' }).click();
  const questions = [
    "¿Qué obras activas tenemos y cuál es su situación actual?",
    "¿Qué problemas de abastecimiento o bloqueos críticos hay en Conjunto Cordillera?",
    "¿Qué acciones prioritarias debería tomar hoy para destrabar la obra?"
];
  for (const question of questions) {
    const times = [];
    for (let i = 0; i < 5; i++) {
      await page.locator('textarea').first().fill(question);
      const answer = page.getByTestId('assistant-answer');
      const done = page.waitForResponse('**/ai/ask');
      const start = Date.now();
      await button('Consultar ahora').click();
      const response = await done;
      assert.equal(response.status(), 201);
      await answer.waitFor();
      times.push(Date.now() - start);
      const text = await answer.innerText();
      assert.match(text, /SEM-01.*requiere 20, disponible 5, faltante 15.*OC-412.*saldo 15.*fecha sin confirmar/);
      assert.match(text, /6 bloqueos/);
      assert.match(text, /B-S2.*requiere 6, disponible 5, faltante 1\b.*OC-412.*saldo 15/);
      if (question.includes('prioritarias')) assert.match(text, /B-S1[\s\S]*Prioridad 3/);
      assert.doesNotMatch(text, /faltante 10|PTO-01/);
      if (question.includes('en Conjunto')) assert.doesNotMatch(text, /PON-02/);
      await page.getByRole('button', { name: /SEM-01.*OC-412/ }).first().waitFor();
    }
    console.log('Verified weekly answer', questions.indexOf(question) + 1, 'ms', times.join(','));
    assert.ok(Math.max(...times) < 10000);
    if (question === questions[1]) {
      await page.getByRole('button', { name: /B-S2.*OC-412/ }).first().click();
      await page.waitForURL(/portafolio.*#checklist/);
      await page.locator('#checklist').getByText(/Faltan 1 unidad/).first().waitFor();
      await page.getByRole('link', { name: 'Consultas rápidas' }).click();
    }
  }
  await page.getByRole('button', { name: /SEM-01.*OC-412/ }).first().click();
  await page.waitForURL(/trabas#traba-/);
  await page.locator('[id^=traba-][aria-current=location]').filter({ hasText: 'OC-412' }).waitFor();
  await erp.close();
  return 'ERP · weekly upload and constraints, two separate apps, receipt, outage, recovery, plan comparison, stale response and WC by building passed';
}
