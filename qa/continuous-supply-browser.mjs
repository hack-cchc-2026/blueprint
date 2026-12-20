import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// A fresh tenant with no real destinations. Refuse to enable the rule if either
// transport differs from the simulators selected for this tenant.
export default async function continuousSupply(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = page.request;
  const base = origin + '/api/v1/';
  assert.equal((await (await api.get(base + 'health')).json()).demo, true);
  const slug = 'cs-' + randomUUID();
  const password = 'QA-Coordination2026!';
  const email = slug + '@example.test';
  const setup = await api.post(base + 'auth/register-tenant', { data: {
    companyName: 'QA logística', companySlug: slug, fullName: 'Admin QA', email, password,
    initialProjectName: 'Alameda QA',
  } });
  assert.equal(setup.status(), 201);
  const { accessToken, user } = await setup.json();
  const projectId = user.projectRoles[0].projectId;
  const headers = { Authorization: 'Bearer ' + accessToken };
  const get = async path => (await api.get(base + path, { headers })).json();
  const post = async (path, data) => {
    const res = await api.post(base + path, { headers, data });
    assert.ok(res.ok(), path + ' ' + res.status());
    return res.json();
  };
  for (const path of ['whatsapp/mode', 'voice/mode']) await post(path, {mode:'sim'});
  const { modes } = await get('automations/catalog');
  assert.equal(modes.CALL, 'sim');
  assert.equal(modes.WHATSAPP, 'sim');
  const hours = await api.patch(base + 'projects/' + projectId + '/working-hours', { headers, data: {
    days:['MON','TUE','WED','THU','FRI','SAT','SUN'], start:'00:00', end:'23:59', timezone:'UTC',
  } });
  assert.ok(hours.ok());
  for (const [idx, role] of ['WAREHOUSE_KEEPER','FIELD_WORKER','SITE_CHIEF'].entries()) {
    await post('users', { fullName:'Equipo ' + role, email:idx + '-' + email, password,
      phone:'+5690000001' + idx, projectAssignments:[{projectId,role}] });
  }
  const supplier = await post('contacts', { projectId, name:'Proveedor QA', contactType:'SUPPLIER',
    specialty:'Acero', phone:'+56900000019' });
  const otherSite = await post('projects', { code:'OTRA', name:'Reserva QA' });
  await post('users', { fullName:'Terreno suplente', email:'backup-' + email, password,
    phone:'+56900000016',projectAssignments:[{projectId,role:'FIELD_WORKER'}] });
  await post('users', { fullName:'Trabajador ajeno', email:'other-' + email, password,
    phone:'+56900000017',projectAssignments:[{projectId:otherSite.id,role:'FIELD_WORKER'}] });
  const directory = await get('automations/supply/team?projectId=' + projectId);
  assert.equal(directory.length,4);
  assert.ok(directory.every(p => /^••••\d{4}$/.test(p.phone)));
  const primary = directory.find(p => p.name === 'Equipo FIELD_WORKER');
  await post('contacts', { projectId:otherSite.id, name:'Proveedor ajeno', contactType:'SUPPLIER', phone:'+56900000018' });
  await post('projects/' + projectId + '/material-receipts', {quantity:5,
    material:{kind:'new',name:'Acero',sku:'AC-01',unit:'kg'},idempotencyKey:randomUUID()});
  const upload = await api.post(base + 'planning/weekly/upload', { headers, multipart: {
    projectId, autoDispatch:'true', file:{name:'prueba.csv',mimeType:'text/csv',
      buffer: Buffer.from('WBS,Partida,Material,Cantidad,Unidad\nB,Losa,Acero,20,kg\n')},
  } });
  assert.equal((await upload.json()).alerts[0].shortageQty, 15);
  page.setDefaultTimeout(10_000);
  const button = name => page.getByRole('button',{name,exact:true});
  const navigate = async email => {
    await page.goto(origin);
    await page.locator('form input').first().fill(email);
    await page.locator('form input').nth(1).fill(password);
    await button('Entrar a mi constructora').click();
    await page.getByRole('link',{name:'Automatizaciones'}).click();
  };
  const fits = async (width, section) => {
    await page.setViewportSize({width,height:880});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
    assert.ok(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth), 'Overflow at ' + width);
    if (process.env.QA_SUPPLY_SCREENSHOTS) {
      await page.screenshot({path:process.env.QA_SUPPLY_SCREENSHOTS + '/' + section + '-' + width + '.png',fullPage:true});
    }
  };
  await navigate(email);
  await button('Coordinar abastecimiento').click();
  await page.getByLabel('Obra a vigilar').selectOption(projectId);
  await page.getByLabel('Nombre de la regla').fill('Seguimiento QA');
  const worker = page.getByLabel(/Titular de Obrero/);
  await worker.selectOption(primary.id);
  assert.doesNotMatch(await worker.innerText(),/Trabajador ajeno/);
  await page.getByLabel('Obra a vigilar').selectOption(otherSite.id);
  await worker.locator('option',{hasText:/^Trabajador ajeno/}).waitFor({state:'attached'});
  assert.equal(await worker.inputValue(),'');
  await page.getByLabel('Obra a vigilar').selectOption(projectId);
  await worker.selectOption(primary.id);
  assert.doesNotMatch(await page.getByLabel('Proveedor a consultar').innerText(), /Proveedor ajeno/);
  await page.getByLabel('Proveedor a consultar').selectOption(supplier.id);
  const notify = page.getByRole('checkbox',{name:/Avisar al jefe de obra/});
  assert.equal(await notify.isChecked(),false);
  await notify.check();
  await button('Simular').click();
  const preview = page.getByRole('region',{name:'Destinatarios previstos'});
  await preview.getByText(/Proveedor QA/).first().waitFor();
  assert.match(await preview.innerText(), /Equipo FIELD_WORKER/);
  assert.doesNotMatch(await preview.innerText(), /Terreno suplente|Trabajador ajeno/);
  assert.ok(!(await preview.innerText()).includes(supplier.phone));
  assert.match(await preview.innerText(), /simulad/i);
  assert.equal((await get('automations/supply?projectId=' + projectId)).length,0);
  for (const width of [390,1440]) await fits(width,'preview');
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && r.url() === base + 'automations');
  await button('Guardar').click();
  const rule = await (await saved).json();
  assert.equal(rule.enabled,false);
  assert.equal(rule.continuous,true);
  assert.equal(rule.actions.length,1);
  assert.equal(rule.actions[0].params.notifyChief,true);
  assert.equal(rule.actions[0].params.assignees.FIELD_WORKER,primary.id);
  assert.deepEqual(rule.actions[0].params.channelLadder,['CALL','ESCALATE_INTERNAL']);
  await button('Activar seguimiento').click();
  const approval = page.getByRole('dialog',{name:'Confirmar seguimiento continuo'});
  await approval.getByText(/Proveedor QA/).first().waitFor();
  assert.ok(!(await get('automations')).find(r => r.id === rule.id).enabled);
  await button('Confirmar activación').click();
  await button('Pausar seguimiento').waitFor();
  assert.ok(await button('Ejecutar').isDisabled());
  await button('Reglas').click();
  await page.getByRole('button',{name:/^Seguimiento de obra/}).click();
  const timeline = page.getByRole('region',{name:'Seguimiento de abastecimiento'});
  await timeline.getByText(/15 kg/).first().waitFor({timeout:90_000});
  await timeline.getByRole('heading',{name:/Simulación · .*Acero/}).waitFor();
  await timeline.getByText(/Prioridad \d+/).first().waitFor();
  await timeline.locator('summary').first().waitFor({timeout:75_000});
  await timeline.getByRole('button',{name:'Pausar regla'}).click();
  await timeline.getByText('Regla pausada').first().waitFor();
  const siteSelector = page.getByLabel('Obra en seguimiento');
  await siteSelector.selectOption(otherSite.id);
  await timeline.getByText(/todavía no tiene gestiones/).waitFor();
  assert.doesNotMatch(await timeline.innerText(),/Seguimiento QA|15 kg/);
  for (const width of [390,1440]) {
    await page.setViewportSize({width,height:880});
    await page.reload();
    await page.getByRole('button',{name:/^Seguimiento de obra/}).click();
    await siteSelector.selectOption(projectId);
    await timeline.getByText('Regla pausada').first().waitFor();
    await timeline.getByText(/15 kg/).first().waitFor();
    await timeline.locator('summary').first().click();
    await timeline.getByRole('list').first().waitFor();
    await fits(width,'timeline');
  }
  await timeline.getByRole('button',{name:'Cancelar gestión'}).click();
  await page.getByLabel(/Motivo de la cancelación/).fill('Prueba finalizada en entorno simulado');
  await button('Confirmar cancelación').click();
  await timeline.getByText('Cancelada',{exact:true}).first().waitFor();
  assert.equal((await get('automations/supply?projectId=' + projectId)).length,1);
  await button('Cerrar sesión').click();
  await button('Entrar a mi constructora').waitFor();
  await navigate('1-' + email);
  const edit = button('Ver flujo de Seguimiento QA');
  await edit.waitFor();
  assert.equal(await button('Coordinar abastecimiento').count(),0);
  await edit.click();
  assert.equal(await button('Activar seguimiento').count(),0);
  return 'Continuous supply preview, approval, reload, pause, two widths and field worker permissions passed';
}
