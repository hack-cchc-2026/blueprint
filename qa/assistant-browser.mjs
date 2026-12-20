// Run only against a fresh qa/compose.yaml instance with qa/browser.yaml and the model fixture.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function assistantQA(page, origin = 'http://127.0.0.1:55586') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  page.setDefaultTimeout(9000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const panel = page.getByRole('dialog', { name: 'Destrabito, asistente de obra' });
  const draft = panel.getByRole('textbox', { name: 'Instrucción para el asistente' });
  const see = async (text) => panel.getByText(text).last().waitFor();
  const code = 'QA-' + randomUUID().slice(0, 6).toUpperCase();
  const requests = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.url());
  });
  const changes = () => requests.filter((r) => r.endsWith('/projects')).length;
  const signIn = async (email) => {
    await button('Entrar a mi constructora').waitFor();
    assert.equal(await button('Abrir asistente de obra').count(), 0);
    await page.locator('form input').nth(0).fill(email);
    await page.locator('form input').nth(1).fill('Destraba2026!');
    await button('Entrar a mi constructora').click();
    await button('Abrir asistente de obra').waitFor();
    if (email === 'admin@andes.cl') {
      const owl = button('Abrir asistente de obra');
      assert.equal(await page.locator('.owl-launcher button').count(), 1);
      const box = await owl.boundingBox();
      assert.ok(box.x > 1000 && box.y > 600);
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(320, 260, { steps: 6 });
      await owl.locator('[data-motion="fly-left"]').waitFor();
      await page.mouse.up();
      await page.waitForFunction(() => {
        const button = document.querySelector('.owl-character');
        return button?.closest('[data-corner="top-left"]') && !button.getAnimations().length;
      });
      const landed = await owl.boundingBox();
      assert.ok(landed.x < 40 && landed.y < 110);
      assert.equal(await panel.count(), 0);
      await owl.press('ArrowRight');
      await owl.press('ArrowDown');
      assert.deepEqual(await owl.boundingBox(), box);
    }
    await button('Abrir asistente de obra').click();
    await draft.waitFor();
  };
  const send = async (text) => {
    await draft.fill(text);
    await button('Enviar instrucción').click();
  };
  const signOut = async () => {
    await button('Minimizar asistente').click();
    await button('Cerrar sesión').click();
    await button('Entrar a mi constructora').waitFor();
  };
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto(origin);
  await signIn('admin@andes.cl');
  // Exercise draft review and sprite playback without microphone access.
  await page.evaluate(() => {
    window.SpeechRecognition = class {
      start() {}
      stop() {
        this.onresult({ results: [[{ transcript: 'Lista mis obras' }]] });
        this.onend();
      }
      abort() {}
    };
  });
  await button('Dictar una instrucción').click();
  const listening = panel.locator('[data-motion="listen"]');
  await listening.waitFor();
  const startFrame = await listening.evaluate((el) => el.style.backgroundPosition);
  await page.waitForFunction(
    (initial) => document.querySelector('[data-motion="listen"]')?.style.backgroundPosition !== initial,
    startFrame,
  );
  await button('Detener dictado').click();
  await panel.locator('[data-motion="type"]').waitFor();
  assert.equal(await draft.inputValue(), 'Lista mis obras');
  assert.equal(await panel.locator('.owl-user').count(), 0);
  await button('Enviar instrucción').click();
  // The project picker already contains the same names before the reply.
  const report = panel.locator('.owl-report');
  await report.filter({ hasText: /CORD-01.*PON-02/s }).waitFor();
  assert.ok(await report.locator('ol > li > strong').count() >= 2);
  assert.doesNotMatch(await report.innerText(), /\*\*/);
  await send('Quiero registrar una nueva obra de ensayo');
  await see(/Qué nombre y código/);
  await send('Se llamará Mirador QA, código ' + code);
  await button('Confirmar').waitFor();
  await send('sí');
  await see(/Usa el botón Confirmar/);
  assert.equal(await button('Confirmar').isEnabled(), true);
  assert.equal(changes(), 0);
  await button('Cancelar').click();
  await see('Acción cancelada.');
  assert.equal(changes(), 0);
  await send('Crea una obra Mirador QA con código ' + code);
  await button('Confirmar').click();
  await see(/Obra creada/);
  assert.equal(changes(), 1);
  await page.locator('main').getByText('Mirador QA', { exact: true }).first().waitFor();
  await send('Selecciona la obra CORD-01');
  await see(/Obra de referencia · Conjunto Cordillera/);
  await send('Muestra los edificios');
  await see(/Edificio Norte.*Edificio Sur/s);
  await send('Agrega el edificio Torre A de 8 pisos código ED-A');
  await panel
    .locator('.owl-review')
    .getByText(/8 pisos.*Conjunto Cordillera/s)
    .waitFor();
  await button('Cancelar').click();
  assert.equal(requests.filter((r) => r.endsWith('/buildings')).length, 0);
  await send('Abre contactos');
  await page.waitForURL(origin + '/contactos');
  await button('Abrir asistente de obra').click();
  await send('Lista contactos');
  await panel.locator('.owl-turn:not(.owl-user)').last().waitFor();
  await page.waitForFunction(() => !document.querySelector('.owl-busy'));
  assert.equal(await panel.locator('.owl-error').count(), 0);
  await signOut();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn('auditor@andes.cl');
  assert.equal(await panel.getByText(/Mirador QA/).count(), 0);
  await send('Lista mis obras');
  await report.filter({ hasText: /CORD-01/ }).waitFor();
  assert.doesNotMatch(await panel.innerText(), /PON-02|Mirador QA|Obra Puerto/);
  await send('Crea una obra Mirador QA con código QA-998');
  await see(/No tienes permiso/);
  assert.equal(await button('Confirmar').count(), 0);
  assert.equal(changes(), 1);
  await send('Muestra los edificios de PON-02');
  await see(/No encontré|no tienes acceso/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await signOut();
  await signIn('admin@litoral.cl');
  await send('Lista mis obras');
  await report.filter({ hasText: /Obra Puerto/ }).waitFor();
  assert.doesNotMatch(await panel.innerText(), /CORD-01|PON-02|Mirador QA/);
  await signOut();
  assert.deepEqual(errors, []);
  console.log(
    'Assistant QA passed. Two tenants, admin and auditor, follow-up, cancel, confirmed write, navigation, mobile and session cleanup.',
  );
}
