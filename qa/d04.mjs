import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Exercise the published project and server-side evaluator with an isolated delay.
export default async function planningQA(page, origin = 'http://127.0.0.1:55174') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  page.setDefaultTimeout(6000);
  const base = origin + '/api/v1/';
  assert.equal((await (await page.request.get(base + 'health')).json()).demo, true);
  const slug = 'd4-' + randomUUID();
  const email = slug + '@example.test';
  const password = 'Medidas-2026!';
  const setup = await page.request.post(base + 'auth/register-tenant', { data: {
    companyName: 'QA planificación', companySlug: slug, fullName: 'Administrador QA',
    email, password, initialProjectName: 'Torre de prueba',
  } });
  assert.equal(setup.status(), 201);
  const { accessToken, user } = await setup.json();
  const headers = { Authorization: 'Bearer ' + accessToken };
  const projectId = user.projectRoles[0].projectId;
  const path = base + 'planning/projects/' + projectId;
  const read = async () => (await page.request.get(path, { headers })).json();
  const viewer = 'audit-' + email;
  assert.equal((await page.request.post(base + 'users', { headers, data: {
    fullName: 'Auditor QA', email: viewer, password,
    projectAssignments: [{ projectId, role: 'AUDITOR_ITO' }],
  } })).status(), 201);
  assert.equal((await page.request.post(path + '/plans', { headers, data: {
    calendar: 'CALENDAR_DAYS', startDate: '2026-12-14', valuationDate: '2026-12-14',
    expectedVersion: 0, siteFixedDailyClp: '1200000', ufRate: null,
    tasks: [{ wbs: 'A', name: 'Losa', durationDays: 3, predecessors: [] }],
  } })).status(), 201);
  const file = {
    name: 'losa.csv', mimeType: 'text/csv', buffer: Buffer.from(
      'WBS,Partida,Fecha_Inicio,Fecha_Fin,Duracion,Material,Cantidad_Requerida,Unidad,Responsable,atraso_dias\n' +
      'A,Losa,2026-12-14,2026-12-16,3,Acero,50,kg,Jefe,3\n'),
  };
  const upload = await page.request.post(base + 'planning/weekly/upload', {
    headers, multipart: { projectId, autoDispatch: 'false', file },
  });
  assert.equal(upload.status(), 201);
  const before = await read();
  const [constraint] = before.constraints;
  assert.equal(before.scenario.totalClp, '3600000');
  const btn = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name, exact: true });
  const login = async (mail, pw = password) => {
    await page.goto(origin);
    await page.locator('form input').first().fill(mail);
    await page.locator('form input').nth(1).fill(pw);
    await btn('Entrar a mi constructora').click();
    await link('Planificación').waitFor();
  };
  const logout = async () => {
    await btn('Cerrar sesión').click();
    await btn('Entrar a mi constructora').waitFor();
  };
  const fits = async () => {
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.ok(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth), 'overflow at ' + width);
    }
  };
  await login(email);
  await link('Equipo y permisos').click();
  await link('Planificación').click();
  await page.goBack();
  await page.waitForURL(origin + '/equipo');
  await link('Planificación').click();
  await btn('Torre de prueba').waitFor();
  await fits();
  await btn('Torre de prueba').press('Enter');
  await page.waitForURL(origin + '/obras/' + projectId);
  await page.getByText('$3.600.000', {exact:true}).first().waitFor();
  await fits();
  await link('Trabas y Decisiones').click();
  await page.getByText('Vincular partida y ajustar atraso').click();
  await page.getByLabel('Fundamento del plazo').fill('Plazo informado por proveedor');
  await btn('Guardar estimación').click();
  await page.getByText('Fundamento · Plazo informado por proveedor').waitFor();
  await btn('Evaluar destrabe').press('Enter');
  const url = origin + '/obras/' + projectId + '/decisiones/' + constraint.id;
  await page.waitForURL(url);
  const cost = page.getByLabel('Costo extraordinario de la medida (CLP)');
  const approve = btn('Aprobar y registrar folio');
  const reject = btn('Rechazar');
  const simulate = async value => {
    const response = page.waitForResponse(r => r.url() === path + '/simulate' && r.request().postDataJSON()?.costClp === value);
    await cost.fill(value);
    return (await response).status();
  };
  await cost.fill('-100');
  assert.equal(await cost.inputValue(), '-100');
  assert.ok(await approve.isDisabled() && await reject.isDisabled());
  await page.getByRole('alert').filter({ hasText: /monto entero/ }).waitFor();
  const failure = route => route.fulfill({ status: 503, json: { message: 'Falla simulada de QA' } });
  await page.route(path + '/simulate', failure);
  assert.equal(await simulate('400000'), 503);
  await page.getByText('Falla simulada de QA').waitFor();
  assert.ok(await approve.isDisabled() && await reject.isDisabled());
  await page.unroute(path + '/simulate', failure);
  await btn('Actualizar simulación').click();
  await page.getByText('$2.000.000', { exact:true }).first().waitFor();
  assert.ok([200,201].includes(await simulate('500000')));
  await page.getByText('$1.900.000', { exact:true }).first().waitFor();
  await fits();
  const decide = async (button, status) => {
    const done = page.waitForResponse(r => r.url() === path + '/decisions');
    await button.click();
    const response = await done;
    assert.equal(response.status(), 201);
    const body = response.request().postDataJSON();
    assert.equal(body.status, status);
    assert.ok(body.expectedRevision && body.idempotencyKey);
    const { receipt } = await response.json();
    await page.waitForURL(origin + '/trabas');
    await page.getByText(new RegExp(receipt.folio)).first().waitFor();
    return receipt;
  };
  await decide(reject, 'REJECTED');
  assert.equal((await read()).actionItems.length, 0);
  await btn('Evaluar destrabe').click();
  await simulate('450000');
  const receipt = await decide(approve, 'APPROVED');
  await page.reload();
  const after = await read();
  assert.equal(after.actionItems.length, 1);
  assert.equal(after.actionItems[0].decisionId, receipt.id);
  assert.equal(after.scenario.totalClp, '1650000');
  assert.deepEqual(before.baseline, after.baseline);
  await logout();
  await login(viewer);
  await page.goto(url);
  await cost.waitFor();
  assert.equal(await approve.count() + await reject.count(), 0);
  await logout();
  await login(email);
  await link('Trabas y Decisiones').click();
  await btn('Ver seguimiento').click();
  await page.getByLabel('Fecha comprometida').fill('2026-12-18');
  await page.getByLabel('Respaldo del compromiso').fill('Compromiso QA para el viernes');
  await fits();
  await btn('Registrar compromiso').click();
  await page.getByText(/Entrega comprometida el 2026-12-18/).waitFor();
  assert.equal((await page.request.post(base + 'projects/' + projectId + '/material-receipts', {
    headers, data:{idempotencyKey:randomUUID(),guide:'G-44',quantity:50,material:{kind:'new',sku:'AC',name:'Acero',unit:'kg'}},
  })).status(),201);
  await page.reload();
  await page.getByLabel('Evidencia de cumplimiento').fill('Entrada G-44');
  await btn('Completar tarea').click();
  await page.getByLabel('Evidencia de verificación').fill('Revisado en obra');
  await btn('Verificar tarea').click();
  await page.getByText(/Verificada por .*Revisado en obra/).waitFor();
  await page.reload();
  await page.getByText(/Verificada por .*Revisado en obra/).waitFor();
  assert.equal((await read()).constraints[0].status,'RESOLVED');
  await logout();
  await login('admin@litoral.cl', 'Destraba2026!');
  await page.goto(origin + '/obras/' + projectId);
  await page.getByText('Obra no disponible').waitFor();
  assert.equal(await page.getByText('Torre de prueba').count(), 0);
  return 'Published planning, failed simulation, signed cost, reject, approve, scoped reads and 5 widths passed';
}
