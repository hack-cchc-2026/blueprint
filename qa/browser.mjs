// Run in a fresh Playwright context against qa/compose.yaml + qa/browser.yaml.
// Delivery failure, retry and simulated outbound checks live in communications-browser.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function browserQA(page, origin = 'http://127.0.0.1:55174') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = origin + '/api/v1/';
  assert.equal((await (await page.request.get(api + 'health')).json()).demo, true);
  page.setDefaultTimeout(8000);
  const tag = randomUUID().slice(0, 8);
  const button = (name, p = page) => p.getByRole('button', { name, exact: true });
  const click = name => button(name).click();
  const navigate = async name => {
    const mobile = page.viewportSize().width <= 950;
    // The browser can resize before React switches from the rail to the dock.
    const nav = page.getByRole('navigation', { name: mobile ? 'Navegación móvil' : 'Secciones' });
    await nav.waitFor();
    const link = nav.getByRole('link', { name, exact: true });
    if (mobile && !(await link.count())) {
      await click('Más');
      const menu = page.getByRole('dialog', { name: 'Todas las secciones' });
      return menu.getByRole('link', { name, exact: true }).click();
    }
    await link.click();
  };
  const see = text => page.getByText(text, { exact: false }).first().waitFor();
  const fields = page.locator('form input');
  const fill = async (...values) => {
    for (const [i, value] of values.entries()) await fields.nth(i).fill(value);
  };
  const signIn = async (p, email, pass = 'Destraba2026!') => {
    const inputs = p.locator('form input');
    await button('Entrar a mi constructora', p).waitFor();
    await inputs.nth(0).fill(email);
    await inputs.nth(1).fill(pass);
    await button('Entrar a mi constructora', p).click();
    await p.locator('main h3').first().waitFor();
  };
  const signOut = async (p = page) => {
    await button('Cerrar sesión', p).click();
    await button('Entrar a mi constructora', p).waitFor();
  };
  const noForeignMessages = async () => {
    const inbox = page.waitForResponse(api + 'whatsapp/messages');
    await navigate('WhatsApp');
    assert.deepEqual(await (await inbox).json(), []);
    await see('Sin conexión');
    assert.equal(await page.getByText(/qa-inbound/).count(), 0);
    assert.equal(await page.getByTitle('Enviar mensaje').count(), 0);
  };

  async function tabs() {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(origin);
    await button('Entrar a mi constructora').waitFor();
    assert.equal(await fields.nth(0).inputValue(), 'admin@andes.cl');
    assert.equal(await fields.nth(1).inputValue(), 'Destraba2026!');
    await click('Cuentas de prueba');
    await page.getByRole('button', { name: /admin@litoral.cl/ }).click();
    await click('Entrar a mi constructora');
    await see('Obra Puerto');
    await noForeignMessages();
    await navigate('Obras y Edificios');
    await click('Nueva obra');
    await fill('TABS-QA', 'Stale draft');
    const second = await page.context().newPage();
    try {
      await second.goto(origin);
      await second.getByText('Obra Puerto', { exact: true }).first().waitFor();
      await signOut(second);
      await button('Entrar a mi constructora').waitFor();
      await signIn(second, 'admin@andes.cl');
      await see('Conjunto Cordillera');
      assert.equal(await button('Guardar').count(), 0);
      assert.doesNotMatch(await page.locator('body').innerText(), /Litoral|Stale draft|Obra Puerto/);
      await see('Constructora Andes SpA');
      await see('5 unidades en bodega');
      await see('Saldo de 15 unidades sin despacho pedido');
    } finally {
      await second.close();
    }
    const status = page.waitForResponse(r => r.url() === api + 'whatsapp/status');
    await navigate('WhatsApp');
    assert.equal((await (await status).json()).info?.pushname, 'QA Test');
    await see('qa-inbound Grupo');
    await see('qa-inbound DM');
  }

  async function recovery() {
    const refresh = page.getByTitle('Actualizar chats');
    for (const endpoint of ['status', 'messages']) {
      const pattern = api + 'whatsapp/' + endpoint;
      const outage = page.getByText(endpoint === 'status' ? 'Sin conexión' : 'No se pudo actualizar la bandeja.');
      await page.route(pattern, route => route.fulfill({ status: 503, json: { message: 'QA outage' } }));
      try {
        await refresh.click();
        await outage.waitFor();
        await see(endpoint === 'status' ? 'qa-inbound Grupo' : 'En línea');
      } finally {
        await page.unroute(pattern);
      }
      await refresh.click();
      await outage.waitFor({ state: 'hidden' });
      await see('En línea');
      await see('qa-inbound Grupo');
    }
  }

  async function responsive() {
    for (const [name, ready] of [
      ['Equipo y permisos', 'Guardar persona'],
      ['Consultas rápidas', 'Asistente activo'],
      ['WhatsApp', 'qa-inbound DM'],
      ['Obras y Edificios', 'Conjunto Cordillera'],
    ]) {
      await navigate(name);
      if (name === 'Equipo y permisos') await click('Agregar persona');
      await see(ready);
      for (const width of [320, 390, 768, 1024, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        const dimensions = await page.locator('main').evaluate(main => [
          document.documentElement.scrollWidth, main.clientWidth, main.scrollWidth,
        ]);
        assert.deepEqual(dimensions, [width, dimensions[1], dimensions[1]], name + ' overflows at ' + width);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }

  async function member() {
    await signOut();
    await signIn(page, 'jefe@andes.cl');
    await see('Conjunto Cordillera');
    assert.equal(await button('Nueva obra').count(), 0);
    assert.equal(await page.getByText('Obra Poniente').count(), 0);
    await navigate('Equipo y permisos');
    await see('solo lectura');
    assert.equal(await button('Agregar persona').count(), 0);
    await navigate('WhatsApp');
    await see('En línea');
    await see('qa-inbound DM');
    assert.equal(await page.getByTitle('Enviar mensaje').count(), 0);
    await signOut();
    await page.reload();
    await button('Entrar a mi constructora').waitFor();
  }

  async function projectNavigation() {
    const dock = page.getByRole('navigation', { name: 'Navegación móvil' });
    await dock.waitFor();
    assert.equal(await dock.getByRole('link').count(), 4);
    assert.ok(await dock.evaluate(node => node.scrollWidth <= node.clientWidth));
    await page.keyboard.press('Control+k');
    const search = page.getByRole('combobox', { name: 'Buscar obra o sección' });
    await search.fill('planificacion');
    await page.getByRole('option', { name: 'Planificación' }).waitFor();
    await search.fill('poniente');
    await search.press('Enter');
    await page.getByRole('button', { name: /PON-02/, pressed: true }).waitFor();
    await page.getByRole('button', { name: /CORD-01/ }).click();
    await page.getByRole('button', { name: /CORD-01/, pressed: true }).waitFor();
    await button('Ampliar plano').first().click();
    const map = page.getByRole('dialog', { name: 'Vista de edificios' });
    await map.getByRole('button', { name: 'Acercar' }).click();
    await map.getByText('ED-N', { exact: true }).click();
    await page.locator('details[open]').getByText('Edificio Norte').waitFor();

    await button('Editar obra').first().click();
    const draft = page.getByLabel('Nombre de la obra', { exact: true });
    await draft.fill('Borrador sin guardar');
    await page.getByRole('button', { name: /PON-02/ }).click();
    await page.getByRole('button', { name: /CORD-01/ }).click();
    assert.equal(await draft.inputValue(), 'Borrador sin guardar');
    await click('Cancelar');

    await click('Más');
    const menu = page.getByRole('dialog', { name: 'Todas las secciones' });
    await menu.getByRole('link', { name: 'Contactos', exact: true }).click();
    await page.getByRole('searchbox').first().waitFor();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('link', { name: /PON-02/ }).click();
    await page.getByRole('button', { name: /PON-02/, pressed: true }).waitFor();
    assert.ok(await page.getByRole('heading', { name: 'Obra Poniente', exact: true })
      .evaluate(node => node.getBoundingClientRect().bottom <= innerHeight));
    await page.setViewportSize({ width: 390, height: 844 });
    await navigate('WhatsApp');
    const conversation = page.locator('aside button').filter({ hasText: 'qa-inbound DM' });
    await conversation.click();
    const draftMessage = page.getByPlaceholder(/^Escribir a/);
    await draftMessage.fill('Borrador local sin enviar');
    await click('Volver a chats');
    await conversation.getByText(/Borrador/).waitFor();
    await conversation.click();
    assert.equal(await draftMessage.inputValue(), 'Borrador local sin enviar');
    await page.goBack();
    await conversation.waitFor();
    await navigate('Obras y Edificios');
    await page.locator('.dx-project').first().waitFor();
  }

  async function register() {
    const field = name => page.locator('form input[name="' + name + '"]');
    const slug = field('companySlug');
    const company = field('companyName');
    const email = tag + '@example.test';
    const password = 'QA-Demo-2026!';
    const finish = async project => {
      await click('Crear constructora');
      await page.getByRole('heading', { name: 'Tu obra está lista' }).waitFor();
      await page.locator('.summary').getByText(project, { exact: true }).waitFor();
      await click('Ver mi obra');
      await page.getByRole('heading', { name: project, exact: true }).waitFor();
    };

    await click('Crear constructora');
    await company.pressSequentially('Constructora Ejemplo');
    const edit = button('Editar identificador');
    assert.match(await edit.innerText(), /constructora-ejemplo/);
    await company.fill('Constructora Pacífico');
    assert.match(await edit.innerText(), /constructora-pacifico/);
    await edit.click();
    await slug.fill('c');
    await click('Continuar');
    await see('Usa entre 2 y 40');
    await slug.fill('andes');
    await company.fill('Empresa Nueva QA SpA');
    assert.equal(await slug.inputValue(), 'andes');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await field('initialProjectName').fill('QA Inicial');
    await click('Continuar');
    await fill('QA Test', email, 'corta');
    await click('Crear constructora');
    await see('Tu contraseña debe tener al menos 8');
    await field('password').fill(password);
    await click('Volver a constructora');
    assert.equal(await slug.inputValue(), 'andes');
    await click('Continuar');
    assert.equal(await field('email').inputValue(), email);
    await click('Crear constructora');
    await see('Ya existe una constructora con ese identificador');
    await slug.fill('nueva-qa-' + tag);
    await click('Continuar');
    assert.equal(await field('password').inputValue(), password);
    await finish('QA Inicial');
    await page.locator('summary').filter({ hasText: 'Edificio 1' }).getByText('5 pisos').waitFor();
    await noForeignMessages();
    await signOut();
    await click('Crear constructora');
    await company.pressSequentially('Constructora Ejemplo ' + tag);
    await field('initialProjectName').fill('QA Ejemplo Norte');
    await click('Continuar');
    await fill('QA Ejemplo', email, password);
    await click('Crear constructora');
    await see('Ya existe una cuenta registrada con ese correo');
    await field('email').fill('qa-ejemplo-' + tag + '@example.test');
    await finish('QA Ejemplo Norte');
  }

  async function projects() {
    const operator = await page.request.post(api + 'auth/login', {
      data: { email: 'qa-ejemplo-' + tag + '@example.test', password: 'QA-Demo-2026!' },
    });
    assert.equal(operator.status(), 201);
    const headers = { Authorization: 'Bearer ' + (await operator.json()).accessToken };
    const allProjects = async () => (await page.request.get(api + 'projects', { headers })).json();
    async function fits(label) {
      for (const width of [320, 390, 768, 1024, 1366]) {
        await page.setViewportSize({ width, height: 844 });
        const layout = await page.locator('main').evaluate(main => ({
          width: document.documentElement.scrollWidth, overflow: main.scrollWidth - main.clientWidth,
          clipped: Array.from(main.querySelectorAll('form button, form label, details[open] dd'))
            .filter(el => el.getClientRects().length && (el.getBoundingClientRect().right > window.innerWidth ||
              el.getBoundingClientRect().left < 0 || el.scrollWidth > el.clientWidth + 1)).map(el => el.textContent),
        }));
        assert.deepEqual(layout, { width, overflow: 0, clipped: [] }, label + ' at width ' + width);
        if (width <= 390) {
          const data = page.locator('details[open] dd');
          if (await data.count()) assert.ok((await data.first().boundingBox()).width >= 145);
        }
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }
    async function conflict(path, action, submit, dismissDraft = true) {
      const remote = await page.request.patch(path, { headers, data: action });
      assert.equal(remote.status(), 200);
      const rejected = page.waitForResponse(r => r.url().split('?')[0] === path &&
        ['DELETE', 'PATCH'].includes(r.request().method()));
      await click(submit);
      assert.equal((await rejected).status(), 409);
      await see('Los datos cambiaron');
      assert.ok(await button(submit).isDisabled());
      if (dismissDraft) page.once('dialog', d => d.accept());
      await click('Cargar versión actual');
      await button('Cargar versión actual').waitFor({ state: 'hidden' });
    }
    await click('Nueva obra');
    await fits('New project');
    await fill('obra-01', 'QA Valle inicial');
    await click('Guardar');
    await see('Ya existe una obra');
    assert.equal(await fields.nth(1).inputValue(), 'QA Valle inicial');
    await fields.nth(0).fill('ui-qa');
    await click('Guardar');
    const action = (name, site = 'QA Valle') => page.locator('div')
      .filter({ has: page.getByRole('heading', { name: site, exact: true }) })
      .filter({ has: button(name) }).last().getByRole('button', { name, exact: true }).click();
    await action('Editar obra', 'QA Valle inicial');
    const site = async () => (await allProjects()).find(p => p.code === 'UI-QA');
    const siteUrl = api + 'projects/' + (await site()).id;
    await page.getByLabel('Nombre de la obra').fill('Outdated name');
    page.once('dialog', d => d.dismiss());
    await action('Cambiar horario', 'QA Valle inicial');
    assert.equal(await page.getByLabel('Nombre de la obra').inputValue(), 'Outdated name');
    await conflict(siteUrl, { siteFixedDailyClp: 1222999 }, 'Guardar cambios');
    assert.equal(await page.getByLabel('Gasto fijo diario (CLP)').inputValue(), '1222999');
    assert.equal(await page.getByLabel('Nombre de la obra').inputValue(), 'QA Valle inicial');
    await page.getByLabel('Nombre de la obra').fill('QA Valle');
    await page.getByLabel('Gasto fijo diario (CLP)').fill('1473000');
    await click('Guardar cambios');
    await see('$1.473.000');
    const building = page.locator('summary').filter({hasText: 'Torre QA'});
    // Keep map interactions local, including when the tile provider is unavailable.
    const tiles = 'https://tile.openstreetmap.org/**';
    const offline = route => route.abort();
    await page.route(tiles, offline);
    const photon = 'https://photon.komoot.io/api/**';
    const lookup = route => {
      const query = new URL(route.request().url()).searchParams.get('q');
      if (query === 'Sin conexión') return route.abort();
      const features = query === 'Plaza de Armas' ? [
        { properties: {name: 'Inválida'}, geometry: {type: 'Point', coordinates: [0, 99]} },
        { properties: {name: query, city: 'Santiago'}, geometry: {type: 'Point', coordinates: [-70.65045, -33.43785]} },
      ] : [];
      return route.fulfill({ json: {features}, headers: {'Access-Control-Allow-Origin': '*'} });
    };
    await page.route(photon, lookup);
    await action('+ Agregar edificio');
    await fits('New building');
    await fill('torre', 'Torre QA', '11');
    const address = page.getByRole('combobox', { name: 'Dirección o referencia' });
    await address.fill('Sin conexión');
    await see('Búsqueda no disponible');
    await address.press('Escape');
    await page.locator('form .maplibregl-canvas').click();
    await page.locator('form .maplibregl-marker').waitFor();
    const latitude = page.getByLabel('Latitud', {exact:true});
    const longitude = page.getByLabel('Longitud', {exact:true});
    assert.ok(await latitude.inputValue() && await longitude.inputValue());
    await click('Quitar punto');
    await address.fill('Plaza de Armas');
    await page.getByRole('option', { name: 'Plaza de Armas, Santiago' }).waitFor();
    await address.press('ArrowDown');
    await address.press('Enter');
    assert.equal(await address.inputValue(), 'Plaza de Armas, Santiago');
    assert.equal(await latitude.inputValue(), '-33.43785');
    assert.equal(await longitude.inputValue(), '-70.65045');
    await page.locator('form .maplibregl-marker').waitFor();
    await click('Guardar');
    await building.getByText('11 pisos').waitFor();
    await action('+ Agregar edificio');
    await fill('torre', 'Duplicado', '11');
    await click('Guardar');
    await see('Ya existe un edificio');
    assert.equal(await fields.nth(1).inputValue(), 'Duplicado');
    await page.reload();
    await action('Cambiar horario');
    await fits('Working hours');
    await page.getByLabel('Inicio jornada').fill('10:10');
    const policy = (await site()).workingHoursJson;
    await conflict(siteUrl + '/working-hours', { ...policy, start: '06:00', holidays: ['2026-01-01'] }, 'Guardar horario');
    assert.equal(await page.getByLabel('Inicio jornada').inputValue(), '06:00');
    const day = value => page.locator('input[name=days][value=' + value + ']');
    for (const checkbox of await page.locator('input[name=days]').all()) await checkbox.uncheck();
    await click('Guardar horario');
    await see('Selecciona al menos un día laboral');
    await day('MON').check();
    await day('SAT').check();
    await page.getByLabel('Inicio jornada').fill('07:20');
    await page.getByLabel('Fin jornada').fill('07:20');
    await click('Guardar horario');
    await see('debe ser distinta');
    await page.getByLabel('Fin jornada').fill('16:40');
    await click('Guardar horario');
    const savedHours = 'Lun, Sáb 07:20–16:40';
    await page.locator('.dx-metrics').getByText(savedHours, { exact: true }).waitFor();
    const { start, end, days, holidays } = (await site()).workingHoursJson;
    assert.deepEqual({ start, end, days, holidays }, {
      start: '07:20', end: '16:40', days: ['MON', 'SAT'], holidays: ['2026-01-01'],
    });
    await page.reload();
    await building.click();
    await page.locator('details[open]').getByText(savedHours, { exact: true }).waitFor();
    await building.getByText('11 pisos').waitFor();
    await fits('Building details');
    await click('Ver en mapa');
    const map = page.getByRole('dialog', { name: 'Ubicación de Torre QA' });
    await map.getByText('Plaza de Armas, Santiago').waitFor();
    await map.getByText('-33.43785, -70.65045').waitFor();
    await map.locator('.maplibregl-marker').waitFor();
    await button('Cerrar', map).click();
    await action('Cambiar horario');
    assert.deepEqual(await page.locator('input[name=days]:checked').evaluateAll(days => days.map(d => d.value)), ['MON', 'SAT']);
    await click('Cancelar');

    await action('Registrar material');
    await fits('New material');
    await fill('QA-CEM', 'Cemento', 'kg', '14.5');
    await click('Registrar entrada');
    await see('14,5 kg en bodega');
    await action('Registrar material');
    await fill('QA-OTHER', 'Other draft', 'lt', '0.125');
    const resource = page.locator('select[name=resourceId]');
    await resource.selectOption({ label: 'QA-CEM · Cemento (kg)' });
    assert.equal(await page.getByLabel('Cantidad recibida (kg)').inputValue(), '');
    await page.getByLabel('Cantidad recibida (kg)').fill('10.5');
    await resource.selectOption('');
    assert.deepEqual(await fields.evaluateAll(inputs => inputs.map(i => i.value)), ['QA-OTHER','Other draft','lt','0.125','']);
    await resource.selectOption({ label: 'QA-CEM · Cemento (kg)' });
    assert.equal(await page.getByLabel('Cantidad recibida (kg)').inputValue(), '10.5');
    await page.getByLabel(/Guía de despacho/).fill('G-450');
    const stock = siteUrl + '/material-receipts';
    const attempts = [];
    const loseResponse = async route => {
      const payload = route.request().postDataJSON();
      attempts.push(payload);
      if (attempts.length === 1) {
        const accepted = await route.fetch();
        assert.equal(accepted.status(), 201);
        await route.fulfill({ status: 503, json: { message: 'QA response lost' } });
      } else await route.continue();
    };
    await page.route(stock, loseResponse);
    await click('Registrar entrada');
    await see('Reintenta con los mismos datos');
    await click('Registrar entrada');
    await see('25 kg en bodega');
    await page.unroute(stock, loseResponse);
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0].guide, 'G-450');
    assert.match(attempts[0].idempotencyKey, /^[a-f\d-]{36}$/);
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal((await site()).stocks[0].availableQty, 25);

    await action('Registrar material');
    await resource.selectOption({ label: 'QA-CEM · Cemento (kg)' });
    await page.getByLabel('Cantidad recibida (kg)').fill('0.001');
    const rejectOnce = async route => {
      attempts.push(route.request().postDataJSON());
      await route.fulfill({ status: 400, json: { message: 'QA input rejected' } });
    };
    await page.route(stock, rejectOnce);
    await click('Registrar entrada');
    await see('QA input rejected');
    await page.getByLabel('Cantidad recibida (kg)').fill('0.002');
    await click('Registrar entrada');
    await button('Registrar entrada').waitFor();
    await page.unroute(stock, rejectOnce);
    assert.equal(attempts.length, 4);
    assert.notEqual(attempts[1].idempotencyKey, attempts[2].idempotencyKey);
    assert.notEqual(attempts[2].idempotencyKey, attempts[3].idempotencyKey);
    await click('Cancelar');

    await click('Editar Torre QA');
    const tower = siteUrl + '/buildings/' + (await site()).buildings[0].id;
    await page.getByRole('spinbutton', { name: 'Pisos', exact: true }).fill('12');
    await conflict(tower, { floors: 13 }, 'Guardar cambios');
    assert.equal(await page.getByRole('spinbutton', { name: 'Pisos', exact: true }).inputValue(), '13');
    await page.getByLabel('Nombre edificio').fill('Torre renovada');
    assert.equal(await latitude.inputValue(), '-33.43785');
    await click('Quitar punto');
    await page.getByRole('spinbutton', { name: 'Pisos', exact: true }).fill('12');
    await click('Guardar cambios');
    await page.locator('summary').filter({ hasText: 'Torre renovada' }).getByText('12 pisos').waitFor();
    assert.equal(await button('Ver en mapa').count(), 0);
    await page.unroute(tiles, offline);
    await page.unroute(photon, lookup);
    await click('Eliminar Torre renovada');
    await conflict(tower, { floors: 14 }, 'Eliminar edificio', false);
    await click('Cancelar');
    await click('Eliminar Torre renovada');
    const failRefresh = route => route.fulfill({ status: 503, json: { message: 'QA refresh failure' } });
    await page.route(api + 'projects', failRefresh, { times: 1 });
    await click('Eliminar edificio');
    await see('Edificio eliminado.');
    await see('Se guardó el cambio');
    assert.ok(await button('Nueva obra').isDisabled());
    await click('Reintentar');
    await button('Editar Torre renovada').waitFor({ state: 'hidden' });
    assert.ok(await button('Nueva obra').isEnabled());
    await page.reload();
    await see('25 kg en bodega');
    await see('$1.473.000');
    assert.equal(await page.getByText('Torre renovada').count(), 0);
  }

  async function team() {
    const email = 'qa.ui-' + tag + '@example.test';
    await navigate('Equipo y permisos');
    await click('Agregar persona');
    await fill('QA Usuaria', email, '+56900000005', 'QA-Acceso-2026');
    await page.locator('form select').nth(1).selectOption({ label: 'QA Valle' });
    await click('Guardar persona');
    const row = page.getByRole('row').filter({ hasText: email });
    await row.getByText('QA Valle', {exact:false}).waitFor();
    await row.locator('select').selectOption('OPERATIONS_MANAGER');
    await see('Permisos actualizados');
    await signOut();
    await signIn(page, email, 'QA-Acceso-2026');
    await see('Gerente de Operaciones');
    await see('QA Valle');
    await see('QA Ejemplo Norte');
    await navigate('Consultas rápidas');
    // This assertion specifically covers the generative path. Supply uses verified facts.
    await page.locator('textarea').first().fill('Mostrar contexto');
    await click('Consultar ahora');
    await see('QA respuesta');
    await click('Clasificar aviso');
    await see('QA material');
    await see('Alerta de Seguridad');
    await signOut();
  }

  await tabs();
  await recovery();
  await responsive();
  await projectNavigation();
  await member();
  await register();
  await projects();
  await team();
  return 'Browser checks passed · cross-tab login, inbox recovery, 20 responsive views, member scope, registration, projects, buildings, receipts, workdays, team and assistant';
}
