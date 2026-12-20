import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function lookaheadBrowser(page, origin) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const base = origin + '/api/v1/';
  assert.equal((await (await page.request.get(base + 'health')).json()).demo, true);
  const slug = 'la-' + randomUUID();
  const email = slug + '@example.test';
  const password = 'QA-Lookahead2026!';
  const setup = await page.request.post(base + 'auth/register-tenant', { data: {
    companyName: 'QA Lookahead', companySlug: slug, fullName: 'Admin QA', email, password,
    initialProjectName: 'Conjunto QA',
  } });
  assert.equal(setup.status(), 201);
  const { accessToken, user } = await setup.json();
  const projectId = user.projectRoles[0].projectId;
  for (const code of ['TA', 'TB']) {
    const res = await page.request.post(base + 'projects/' + projectId + '/buildings', {
      headers: { Authorization: 'Bearer ' + accessToken }, data: { code, name: 'Torre ' + code, floors: 3 },
    });
    assert.equal(res.status(), 201);
  }
  page.setDefaultTimeout(10000);
  await page.goto(origin);
  await page.locator('form input').first().fill(email);
  await page.locator('form input').nth(1).fill(password);
  await page.getByRole('button', {name:'Entrar a mi constructora'}).click();
  await page.getByRole('link', {name:'Planificación', exact:true}).click();
  const field = name => page.getByLabel(name, {exact:true});
  const building = field('Seleccionar edificio');
  const choose = async code => {
    const done = page.waitForResponse(r => r.url().includes('/planning/lookahead/plans?') && r.url().includes('buildingId='));
    await building.selectOption({label:code + ' · Torre ' + code});
    return (await done).json();
  };
  assert.deepEqual(await choose('TA'), []);
  const upload = async (week, name) => {
    const result = page.waitForResponse('**/planning/lookahead/upload');
    await field('Archivo Lookahead').setInputFiles({name:'obra.csv', mimeType:'text/csv',
      buffer:Buffer.from('semana,wbs,tarea\n' + week + ',A1,' + name + '\n' + (week + 3) + ',B1,Revisar terminaciones')});
    const response = await result;
    assert.equal(response.status(), 201);
    const plan = await response.json();
    assert.equal(plan.buildingId, await building.inputValue());
    await page.locator('.dx-week').filter({hasText:'Semana ' + week}).waitFor();
    return plan;
  };
  const initial = await upload(21, 'Preparar radier');
  const filter = field('Semana');
  assert.deepEqual(await filter.locator('option').allTextContents(),
    ['Todas las semanas','Semana 21','Semana 22','Semana 23','Semana 24']);
  await filter.selectOption('23');
  await page.getByText('Sin partidas para estos filtros.').waitFor();
  await filter.selectOption('24');
  await page.getByText('Partidas (1 de 2)').waitFor();
  const latest = await upload(27, 'Revisar radier');
  const history = page.getByRole('combobox', {name:'Historial del edificio'});
  assert.equal(await history.inputValue(), latest.id);
  await history.selectOption(initial.id);
  await page.locator('.dx-week').filter({hasText:'Semana 21'}).waitFor();
  assert.equal(await history.inputValue(), initial.id);
  for (const width of [390, 1440]) {
    await page.setViewportSize({width, height:850});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  assert.deepEqual(await choose('TB'), []);
  await filter.waitFor({ state:'hidden' });
  assert.deepEqual((await choose('TA')).map(p => p.id), [latest.id, initial.id]);
  await page.locator('.dx-week').filter({hasText:'Semana 27'}).waitFor();
  console.log('Lookahead browser · building isolation, revision switch, skipped weeks and two viewport widths passed');
}
