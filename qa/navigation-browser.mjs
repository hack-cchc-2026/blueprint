// Run on the disposable production web image after erp-browser loads the three-week plan.
import assert from 'node:assert/strict';

export default async function navigationQA(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  page.setDefaultTimeout(7000);
  await page.setViewportSize({ width: 1280, height: 670 });
  const button = name => page.getByRole('button', { name, exact: true });
  const link = name => page.getByRole('link', { name, exact: true });
  const main = page.getByRole('main');
  const launcher = button('Abrir asistente de obra');
  const home = main.getByRole('heading', { name: 'Conjunto Cordillera', exact: true }).first();
  const reload = button('Recargar página');
  const send = async message => {
    await launcher.click();
    await page.getByRole('textbox', { name: 'Instrucción para el asistente' }).fill(message);
    await button('Enviar instrucción').click();
  };

  // A tab left open across a deployment can request an old hashed asset.
  // Use the real nginx response for a file that is no longer on disk.
  async function missing(route) {
    const extension = route.request().url().split('.').at(-1);
    const response = await route.fetch({ url: origin + '/assets/previous-build.' + extension });
    await route.fulfill({ response });
  }
  const entry = /\/assets\/index-[^/]+\.js$/;
  await page.route(entry, missing);
  await page.goto(origin);
  const startup = page.getByRole('status', { name: 'Cargando dextraba…' });
  await startup.getByRole('img', { name: 'Destrabito' }).waitFor();
  assert.ok(await startup.getByText('dextraba', { exact: true }).isVisible());
  await reload.waitFor();
  await page.unroute(entry, missing);
  const assistant = /\/assets\/Assistant-[^/]+\.js$/;
  await page.route(assistant, missing);
  await reload.click();
  await page.getByText('Cuentas de prueba').waitFor();
  assert.ok(await startup.isHidden());
  await page.locator('form input[type=email]').fill('admin@andes.cl');
  await page.locator('form input[type=password]').fill('Destraba2026!');
  const workspace = Promise.withResolvers();
  await page.route(origin + '/api/v1/projects', async route => {
    await workspace.promise;
    await route.continue();
  }, { times: 1 });
  try {
    await button('Entrar a mi constructora').click();
    await main.locator('[data-skeleton="projects"]').waitFor();
    assert.ok(await main.getByText('No tienes obras asignadas todavía.').isHidden());
  } finally {
    workspace.resolve();
  }
  await home.waitFor();
  assert.ok(await main.locator('[data-skeleton="projects"]').isHidden());

  await reload.waitFor();
  await link('Consultas rápidas').click();
  await button('Consultar ahora').waitFor();
  await link('Obras y Edificios').click();
  await home.waitFor();
  await page.unroute(assistant, missing);
  await reload.click();
  await launcher.waitFor();
  await home.waitFor();

  const contacts = /\/assets\/ContactsPanel-[^/]+\.js$/;
  await page.route(contacts, missing);
  const prefetch = page.waitForRequest(contacts);
  await link('Contactos').focus();
  await prefetch;
  assert.ok(await home.isVisible(), 'A speculative preload must not interrupt the current page');
  await link('Contactos').click();
  await page.waitForURL(origin + '/contactos');
  await main.getByRole('alert').waitFor();
  await launcher.waitFor();
  await link('Obras y Edificios').click();
  await home.waitFor();
  await page.unroute(contacts, missing);

  const users = /\/assets\/UsersPanel-[^/]+\.js$/;
  await page.route(users, missing);
  await send('Abre equipo y permisos');
  await page.waitForURL(origin + '/equipo');
  await main.getByRole('alert').waitFor();
  await page.unroute(users, missing);
  await reload.click();
  await button('Agregar persona').waitFor();
  assert.equal(page.url(), origin + '/equipo');
  assert.ok(await link('Equipo y permisos').evaluate(node => {
    const r = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.x + 8, r.y + r.height / 2));
  }), 'The active section must be visible even on short screens');

  // A late module must not take over after the user switches tabs again.
  const automations = /\/assets\/AutomationsPanel-[^/]+\.js$/;
  const gate = Promise.withResolvers();
  const delay = route => gate.promise.then(() => route.continue());
  await page.route(automations, delay);
  await page.route(origin + '/api/v1/contacts', delay, { times: 1 });
  try {
    const pending = page.waitForRequest(automations);
    await link('Automatizaciones').click();
    await pending;
    await page.waitForURL(origin + '/automatizaciones');
    await main.locator('[data-skeleton="automations"]').waitFor();
    assert.ok(await button('Agregar persona').isHidden());
    await link('Contactos').click();
    await button('Crear contacto').waitFor();
    await main.locator('[data-skeleton="contact-list"]').waitFor();
    assert.ok(await main.getByText('No hay contactos en esta vista').isHidden());
    const response = page.waitForResponse(automations);
    gate.resolve();
    await response;
  } finally {
    gate.resolve();
  }
  await page.unroute(automations, delay);
  await main.locator('[data-skeleton]').first().waitFor({ state: 'hidden' });
  assert.equal(page.url(), origin + '/contactos');

  // Commands verify access asynchronously. A response arriving after another
  // tab was selected should still offer its link without redirecting the user.
  const projects = origin + '/api/v1/projects';
  const release = Promise.withResolvers();
  await page.route(projects, async route => {
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    const requested = page.waitForRequest(projects);
    await send('Abre equipo y permisos');
    await requested;
    await button('Minimizar asistente').click();
    await link('Consultas rápidas').click();
    await button('Consultar ahora').waitFor();
  } finally {
    release.resolve();
  }
  await launcher.click();
  await page.getByRole('log').getByText('Equipo y permisos', { exact: true }).waitFor();
  assert.equal(page.url(), origin + '/consultas');
  await page.getByRole('button', { name: 'Ver en la app' }).last().click();
  await button('Agregar persona').waitFor();

  // Check the actual destination content. The title alone can render while a
  // route is still pending, or while its module has failed.
  const destinations = [
    ['Planificación', '/portafolio', main.getByLabel('Seleccionar obra', { exact: true })],
    ['Trabas y Decisiones', '/trabas', main.locator('#bloqueos')],
    ['Abastecimiento ERP', '/erp', main.getByRole('table', { name: 'Bodega', exact: true })],
    ['WhatsApp', '/whatsapp', main.getByTitle('Actualizar chats')],
    ['Llamadas', '/llamadas', main.getByTitle('Actualizar llamadas')],
    ['Contactos', '/contactos', button('Crear contacto')],
    ['Consultas rápidas', '/consultas', button('Consultar ahora')],
    ['Automatizaciones', '/automatizaciones', main.getByRole('heading', { name: 'Automatizaciones', level: 2 })],
    ['Equipo y permisos', '/equipo', button('Agregar persona')],
    ['Obras y Edificios', '/', home],
  ];
  for (const mobile of [false, true]) {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    for (const [label, path, target] of destinations) {
      if (mobile) await send('Abre ' + label);
      else await link(label).click();
      await page.waitForURL(origin + path);
      await target.waitFor();
      await launcher.waitFor();
      assert.equal(await page.locator('nav [data-active=true]').count(), 1, label);
    }
  }
  await send('Abre la Gantt de CORD-01');
  await page.waitForURL(/\/obras\/[^/]+$/);
  await button('Portafolio de obras').waitFor();
  await page.goBack();
  await home.waitFor();
  await page.goForward();
  await button('Portafolio de obras').waitFor();
  await launcher.click();
  await page.getByRole('button', { name: 'Ver en la app' }).last().click();
  await launcher.waitFor();
  await button('Portafolio de obras').waitFor();

  await button('Más').click();
  await page.getByRole('dialog', { name: 'Todas las secciones' }).getByRole('link', { name: 'Contactos' }).click();
  await button('Crear contacto').waitFor();
  await send('Abre la obra PON-02');
  await page.waitForURL(/\/#obra-/);
  await page.waitForFunction(() => {
    const heading = document.getElementById(location.hash.slice(1))?.querySelector('h3');
    if (!heading || heading.textContent !== 'Obra Poniente') return false;
    const { x, y, height } = heading.getBoundingClientRect();
    return heading.contains(document.elementFromPoint(x + 5, y + height / 2));
  });
  await send('Abre obras');
  await page.waitForURL(origin + '/');
  await page.waitForFunction(() => window.scrollY === 0);

  // Reusing a chat link must restore the linked task even when the URL
  // hasn't changed and the user has since filtered that task out.
  await page.route('**/ai/plan', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await send('Lista el checklist de la partida B-S2 del plan de tres semanas de CORD-01');
  await page.getByRole('log').getByText(/B-S2 · /).last().waitFor();
  const openResult = page.getByRole('button', { name: 'Ver en la app' }).last();
  await openResult.click();
  await page.waitForURL(/\/portafolio\?.*#checklist/);
  const task = main.locator('#checklist').getByText('B-S2', { exact: true });
  await task.waitFor();
  await main.getByLabel('Semana', { exact: true }).selectOption('1');
  await main.locator('#checklist').getByText('B-S1', { exact: true }).waitFor();
  await launcher.click();
  await openResult.click();
  await task.waitFor();
  await page.waitForFunction(() => {
    const checklist = document.getElementById('checklist');
    const top = checklist?.getBoundingClientRect().top;
    return top >= 0 && top < innerHeight / 2;
  });

  await page.route('**/ai/plan', route => route.fulfill({
    json: { tool: 'ask', args: { project: 'CORD-01' } },
  }), { times: 1 });
  await send('¿Qué problemas de abastecimiento o bloqueos críticos hay en Conjunto Cordillera?');
  const citation = page.getByRole('log').getByRole('button', { name: /SEM-01.*OC-412/ }).first();
  await citation.click();
  const blocker = main.locator('[id^=traba-][aria-current=location]').filter({ hasText: 'OC-412' });
  await blocker.waitFor();
  await main.getByRole('searchbox', { name: 'Buscar obra, partida u OC' }).fill('sin resultados');
  await blocker.waitFor({ state: 'hidden' });
  await launcher.click();
  await citation.click();
  await blocker.waitFor();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(origin + '/erp/');
  await main.getByRole('table', { name: 'Bodega', exact: true }).waitFor();
  assert.equal(await link('Abastecimiento ERP').getAttribute('data-active'), 'true');
  await page.goto(origin + '/TRABAS/');
  await main.locator('#bloqueos').waitFor();
  assert.equal(await link('Trabas y Decisiones').getAttribute('data-active'), 'true');

  const missingAsset = await page.request.get(origin + '/assets/previous-build.js');
  assert.equal(missingAsset.status(), 404);
  for (const url of ['/', '/equipo', '/obras/example/decisiones/abc']) {
    const html = await page.request.get(origin + url);
    assert.equal(html.status(), 200);
    assert.match(html.headers()['cache-control'] ?? '', /no-cache|no-store/);
  }
  return 'Navigation · 10 desktop tabs, 10 mobile chatbot commands, project links, history and missing asset recovery passed';
}
