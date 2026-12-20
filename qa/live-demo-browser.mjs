import assert from 'node:assert/strict';

// Only a disposable QA workspace and intercepted requests can use this fixture.
export default async function liveDemo(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  page.setDefaultTimeout(10000);
  const key = 'a'.repeat(64);
  const at = new Date().toISOString();
  const contact = {
    chief: 'Claudio · Jefatura',
    store: 'Pancho · Bodega',
    supplier: 'Miguel · Proveedor',
  };
  const work = {
    name: 'Edificio Alerce',
    task: 'Revestimiento en segundo piso',
    material: 'Cerámicos esmaltados',
    required: 42,
    stock: 8,
    schedule: { wbs: 'REV-02', start: '2026-12-24', durationDays: 3 },
  };
  const record = [
    { role: 'WAREHOUSE_KEEPER', text: 'Si hay todo disponible' },
    { role: 'WAREHOUSE_CLARIFY', text: '5', quantity: { label: '5 unidades', value: 5, comparable: true } },
    { role: 'SUPPLIER_CALL', text: 'Tengo disponibilidad en tres días.' },
    { role: 'CHIEF_DECISION', text: '2' },
  ];
  const sent = (text) => ({ text, at, delivered: true });
  const hello = (name) => `👋 Hola ${name}, soy el asistente de Dextraba.\n\n`;
  const figures =
    '• *Partida* · REV-02 · Revestimiento en segundo piso\n• *Material* · Cerámicos esmaltados\n' +
    '• *Plan* · 42 unidades\n• *En bodega* · 8 unidades\n• *Por cubrir* · 34 unidades\n\n';
  const messages = {
    CHIEF_DECISION: sent(
      hello('Claudio') +
        '*📋 Decisión de jefatura · Edificio Alerce*\n\n📞 *Miguel · Cerámicos esmaltados*\nDisponibilidad en tres días.\n\n📦 *Bodega* · Registro de 8 unidades. Pancho informó 5 unidades (3 unidades menos).\n📋 *Plan semanal* · 42 unidades. Por cubrir según el conteo físico · 37 unidades.\n\n💬 *¿Qué decisión dejamos registrada?*\n1. Revisar el stock de bodega.\n2. Revisar el faltante del plan semanal.\n3. Revisar ambos datos.\n4. Evaluar una propuesta interna.\n5. Dejar en pausa.',
    ),
    CHIEF_PLAN_ACK: sent(
      '*Edificio Alerce*\n✅ Registramos tu decisión · Revisar el faltante del plan semanal. El ensayo terminó. ¡Gracias por tu ayuda! 🙌',
    ),
    WAREHOUSE_KEEPER: sent(
      hello('Pancho') +
        '*📦 Revisión de bodega · Edificio Alerce*\n' +
        figures +
        '💬 ¿Cuánto material hay disponible físicamente? Avísame si queda alguna guía por ingresar.',
    ),
    WAREHOUSE_CLARIFY: sent('*Edificio Alerce*\n💬 ¿Qué cantidad hay físicamente en bodega?'),
    WAREHOUSE_KEEPER_ACK: sent(
      '*Edificio Alerce*\n✅ Recibimos tu respuesta sobre Cerámicos esmaltados.\nRegistramos 5 unidades en bodega.\n¡Gracias por tu ayuda! 🙌',
    ),
  };
  const steps = record.map((s) => ({
    stage: s.role,
    channel: s.role === 'SUPPLIER_CALL' ? 'CALL' : 'WHATSAPP',
    message: messages[s.role],
    evidence: true,
    status: 'REPLIED',
    at,
  }));
  steps.splice(2, 0, {
    stage: 'WAREHOUSE_KEEPER_ACK',
    channel: 'WHATSAPP',
    status: 'SENT',
    message: messages.WAREHOUSE_KEEPER_ACK,
    at,
  });
  steps.push(
    { stage: 'CHIEF_PLAN', channel: 'INTERNAL', status: 'FIELD', at },
    { stage: 'CHIEF_PLAN_ACK', channel: 'WHATSAPP', status: 'SENT', message: messages.CHIEF_PLAN_ACK, at },
  );
  const state = {
    skipField: true,
    followup: true,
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
            stage: 'CHECK_STOCK',
            owner: 'Jefatura',
            steps: steps.slice(0, 1).map((s) => ({ ...s, status: 'SENT', evidence: false })),
          },
        ],
        calls: [],
      });
      return route.fulfill({ status: 204 });
    }
    const replies = record.filter((r) => state.cases[0]?.steps.some((s) => s.stage === r.role && s.evidence));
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
    for (const text of [
      work.task,
      work.material,
      'Ensayo del',
      'Ver ensayo anterior',
      'Ocultar demo',
      'Ensayo cerrado',
    ])
      assert.equal(await heading.getByText(text).count(), 0, text);
  };
  await checkHeader();
  assert.equal(await page.getByText(/Vista simulada|El agente verifica el stock/).count(), 0);
  assert.equal(await print.count(), 0);
  assert.ok(!(await page.evaluate((k) => JSON.stringify([localStorage, sessionStorage]).includes(k), key)));
  const toggle = page.getByRole('switch', { name: 'Planificación de obra' });
  const plan = page.getByRole('region', { name: 'Planificación de obra' });
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await plan.isVisible(), false);
  await toggle.click();
  await plan.getByText(work.task).waitFor();
  await plan.getByText('34 unidades por cubrir').waitFor();
  assert.equal(await plan.locator('time').count(), 21);
  assert.equal(await plan.locator('ol li').count(), 10);
  const featured = plan.locator('[data-featured=true] [role=img]');
  assert.equal(await featured.evaluate((el) => el.style.gridColumn), '11 / span 3');
  assert.equal(await button(start).isVisible(), false);
  assert.equal(await page.locator('.dx-demo-layout').isVisible(), false);
  await toggle.click();
  assert.equal(await plan.isVisible(), false);
  await button(start).waitFor();
  await button(start).click();
  await page.getByText(/Pancho y Claudio recibirán mensajes reales/).waitFor();
  await button('Cancelar').click();
  assert.deepEqual(posts, []);
  await button(start).click();
  await page.getByRole('dialog').getByRole('button', { name: start }).click();
  const chat = page.getByRole('region', { name: 'Conversaciones de WhatsApp' });
  const phones = chat.getByRole('region');
  assert.equal(await phones.count(), 2);
  const phoneCall = page.getByRole('region', { name: contact.supplier, exact: true });
  await phoneCall.getByText('Llamada pendiente').waitFor();
  const chief = chat.getByRole('region', { name: contact.chief, exact: true });
  await chief.getByText('Sin mensajes todavía').waitFor();
  const store = chat.getByRole('region', { name: contact.store, exact: true });
  await store.getByText(/Hola Pancho/).waitFor();
  assert.equal(await page.locator('.dx-demo-person').count(), 3);
  assert.equal(
    await page
      .locator('.dx-demo')
      .getByText(/Cristopher|Terreno/i)
      .count(),
    0,
  );
  const outbound = store.locator('.dx-demo-out p');
  assert.equal(await outbound.textContent(), messages.WAREHOUSE_KEEPER.text.replaceAll('*', ''));
  assert.equal(await outbound.locator('strong').first().textContent(), '📦 Revisión de bodega · Edificio Alerce');
  assert.equal(await chat.getByText(/Resumen para/).count(), 0);
  const flight = page.locator('.dx-demo-flight[data-role="store"][data-kind="sent"]');
  await flight.waitFor({ state: 'attached' });
  const motion = await page.evaluate(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const animation = await flight.evaluateHandle((node) => node.getAnimations()[0]);
  if (motion) assert.ok(await animation.evaluate((a) => a?.animationName === 'dx-demo-travel'));
  else assert.equal(await flight.isVisible(), false);
  await toggle.click();
  assert.equal(await chat.isVisible(), false);
  Object.assign(state.cases[0], {
    stage: 'CONTACT_SUPPLIER',
    steps: [...steps.slice(0, 3), { ...steps[3], status: 'PENDING', evidence: false }],
  });
  state.calls = [{ status: 'ringing', at }];
  await plan.getByText('37 unidades por cubrir').waitFor();
  assert.equal(await phoneCall.isVisible(), false);
  await plan.getByText('Cobertura según conteo físico').waitFor();
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-gantt.png', fullPage: true });
  await toggle.click();
  await phoneCall.getByText('Llamando').waitFor();
  const connectedAt = new Date(Date.now() - 13000).toISOString();
  const transcript = [
    { role: 'assistant', text: 'Hola, Miguel. Soy el agente de Dextraba. ¿Tienes cerámicos esmaltados disponibles?' },
    { role: 'user', text: 'Tengo disponibilidad' },
  ];
  state.calls = [{ status: 'in-progress', at, connectedAt, transcript }];
  assert.equal(await plan.isVisible(), false);
  await page.locator('.dx-demo-stock').getByText('37 unidades', { exact: true }).waitFor();
  await store.getByText(record[0].text).waitFor();
  await store.getByText(record[1].text, { exact: true }).waitFor();
  await store.getByText(/Recibimos tu respuesta/).waitFor();
  if (motion) await flight.first().waitFor({ state: 'detached' });
  await animation.dispose();
  await page.locator('.dx-demo-person[data-calling="true"]').getByText('Miguel', { exact: true }).waitFor();
  assert.equal(await page.locator('.dx-demo-flight[data-live="true"][data-kind="call"]').count(), 1);
  await page.getByText('1/3 respondieron').waitFor();
  await chief.getByText('Sin mensajes todavía').waitFor();
  assert.equal(await store.getByText(/Hola Claudio/).count(), 0);
  assert.equal(await chief.getByText(/Hola Pancho/).count(), 0);
  assert.equal(await outbound.count(), 3);
  await checkHeader();
  assert.equal(await print.count(), 0);
  await phoneCall.getByText('En curso').waitFor();
  await phoneCall.getByText(transcript[0].text).waitFor();
  await phoneCall.getByText(transcript[1].text, { exact: true }).waitFor();
  const timer = phoneCall.getByRole('timer');
  const firstTime = await timer.innerText();
  assert.match(firstTime, /^00:[1-5]\d$/);
  transcript[1].text = record[2].text;
  transcript.push({ role: 'assistant', text: '¿En qué horario podrías hacer la entrega?' });
  await phoneCall.getByText(record[2].text, { exact: true }).waitFor();
  await page.waitForFunction(
    (value) => document.querySelector('.dx-demo-call [role=timer]')?.innerText !== value,
    firstTime,
  );
  assert.equal(await phoneCall.locator('[data-speaker=user]').count(), 1);
  assert.equal(await chat.getByText(record[2].text).count(), 0);
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-active.png', fullPage: true });
  const conversation = phoneCall.getByRole('list');
  transcript.push({ role: 'user', text: 'Podría ser el jueves por la mañana. '.repeat(30) });
  await phoneCall.getByText(/Podría ser el jueves/).waitFor();
  assert.ok(
    await conversation.evaluate((el) => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1),
  );
  await conversation.evaluate((el) => {
    el.scrollTop = 0;
  });
  transcript.at(-1).text += 'Te lo confirmo.';
  await phoneCall.getByText(/Te lo confirmo/).waitFor();
  assert.equal(await conversation.evaluate((el) => el.scrollTop), 0);
  transcript.pop();
  assert.equal(
    await page
      .locator('.dx-demo')
      .getByText(/gpt-live-1\.2|Prueba de coordinación|sin pedido real/i)
      .count(),
    0,
  );
  const pause = 'Finalizar seguimiento';
  await button(pause).click();
  await button('Cancelar').click();
  assert.deepEqual(posts, ['start']);
  // The call ends first. Only the chief's decision should finish the demo.
  const ended = new Date(Date.parse(connectedAt) + 25000).toISOString();
  state.calls = [{ status: 'completed', at, connectedAt, ended, reply: true, transcript }];
  state.cases[0] = { stage: 'REVIEW', steps: [...steps.slice(0, 4), { ...steps[4], status: 'SENT', evidence: false }] };
  await chief.getByText(/¿Qué decisión dejamos registrada/).waitFor();
  await page.getByText('2/3 respondieron').waitFor();
  await phoneCall.getByText('Finalizada').waitFor();
  assert.equal(await timer.innerText(), '00:25');
  assert.equal(await phoneCall.getByText(record[2].text).count(), 1);
  assert.equal(await print.count(), 0);
  await page.locator('.dx-demo-flight[data-role="chief"][data-kind="sent"]').last().waitFor({ state: 'attached' });
  assert.equal(await store.getByText(/¿Qué decisión dejamos registrada/).count(), 0);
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
  await print.waitFor();
  await page.getByText('3/3 respondieron').waitFor();
  await chief.getByText('2', { exact: true }).waitFor();
  await chief.getByText(/Registramos tu decisión/).waitFor();
  for (const [phone, name] of [
    [store, 'Pancho'],
    [chief, 'Claudio'],
  ]) {
    const texts = await phone.locator('.dx-demo-out p').allTextContents();
    assert.equal(texts.length, name === 'Pancho' ? 3 : 2);
    assert.ok(texts.every((text) => !text.includes('Alerta de abastecimiento')));
    assert.ok(texts[0].startsWith(hello(name)));
    assert.ok(texts.slice(1).every((text) => !text.includes('soy el asistente de Dextraba')));
  }
  assert.equal(await page.locator('.dx-demo-person[data-calling="true"]').count(), 0);
  assert.equal(await page.locator('.dx-demo-flight[data-live="true"]').count(), 0);
  assert.equal(await chat.getByText(record[2].text).count(), 0);
  await page.locator('.dx-demo-call').getByText(record[2].text).waitFor();
  await page.getByText('3 unidades menos', { exact: true }).waitFor();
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
  for (const width of [1360, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // Allow the diagram's ResizeObserver to recalculate its animated paths.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
    const phone = await store.boundingBox();
    const map = await page.locator('.dx-demo-map').boundingBox();
    const other = await chief.boundingBox();
    const voice = await phoneCall.boundingBox();
    if (width === 1360) assert.ok(voice.x + voice.width < map.x);
    if (width >= 1024) {
      assert.ok(other.x + other.width < voice.x);
      assert.equal(voice.y, phone.y);
      assert.equal(voice.height, phone.height);
    } else assert.ok(other.y + other.height < voice.y);
    assert.ok(width > 600 ? phone.x + phone.width < other.x : phone.y + phone.height < other.y);
    if (process.env.QA_DEMO_SCREENSHOTS)
      await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-' + width + '.png', fullPage: true });
    await toggle.click();
    assert.equal(await chat.isVisible(), false);
    assert.equal(await page.locator('.dx-demo-map').isVisible(), false);
    assert.ok(
      await plan
        .locator('ol [role=img]')
        .evaluateAll((bars) =>
          bars.every((bar) => bar.getBoundingClientRect().width > 0 && bar.getBoundingClientRect().right <= innerWidth),
        ),
    );
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
    assert.ok(
      await featured.evaluate((el) => {
        const bar = el.getBoundingClientRect();
        const label = el.closest('li').firstElementChild.getBoundingClientRect();
        return bar.left >= label.right && bar.right <= innerWidth;
      }),
    );
    if (process.env.QA_DEMO_SCREENSHOTS)
      await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-gantt-' + width + '.png', fullPage: true });
    await toggle.click();
    await chief.getByText(/Registramos tu decisión/).waitFor();
  }
  // Old event text remains intact in storage but omits the former notice on screen.
  const initialMessage = steps[0].message;
  const originalText = initialMessage.text;
  const oldAck = messages.CHIEF_PLAN_ACK.text;
  messages.CHIEF_PLAN_ACK.text = hello('Claudio') + oldAck + ' Histórico';
  initialMessage.text =
    originalText.replace('Dextraba.', 'Dextraba. Prueba de coordinación, sin pedido real.') + '\nHistórico';
  await page.getByRole('button', { name: /Actualizado a las/ }).click();
  await store.getByText(/Histórico/).waitFor();
  assert.equal(await store.getByText(/Prueba de coordinación|sin pedido real/).count(), 0);
  await chief.getByText(/Histórico/).waitFor();
  assert.equal(await chief.getByText(/Hola Claudio/).count(), 1);
  messages.CHIEF_PLAN_ACK.text = oldAck;
  initialMessage.text = originalText;
  // A long brief must scroll within its phone and be fully visible in the printed report.
  const brief = steps.find((step) => step.stage === 'WAREHOUSE_KEEPER_ACK');
  const original = brief.message.text;
  brief.message.text = 'Informe de bodega\n' + 'Revisar la cantidad disponible.\n'.repeat(35);
  await page.getByRole('button', { name: /Actualizado a las/ }).click();
  await store.getByText(/Informe de bodega/).waitFor();
  const isScrollable = (node) => node.scrollHeight > node.clientHeight;
  assert.ok(await store.getByRole('list').evaluate(isScrollable));
  await page.emulateMedia({ media: 'print' });
  assert.equal(await store.getByRole('list').evaluate(isScrollable), false);
  await page.emulateMedia({ media: 'screen' });
  brief.message.text = original;
  const reset = 'Reiniciar ensayo';
  await button(reset).click();
  await page.getByText(/WhatsApp conservará su sesión/).waitFor();
  await button('Cancelar').click();
  assert.deepEqual(posts, ['start']);
  await button(reset).click();
  await page.getByRole('dialog').getByRole('button', { name: reset }).click();
  await button('Activar seguimiento').waitFor();
  assert.deepEqual(posts, ['start', 'reset']);
  assert.equal(await page.getByText(record[0].text, { exact: true }).count(), 0);
  assert.equal(await chat.getByText('Sin mensajes todavía').count(), 2);
  await phoneCall.getByText('Llamada pendiente').waitFor();
  assert.equal(await phoneCall.getByText(record[2].text).count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.QA_DEMO_SCREENSHOTS)
    await page.screenshot({ path: process.env.QA_DEMO_SCREENSHOTS + '-reset.png', fullPage: true });
  await checkHeader();
  assert.equal(await print.count(), 0);
  // A new web bundle must not start a backend that includes the field contact during a rolling deployment.
  state.skipField = false;
  await page.getByRole('button', { name: /Actualizado a las/ }).click();
  await page.getByText(/aún no está configurado/).waitFor();
  assert.ok(await button('Activar seguimiento').isDisabled());
  state.skipField = true;
  await page.goto(origin + '/automatizaciones?demo=obra#operador=' + key);
  await button('Activar seguimiento').waitFor();
  assert.equal(page.url(), origin + '/live-demo');
  await page.goto(origin + '/automatizaciones');
  await button('Demo en vivo').click();
  await page.getByLabel('Llave del operador').waitFor();
  assert.equal(page.url(), origin + '/live-demo');
  assert.deepEqual(posts, ['start', 'reset']);
}
