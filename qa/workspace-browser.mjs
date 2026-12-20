import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function workspaceQA(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = origin + '/api/v1/';
  assert.equal((await (await page.request.get(api + 'health')).json()).demo, true);
  const slug = 'refresh-' + randomUUID().slice(0, 8);
  const email = slug + '@example.test';
  const password = 'QA-Demo-2026!';
  const signup = await page.request.post(api + 'auth/register-tenant', {
    data: { companyName: 'Prueba Carga', companySlug: slug, fullName: 'QA Editor',
      initialProjectName: 'Obra Inicial', email, password },
  });
  assert.equal(signup.status(), 201);
  page.setDefaultTimeout(8000);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const navigate = name => page.getByRole('link', { name, exact: true }).click();
  const heading = page.locator('main h3');
  const afterRender = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.goto(origin);
  await page.getByText('Cuentas de prueba').waitFor();
  await page.locator('form input[type=email]').fill(email);
  await page.locator('form input[type=password]').fill(password);
  await click('Entrar a mi constructora');
  await page.getByRole('heading', { name: 'Obra Inicial' }).waitFor();

  for (const status of [200, 503]) {
    await navigate('Consultas rápidas');
    const suggestion = page.getByRole('button', { name: /cuentas presupuestarias/ });
    await suggestion.waitFor();
    assert.doesNotMatch(await suggestion.innerText(), /Cordillera/);
    assert.match(await suggestion.innerText(), /Obra Inicial|Obra guardada/);
    const endpoint = api + 'projects';
    const release = Promise.withResolvers();
    const captured = Promise.withResolvers();
    // Delay the navigation read until the edit and its own refresh have both completed.
    await page.route(endpoint, async route => {
      const response = await route.fetch();
      captured.resolve(response.status());
      await release.promise;
      await route.fulfill(status === 200 ? { response } : { status, json: { message: 'QA outage' } });
    }, { times: 1 });
    try {
      const requested = page.waitForRequest(endpoint);
      await navigate('Obras y Edificios');
      await requested;
      assert.equal(await captured.promise, 200);
      const name = 'Obra guardada ' + status;
      await click('Editar obra');
      await page.locator('form input[name=name]').fill(name);
      await click('Guardar cambios');
      await page.getByRole('heading', { name, exact: true }).waitFor();
      const delayed = page.waitForResponse(endpoint);
      release.resolve();
      await (await delayed).finished();
      await afterRender();
      assert.equal(await heading.innerText(), name);
      assert.equal(await page.getByText('No pudimos cargar las obras.').count(), 0);
    } finally {
      release.resolve();
    }
  }
  // An assistant refresh can supersede the read started by navigation. If
  // that refresh fails, the planning panel still needs a usable retry.
  await navigate('Consultas rápidas');
  await page.route(api + 'ai/plan', route => route.fulfill({
    json: { tool: 'create_project', args: { name: 'Proyecto Prueba', code: 'RACE-01' } },
  }), { times: 1 });
  await click('Abrir asistente de obra');
  await page.getByRole('textbox', { name: 'Instrucción para el asistente' })
    .fill('Crea una obra Proyecto Prueba con código RACE-01');
  await click('Enviar instrucción');
  await page.getByRole('button', { name: 'Confirmar', exact: true }).waitFor();
  const gate = Promise.withResolvers();
  let reads = 0;
  const projectsUrl = api + 'projects';
  const overlap = async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      return route.fulfill({ status: 201, json: { ...request.postDataJSON(), id: 'simulated' } });
    }
    if (++reads === 2) return route.fulfill({ status: 503, json: { message: 'QA outage' } });
    const response = await route.fetch();
    await gate.promise;
    await route.fulfill({ response });
  };
  await page.route(projectsUrl, overlap);
  try {
    const initial = page.waitForRequest(projectsUrl);
    await navigate('Obras y Edificios');
    await initial;
    await click('Confirmar');
    await page.getByText(/La acción terminó/).waitFor();
    await click('Minimizar asistente');
    const stale = page.waitForResponse(projectsUrl);
    gate.resolve();
    await (await stale).finished();
  } finally {
    gate.resolve();
  }
  await page.unroute(projectsUrl, overlap);
  await navigate('Planificación');
  await click('Reintentar');
  await page.getByLabel('Seleccionar obra', { exact: true }).waitFor();
  const returning = page.waitForResponse(projectsUrl);
  await navigate('Obras y Edificios');
  await (await returning).finished();
  await page.getByRole('heading', { name: 'Obra guardada 503' }).waitFor();

  // Legacy installations can have a partial schedule until the first edit.
  await page.route(api + 'projects', async route => {
    const response = await route.fetch();
    const json = await response.json();
    json[0].workingHoursJson = { start: '07:45' };
    await route.fulfill({ response, json });
  }, { times: 1 });
  await page.reload();
  await page.getByRole('heading', { name: 'Obra guardada 503' }).waitFor();
  await page.locator('summary').first().click();
  await page.locator('details[open] dd').filter({ hasText: '07:45–18:00' }).waitFor();
  await click('Cambiar horario');
  assert.deepEqual(await page.locator('input[name=days]:checked').evaluateAll(nodes => nodes.map(n => n.value)),
    ['MON', 'TUE', 'WED', 'THU', 'FRI']);
  assert.equal(await page.locator('input[name=start]').inputValue(), '07:45');
  assert.equal(await page.locator('input[name=end]').inputValue(), '18:00');
  const patch = page.waitForRequest(r => r.url().endsWith('/working-hours') && r.method() === 'PATCH');
  // The success message is published before the post-save reads finish.
  // Keep those responses separate from the identity test's next document.
  const refreshed = ['projects', 'users', 'auth/me'].map(path => page.waitForResponse(api + path));
  await click('Guardar horario');
  const payload = (await patch).postDataJSON();
  assert.deepEqual(Object.keys(payload).sort(), ['days', 'end', 'expectedUpdatedAt', 'start']);
  await page.getByText('Horario laboral de la obra actualizado.').waitFor();
  for (const response of await Promise.all(refreshed)) {
    // Firefox reports a 304 for revalidated, unchanged user data.
    assert.ok(response.status() === 200 || response.status() === 304, response.url());
    await response.finished();
  }

  // A failed identity check must discard even a successful parallel project read.
  const identity = Promise.withResolvers();
  await page.route(api + 'auth/me', async route => {
    await identity.promise;
    await route.fulfill({ status: 403, json: { message: 'QA expired identity' } });
  }, { times: 1 });
  try {
    const [projects, users] = await Promise.all([
      page.waitForResponse(api + 'projects'), page.waitForResponse(api + 'users'), page.reload(),
    ]);
    assert.equal((await projects.json())[0].name, 'Obra guardada 503');
    await users.finished();
    await afterRender();
  } finally {
    identity.resolve();
  }
  await page.getByText('Cuentas de prueba').waitFor();
  await page.route(api + 'projects', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await click('Cuentas de prueba');
  await page.getByRole('button', { name: /admin@litoral.cl/ }).click();
  await click('Entrar a mi constructora');
  await page.getByText('No pudimos cargar las obras.').waitFor();
  assert.equal(await heading.count(), 0);
  await click('Reintentar');
  await page.getByRole('heading', { name: 'Obra Puerto' }).waitFor();
  await navigate('Consultas rápidas');
  await page.getByRole('button', { name: /cuentas presupuestarias de Obra Puerto/ }).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /Cordillera|Obra guardada/);
  return 'Workspace checks passed · delayed responses, partial legacy schedules and account isolation after failed refresh';
}
