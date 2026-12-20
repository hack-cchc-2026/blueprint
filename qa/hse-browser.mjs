import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function hseBrowser(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = origin + '/api/v1/';
  const http = page.request;
  assert.equal((await (await http.get(api + 'health')).json()).demo, true);
  const password = 'Destraba2026!';
  const login = async (p, email) => {
    p.setDefaultTimeout(10000);
    await p.goto(origin);
    await p.getByText('Cuentas de prueba').waitFor();
    await p.locator('form input[type=email]').fill(email);
    await p.locator('form input[type=password]').fill(password);
    const stream = p.waitForResponse(r => r.url() === api + 'events/stream' && r.status() === 200);
    await p.getByRole('button', { name: 'Entrar a mi constructora' }).click();
    await stream;
    await p.getByRole('heading', { name: 'Conjunto Cordillera', exact: true }).first().waitFor();
  };
  const session = async email => {
    const response = await http.post(api + 'auth/login', { data: { email, password } });
    assert.equal(response.status(), 201);
    const { accessToken, user } = await response.json();
    const headers = { Authorization: 'Bearer ' + accessToken };
    return {
      user,
      get: async path => {
        const response = await http.get(api + path, { headers });
        assert.equal(response.status(), 200, path);
        return response.json();
      },
      post: async (path, data, expected = 201, method = 'POST') => {
        const response = await http.fetch(api + path, { data, method, headers });
        assert.equal(response.status(), expected, path);
        return response.json();
      },
    };
  };
  const [admin, hse, litoral] = await Promise.all(['admin@andes.cl', 'prevencion@andes.cl', 'admin@litoral.cl'].map(session));
  const projects = await admin.get('projects');
  const site = projects.find(p => p.code === 'CORD-01');
  const other = projects.find(p => p.code === 'PON-02');
  const projectId = site.id;
  const lead = (await hse.get('users')).find(u => u.email === 'jefe@andes.cl');
  const tag = 'QA HSE ' + randomUUID().slice(0, 8);
  const description = tag + ' · Verificar baranda de prueba';
  const report = { projectId, front: 'Torre Norte piso 3', description, assigneeId: lead.id, requestId: randomUUID() };
  const cases = 'events/hse';
  const secondary = await page.context().browser().newContext({ viewport: { width: 390, height: 844 } });
  const field = await secondary.newPage();
  const errors = [];
  field.on('pageerror', error => errors.push(error.message));
  const card = (p, text) => p.locator('[data-hse-id]').filter({ hasText: text });
  const before = (await hse.get(cases)).map(a => a.id);
  try {
    await Promise.all([login(page, 'admin@andes.cl'), login(field, 'prevencion@andes.cl')]);
    await page.getByRole('link', { name: 'Trabas y Decisiones' }).click();
    await page.getByLabel('Archivo de planificación semanal').waitFor();
    await field.goto(origin + '/consultas');
    await field.getByRole('button', { name: 'Clasificar aviso' }).waitFor();
    await field.locator('textarea').last().fill(description);
    const classification = field.waitForResponse(api + 'ai/classify');
    await field.getByRole('button', { name: 'Clasificar aviso' }).click();
    assert.equal((await (await classification).json()).classification.isHseCritical, true);
    assert.deepEqual((await hse.get(cases)).map(a => a.id), before, 'classification is only a draft');
    assert.equal(await card(page, tag).count(), 0);
    await hse.post(cases, { ...report, projectId: other.id }, 403);
    await hse.post(cases, { ...report, constraintId: 'foreign' }, 400);
    await hse.post(cases, { ...report, assigneeId: litoral.user.id }, 400);
    await hse.post('users/' + lead.id + '/roles', {}, 403, 'PATCH');
    for (const channel of ['whatsapp', 'voice']) await hse.post(channel + '/mode', { mode: 'sim' }, 403);
    await field.getByRole('button', { name: 'Reportar urgencia', exact: true }).first().click();
    const dialog = field.getByRole('dialog');
    assert.equal(await dialog.getByLabel('Descripción').inputValue(), description);
    await dialog.getByLabel('Obra').selectOption(projectId);
    await dialog.getByLabel('Frente').fill(report.front);
    await dialog.getByLabel('Responsable').selectOption(lead.id);
    const created = field.waitForResponse(r => r.url() === api + cases && r.request().method() === 'POST');
    const start = Date.now();
    await dialog.getByRole('button', { name: 'Publicar urgencia' }).click();
    const alert = await (await created).json();
    const row = card(page, description);
    await Promise.all([row.waitFor(), field.getByText(description, { exact: true }).first().waitFor()]);
    const ms = Date.now() - start;
    assert.ok(ms <= 2000, 'HSE exceeded 2 seconds, measured ' + ms + ' ms');
    assert.equal(await row.count(), 1);
    assert.match(await row.innerText(), /HSE-\d+/);
    assert.equal(alert.status, 'OPEN');
    assert.equal(alert.reporterId, hse.user.id);
    assert.equal(alert.assigneeId, lead.id);
    await field.getByRole('button', { name: 'Ocultar aviso' }).click();
    assert.equal((await hse.get(cases)).find(a => a.id === alert.id).status, 'OPEN');
    assert.equal(await row.count(), 1);
    assert.deepEqual(await litoral.get(cases), []);
    await litoral.post(cases + '/' + alert.id + '/ack', {}, 404);
    const path = cases + '/' + alert.id;
    await hse.post(path + '/resolve', { reason: 'QA' }, 409);
    const ack = await Promise.all([hse.post(path + '/ack', {}), admin.post(path + '/ack', {})]);
    assert.equal(ack[0].acknowledgedById, ack[1].acknowledgedById);
    await row.getByText('Recibida', { exact: true }).waitFor();
    await field.goto(origin + '/trabas');
    await card(field, description).getByText('Recibida', { exact: true }).waitFor();
    await row.getByRole('button', { name: 'Resolver' }).click();
    await row.getByLabel('Motivo de cierre').fill('Verificación QA terminada');
    await row.getByRole('button', { name: 'Confirmar cierre' }).click();
    await card(field, description).getByText('Resuelta', { exact: true }).waitFor({ state: 'attached' });
    await page.reload();
    await page.locator('summary').filter({ hasText: 'Últimas urgencias resueltas' }).click();
    await row.getByText('Resuelta', { exact: true }).waitFor();
    assert.match(await row.innerText(), /Verificación QA terminada/);

    // Simulate a closed stream and an expired bearer. Publish while the stream is disconnected.
    const interrupted = Promise.withResolvers();
    const release = Promise.withResolvers();
    const renewed = page.waitForResponse(api + 'auth/refresh');
    let calls = 0;
    await page.route(api + 'events/stream', async route => {
      if (++calls === 1) {
        await route.fulfill({ contentType: 'text/event-stream', body: ': closed\n\n' });
      } else {
        interrupted.resolve();
        await release.promise;
        await route.fulfill({ status: 401, json: {} });
      }
    }, { times: 2 });
    await page.reload();
    await Promise.race([interrupted.promise, page.waitForTimeout(6000).then(() => assert.fail('No SSE retry'))]);
    const retry = { ...report, description: tag + ' · recuperación' };
    const [one, two] = await Promise.all([hse.post(cases, retry), hse.post(cases, retry)]);
    release.resolve();
    assert.equal(one.id, two.id);
    assert.equal((await renewed).ok(), true);
    const recovered = card(page, retry.description);
    await recovered.waitFor();
    assert.equal(await recovered.count(), 1);
    await recovered.getByRole('button', { name: 'Acusar recibo' }).click();
    await recovered.getByText('Recibida', { exact: true }).waitFor();
    await hse.post(cases + '/' + one.id + '/resolve', { reason: 'Recuperación QA verificada' });
    await recovered.getByText('Resuelta', { exact: true }).waitFor({ state: 'attached' });
    const [look] = await hse.get('planning/lookahead/plans?projectId=' + projectId);
    const security = look.tasks[0].constraints.find(c => c.title.includes('QA · Verificar baranda'));
    assert.ok(security);
    await hse.post(cases, { ...report, requestId: randomUUID(), lookaheadConstraintId: look.tasks[0].constraints[0].id }, 400);
    await field.goto(origin + '/portafolio?projectId=' + projectId);
    await field.locator('#checklist').getByRole('button', { name: 'Reportar urgencia HSE' }).last().click();
    const lookDialog = field.getByRole('dialog');
    assert.equal(await lookDialog.getByRole('combobox',{name:'Obra',exact:true}).isDisabled(), true);
    assert.match(await lookDialog.getByLabel('Descripción').inputValue(), /QA · Verificar baranda/);
    await lookDialog.getByLabel('Responsable').selectOption(lead.id);
    const published = field.waitForResponse(r => r.url() === api + cases && r.request().method() === 'POST');
    await lookDialog.getByRole('button', { name: 'Publicar urgencia' }).click();
    const linkedAlert = await (await published).json();
    assert.equal(linkedAlert.lookaheadConstraintId, security.id);
    await card(page, security.title).first().waitFor();
    const blocked = field.getByText('Partida bloqueada por seguridad · ' + linkedAlert.folio, { exact: true });
    const manual = field.locator('#checklist').getByRole('button', { name: 'Marcar liberada' }).last();
    await blocked.waitFor();
    assert.equal(await manual.isDisabled(), true);
    assert.equal(await field.getByRole('button', { name: 'Subir Excel / CSV' }).isDisabled(), true);
    await admin.post(cases + '/' + linkedAlert.id + '/ack', {});
    await field.reload();
    await blocked.waitFor();
    assert.equal(await manual.isDisabled(), true);
    await admin.post(cases + '/' + linkedAlert.id + '/resolve', { reason: 'Ensayo de checklist verificado' });
    await blocked.waitFor({ state: 'hidden' });
    await manual.waitFor();
    assert.equal(await manual.isEnabled(), true);
    // A new tenant keeps the mechanics of the constraint link independent of prior fixture plans.
    const slug = 'hse-' + randomUUID().slice(0, 8);
    const email = slug + '@example.test';
    const createdTenant = await http.post(api + 'auth/register-tenant', { data: {
      companyName: 'QA Seguridad', companySlug: slug, fullName: 'QA Prevención',
      email, password, initialProjectName: 'QA Test',
    } });
    assert.equal(createdTenant.status(), 201);
    const tenant = await createdTenant.json();
    const local = await session(email);
    const localId = tenant.user.projectRoles[0].projectId;
    const upload = await http.post(api + 'planning/weekly/upload', {
      headers: { Authorization: 'Bearer ' + tenant.accessToken },
      multipart: {
        projectId: localId, autoDispatch: 'false',
        file: { name: 'HSE.csv', mimeType: 'text/csv', buffer: Buffer.from(
          'WBS,Partida,Fecha_inicio,Material,Cantidad,Unidad\nHSE-1,Protección de bordes,2026-12-21,Baranda QA,2,unidad') },
      },
    });
    assert.equal(upload.status(), 201);
    const constraintId = (await upload.json()).alerts[0].constraintId;
    assert.deepEqual(await local.get(cases), [], 'a planning constraint cannot publish a safety alert');
    const third = await page.context().browser().newPage();
    try {
      await third.goto(origin);
      await third.getByText('Cuentas de prueba').waitFor();
      await third.locator('form input[type=email]').fill(email);
      await third.locator('form input[type=password]').fill(password);
      await third.getByRole('button', { name: 'Entrar a mi constructora' }).click();
      await third.getByRole('link', { name: 'Trabas y Decisiones' }).click();
      await third.getByRole('button', { name: 'Reportar urgencia HSE', exact: true }).click();
      const popup = third.getByRole('dialog');
      assert.equal(await popup.getByLabel('Obra').isDisabled(), true);
      assert.match(await popup.getByLabel('Frente').inputValue(), /HSE-1/);
      await popup.getByLabel('Responsable').selectOption(tenant.user.id);
      const pending = third.waitForResponse(r => r.url() === api + cases && r.request().method() === 'POST');
      await popup.getByRole('button', { name: 'Publicar urgencia' }).click();
      const linked = await (await pending).json();
      assert.equal(linked.constraintId, constraintId);
      assert.equal(linked.projectId, localId);
      const warning = third.getByText('Partida bloqueada por seguridad', { exact: true });
      await warning.waitFor();
      await third.getByText('Gestión bloqueada por seguridad', { exact: true }).waitFor();
      const authorize = third.getByRole('button', { name: 'Autorizar despacho', exact: true });
      assert.equal(await authorize.isDisabled(), true);
      assert.equal(await third.getByRole('button', { name: 'Descartar', exact: true }).isDisabled(), true);
      await local.post(cases + '/' + linked.id + '/ack', {});
      await third.goto(origin + '/obras/' + localId);
      const publication = third.getByRole('button', { name: 'Crear línea base' });
      const hold = third.getByText('Publicación y avance bloqueados por seguridad · ' + linked.folio, { exact: true });
      await hold.waitFor();
      assert.equal(await publication.isDisabled(), true);
      await local.post(cases + '/' + linked.id + '/resolve', { reason: 'QA' });
      await hold.waitFor({ state: 'hidden' });
      assert.equal(await publication.isEnabled(), true);
      await third.goto(origin + '/trabas');
      await authorize.waitFor();
      await warning.waitFor({ state: 'hidden' });
      await third.getByText('Gestión bloqueada por seguridad', { exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await authorize.isEnabled(), true);
    } finally {
      await third.close();
    }
    assert.deepEqual(errors, []);
    return 'HSE published in ' + ms + ' ms, acknowledgement, closure, scope and stream recovery passed';
  } finally {
    await secondary.close();
  }
}
