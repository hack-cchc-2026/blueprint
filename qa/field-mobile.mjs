// Disposable QA stack only, after erp-browser loads the three-week plan.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

const button = (tab, name) => tab.getByRole('button', { name, exact: true });

async function fits(tab) {
  const overflow = await tab.locator('html, main, dialog[open]').evaluateAll(nodes =>
    nodes.filter(n => n.scrollWidth > n.clientWidth).map(n => [n.tagName, n.scrollWidth, n.clientWidth]));
  assert.deepEqual(overflow, [], 'Horizontal overflow at ' + tab.viewportSize().width);
}

// Do not auto-scroll on the home screen. Check both geometry and the actual hit target.
async function visible(target, { firstScreen = false, label = false } = {}) {
  await target.waitFor();
  if (!firstScreen) await target.scrollIntoViewIfNeeded();
  const box = await target.evaluate(node => {
    const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(node);
    return {
      width, height, fits: x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight,
      reachable: node.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
      lines: new Set([...text.getClientRects()].map(r => Math.floor(r.top))).size,
      clipped: node.scrollWidth > node.clientWidth,
    };
  });
  const detail = target + ' ' + JSON.stringify(box);
  assert.ok(box.fits && box.reachable && !box.clipped, detail);
  if (label) assert.equal(box.lines, 1, detail);
  else assert.ok(box.height >= 44 && box.width >= 44, detail);
}

async function keyboard(tab, input, value) {
  await input.click();
  // Reduced viewport exercises scrolling while editing. A physical keyboard/IME is a separate check.
  await tab.setViewportSize({ width: tab.viewportSize().width, height: 400 });
  await input.fill(value);
  await visible(input);
  assert.ok(await input.evaluate(n => document.activeElement === n), 'lost focus while typing');
  await fits(tab);
}

async function chief(tab) {
  const refresh = button(tab.locator('#bloqueos'), 'Actualizar');
  // The weekly results arrive above the hash target. The link itself must
  // leave the action reachable without Playwright scrolling to rescue it.
  await tab.locator('#plan-semanal').getByText(/OC-412 · despacho por confirmar/).first().waitFor();
  await visible(refresh, { firstScreen: true });
  // The last visible control above the mobile dock must also accept taps.
  await refresh.evaluate(node => node.scrollIntoView({ block: 'end' }));
  await visible(refresh, { firstScreen: true, label: true });
  const request = tab.waitForResponse('**/planning/portfolio');
  await refresh.click();
  assert.equal((await request).status(), 200);
  await tab.getByRole('link', { name: 'Planificación', exact: true }).click();
  const week = tab.getByLabel('Semana', { exact: true });
  await visible(week);
  await week.selectOption('2');
  await visible(tab.getByText('Conectado', { exact: true }), { label: true });
  const checklist = tab.locator('#checklist');
  await visible(checklist.getByText('Semana 2', { exact: true }), { label: true });
  await checklist.getByText('B-S2', { exact: true }).waitFor();
  await checklist.getByText(/Faltan 1 unidad.*OC-412/).first().waitFor();
  await fits(tab);
}

async function receive(tab) {
  const material = tab.locator('select[name=resourceId]');
  await visible(material);
  const sku = await material.locator('option').filter({ hasText: 'SAN-WC-01' }).getAttribute('value');
  await material.selectOption(sku);
  await keyboard(tab, tab.getByLabel(/Cantidad recibida/), '1');
  const submit = button(tab, 'Registrar entrada');
  await visible(submit);
  await submit.click();
  await tab.getByText(/Entrada registrada en la bodega de Conjunto Cordillera/).waitFor();
}

async function report(tab, width) {
  const dialog = tab.getByRole('dialog');
  const description = 'Simulacro en entorno aislado · ' + width + ' · ' + randomUUID().slice(0, 8);
  await dialog.getByLabel('Frente').fill('Piso 3');
  await dialog.getByLabel('Responsable').selectOption({ index: 1 });
  await keyboard(tab, dialog.getByLabel('Descripción'), description);
  const submit = button(dialog, 'Publicar urgencia');
  await visible(submit);
  await submit.click();
  await tab.getByText(description, { exact: true }).first().waitFor();
  await tab.getByRole('button', { name: /Ver urgencias/ }).click();
  const row = tab.locator('[data-hse-id]').filter({ hasText: description });
  await button(row, 'Acusar recibo').click();
  await button(row, 'Resolver').click();
  await keyboard(tab, row.getByLabel('Motivo de cierre'), 'Termina el simulacro');
  const close = button(row, 'Confirmar cierre');
  await visible(close);
  await close.click();
  await row.getByText('Resuelta', { exact: true }).waitFor({ state: 'attached' });
}

export default async function fieldMobile(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  for (const [role, title, action] of [
    ['jefe', 'Jefe de Obra', 'Ver bloqueos'],
    ['bodega', 'Bodeguero', 'Recibir material'],
    ['prevencion', 'Prevencionista de Riesgos', 'Reportar urgencia'],
  ]) {
    const tab = role === 'jefe' ? page : await page.context().browser().newPage({ isMobile: true, hasTouch: true });
    try {
      tab.setDefaultTimeout(10000);
      await tab.setViewportSize({ width: 390, height: 844 });
      await tab.goto(origin);
      await tab.locator('form input[type=email]').fill(role + '@andes.cl');
      await tab.locator('form input[type=password]').fill('Destraba2026!');
      await button(tab, 'Entrar a mi constructora').click();
      const control = tab.getByRole(role === 'jefe' ? 'link' : 'button', { name: action, exact: true }).first();
      await control.waitFor();
      for (const width of [390, 320, 768]) {
        const shot = async stage => {
          if (width === 390) await tab.screenshot({ path: join(dirname(process.env.QA_SCREENSHOT), role + '-' + stage + '.png') });
        };
        await tab.setViewportSize({ width, height: 844 });
        if (width !== 390) await tab.goto(origin);
        await tab.locator('header').getByText(title + ' · CORD-01', { exact: true }).waitFor();
        await visible(control, { firstScreen: true });
        await fits(tab);
        assert.ok((await tab.locator('nav').first().boundingBox()).height < 100);
        await shot('home');
        await control.click();
        if (role === 'jefe') await tab.locator('#bloqueos').waitFor();
        else if (role === 'bodega') await tab.getByLabel(/Cantidad recibida/).waitFor();
        else await tab.getByRole('dialog').getByLabel('Descripción').waitFor();
        await shot('action');
        if (role === 'jefe') await chief(tab);
        else if (role === 'bodega') await receive(tab);
        else await report(tab, width);
      }
    } finally {
      if (tab !== page) await tab.close();
    }
  }
  return 'Field mobile · site blockers, ERP week 2, receipts and HSE lifecycle at 320/390/768 px with a reduced editing viewport passed';
}
