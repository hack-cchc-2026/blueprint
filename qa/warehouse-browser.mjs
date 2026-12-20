// Run after the ERP walkthrough on the disposable compose stack only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function warehouseBrowser(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = origin + '/api/v1/';
  assert.equal((await (await page.request.get(api + 'health')).json()).demo, true);
  const password = 'Destraba2026!';
  const admin = await page.request.post(api + 'auth/login', { data: { email: 'admin@andes.cl', password } });
  const headers = { Authorization: 'Bearer ' + (await admin.json()).accessToken };
  const site = async () => (await (await page.request.get(api + 'projects', { headers })).json()).find(p => p.code === 'CORD-01');
  const original = await site();
  assert.equal(original.erpReadOnly, true);
  const root = api + 'projects/' + original.id;
  const wc = p => p.stocks.find(s => s.resource.sku === 'SAN-WC-01');
  assert.equal(wc(original).availableQty, 5);
  const preview = async () => {
    const response = await page.request.post(root + '/erp/preview', { headers, multipart: {} });
    assert.equal(response.status(), 200);
    const { orders, items } = await response.json();
    return { orders, items };
  };
  const erp = await preview();
  const front = 'Edificio Norte, piso 4 · QA ' + randomUUID().slice(0, 6);
  const button = (tab, name) => tab.getByRole('button', { name, exact: typeof name === 'string' });
  const signIn = async (tab, email) => {
    tab.setDefaultTimeout(10000);
    await tab.setViewportSize({ width: 390, height: 844 });
    await tab.goto(origin);
    const inputs = tab.locator('form input');
    await inputs.nth(0).fill(email);
    await inputs.nth(1).fill(password);
    await button(tab, 'Entrar a mi constructora').click();
    await tab.getByText('Conjunto Cordillera', { exact: true }).first().waitFor();
  };
  const chief = await page.context().browser().newPage();
  const stock = quantity => page.getByText(quantity + ' unidades en bodega', { exact: true }).waitFor();
  const inbox = page.getByRole('region', { name: 'Despachos internos' });
  const ticket = inbox.getByRole('listitem').filter({ hasText: front });
  try {
    await signIn(chief, 'jefe@andes.cl');
    await button(chief, /Despachos internos/).click();
    await button(chief, 'Solicitar a bodega').click();
    await chief.getByLabel('Material solicitado').selectOption(wc(original).resource.id);
    await chief.getByLabel('Frente de trabajo').fill(front);
    await chief.getByLabel(/Cantidad solicitada/).fill('3');
    await button(chief, 'Registrar solicitud').click();
    await chief.getByText(front, { exact: true }).waitFor();
    assert.equal(await button(chief, 'Registrar entrega').count(), 0);
    await signIn(page, 'bodega@andes.cl');
    const receive = button(page, 'Recibir material');
    await receive.waitFor();
    const bounds = await receive.boundingBox();
    assert.ok(bounds.height >= 44 && bounds.y + bounds.height <= 844, 'receipt should be visible on the first screen');
    for (const hidden of ['Registrar material', 'Solicitar despacho', 'Editar obra', 'Nueva obra', 'Solicitar a bodega']) {
      assert.equal(await button(page, hidden).count(), 0);
    }
    await receive.click();
    assert.equal(await page.locator('option[value=""]').filter({hasText:'Nuevo material'}).count(), 0);
    await page.locator('select[name=resourceId]').selectOption(wc(original).resource.id);
    const order = page.locator('select[name=purchaseOrderId]');
    const guide = page.getByLabel(/Guía de despacho/);
    await order.selectOption(original.purchaseOrders.find(o => o.poNumber === 'OC-412').id);
    assert.equal(await guide.evaluate(input => input.required), true);
    await guide.fill('G-180');
    await page.getByLabel(/Cantidad recibida/).fill('3');
    // Inspect the order payload without consuming the shared demo order.
    const attempt = page.waitForRequest(root + '/material-receipts');
    await page.route(root + '/material-receipts', route => route.fulfill({status:409,json:{message:'Orden cambió en QA'}}), {times:1});
    await button(page, 'Registrar entrada').click();
    const input = (await attempt).postDataJSON();
    assert.equal(input.purchaseOrderId, original.purchaseOrders.find(o => o.poNumber === 'OC-412').id);
    assert.equal(input.guide,'G-180');
    await page.getByText('Orden cambió en QA').waitFor();
    await order.selectOption('');
    await guide.fill('');
    assert.equal(await guide.evaluate(input => input.required), false);
    await button(page, 'Registrar entrada').click();
    await stock(8);
    await page.getByText(/Conciliación ERP pendiente · 3 unidades/).waitFor();
    await ticket.getByLabel(/Cantidad a entregar/).fill('2');
    // The issue committed even though its response was lost. Retrying must return the same receipt.
    const attempts = [];
    const pattern = root + '/internal-dispatches/*';
    await page.route(pattern, async route => {
      attempts.push(route.request().postDataJSON());
      if (attempts.length > 1) return route.continue();
      const accepted = await route.fetch();
      assert.equal(accepted.status(), 200);
      await route.fulfill({ status: 503, json: { message: 'QA response lost' } });
    });
    await button(ticket, 'Registrar entrega').click();
    await inbox.getByText(/Reintenta con los mismos datos/).waitFor();
    await button(ticket, 'Registrar entrega').click();
    await stock(6);
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[0], attempts[1]);
    await page.unroute(pattern);
    await page.reload();
    await stock(6);
    await ticket.getByText('Parcial', { exact: true }).waitFor();
    assert.equal(await ticket.getByLabel(/Cantidad a entregar/).inputValue(), '1');
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    const after = await site();
    assert.equal(wc(after).pendingErpReceiptQty, 3);
    assert.equal(wc(after).availableQty, 6);
    assert.deepEqual(after.purchaseOrders, original.purchaseOrders);
    assert.deepEqual(await preview(), erp);
    await button(ticket, 'Registrar entrega').click();
    await stock(5);
    await chief.reload();
    await button(chief, /Despachos internos/).click();
    await chief.getByText(/Atendidas \(/).click();
    await chief.getByRole('listitem').filter({ hasText: front }).getByText('Atendida', { exact: true }).waitFor();
    return 'Warehouse mobile · chief request, receipt, partial issue 5 + 3 − 2 = 6 after reload, lost response retry, ERP separation and completion passed';
  } finally {
    await chief.close();
  }
}
