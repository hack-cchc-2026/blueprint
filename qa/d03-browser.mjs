import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export default async function projectQA(page, origin = 'http://127.0.0.1:55176') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const base = origin + '/api/v1/';
  const request = page.request;
  assert.equal((await (await request.get(base + 'health')).json()).demo, true);
  const slug = 'qa-' + randomUUID();
  const password = 'Prueba2026!';
  const email = slug + '@example.com';
  const create = await request.post(base + 'auth/register-tenant', { data: {
    companyName: 'Constructora Los Robles', companySlug: slug, fullName: 'Elena Fuentes',
    email, password, initialProjectName: 'Edificio Las Araucarias',
  } });
  assert.equal(create.status(), 201);
  const { accessToken, user } = await create.json();
  const headers = { Authorization: 'Bearer ' + accessToken };
  const projectId = user.projectRoles[0].projectId;
  const url = origin + '/obras/' + projectId;
  const btn = name => page.getByRole(['Planificación','Equipo y permisos'].includes(name) ? 'link' : 'button', { name, exact:true });
  const field = name => page.getByLabel(name, { exact:true });
  const see = text => page.getByText(text, { exact:true }).first().waitFor();
  const fits = async () => {
    for (const width of [320, 390, 768, 1024, 1366]) {
      await page.setViewportSize({ width, height: 926 });
      assert.ok(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth), 'overflow at ' + width);
    }
  };
  const login = async mail => {
    await btn('Entrar a mi constructora').waitFor();
    await page.locator('form input').first().fill(mail);
    await page.locator('form input').nth(1).fill(password);
    await btn('Entrar a mi constructora').click();
    await btn('Planificación').waitFor();
  };
  page.setDefaultTimeout(6000);
  await page.goto(origin);
  await login(email);
  await btn('Planificación').click();
  await btn('Edificio Las Araucarias').click();
  await btn('Crear línea base').click();
  await page.getByText(/La Gantt usa días corridos/).waitFor();
  await field('Inicio de obra').fill('2027-03-01');
  await field('Fecha de corte').fill('2027-03-04');
  await field('Costo diario en CLP').fill('1450000');
  const task = async (wbs, name, duration, parents = '') => {
    await field('WBS').last().fill(wbs);
    await field('Nombre de partida').last().fill(name);
    await field('Días').last().fill(String(duration));
    await field('Predecesoras').last().fill(parents);
  };
  await task('01','Excavación', 5);
  await btn('Agregar partida').click();
  await task('02','Fundaciones', 8, '01');
  await btn('Agregar partida').click();
  await task('03','Instalaciones', 4, '01');
  await fits();
  await btn('Publicar línea base').click();
  await see('Plan vigente · v1');
  await page.reload();
  await page.getByRole('button', { name: /^01 · Excavación/ }).waitFor();
  await see('UF pendiente');
  await btn('Nueva versión').click();
  await field('Días').nth(1).fill('11');
  await field('UF al corte en CLP').fill('42381,67');
  await field('Fuente de la UF').fill('Ejemplo de prueba');
  await btn('Agregar partida').click();
  await task('04','Inspección', 0, '02, 03');
  await btn('Publicar versión').click();
  await see('Plan vigente · v2');
  await page.reload();
  await see('$4.350.000');
  await page.getByRole('button', { name: /^04 · Inspección/ }).click();
  await see('Nueva partida');
  assert.equal(await btn('Simular flete').count(), 0);
  assert.equal(await page.getByText('Datos simulados').count(), 0);
  await fits();
  await page.screenshot({ path: process.env.QA_SCREENSHOT || 'qa/evidence/d03-publication.png' });
  // Another publisher wins while SSE refreshes the open draft.
  await btn('Nueva versión').click();
  const endpoint = base + 'planning/projects/' + projectId;
  const { current } = await (await request.get(endpoint, {headers})).json();
  const { version, authorId, createdAt, ...plan } = current;
  assert.equal((await request.post(endpoint + '/plans', {headers, data:{...plan, expectedVersion:version}})).status(),201);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('destraba:sse-event',{detail:{type:'constraint_created'}})));
  await see('Plan vigente · v3');
  const attempt = page.waitForResponse(r => r.url() === endpoint + '/plans');
  await btn('Publicar versión').click();
  assert.equal((await attempt).status(),409);
  await btn('Cancelar').click();
  await btn('Portafolio de obras').click();
  await see('$4.350.000');
  const viewer = await request.post(base + 'users', { headers, data: {
    email: 'aud-' + email, password, fullName:'Auditor Obra',
    projectAssignments:[{ projectId, role:'AUDITOR_ITO' }],
  } });
  assert.equal(viewer.status(), 201);
  const auditor = await viewer.json();
  await btn('Equipo y permisos').click();
  await btn('Agregar persona').click();
  assert.equal(await page.locator('input[type=password]').inputValue(), '');
  await btn('Cancelar').click();
  await btn('Editar obras de Auditor Obra').click();
  await field('Cargo 1').selectOption('SITE_CHIEF');
  await btn('Guardar cargos').click();
  await see('Permisos actualizados.');
  await btn('Editar obras de Auditor Obra').click();
  await field('Cargo 1').selectOption('AUDITOR_ITO');
  await btn('Guardar cargos').click();
  await see('Permisos actualizados.');
  await btn('Cerrar sesión').click();
  await login(auditor.email);
  await page.goto(url);
  await see('Plan vigente · v3');
  assert.equal(await btn('Nueva versión').count(), 0);
  const revoke = await request.patch(base + 'users/' + auditor.id + '/roles', {
    headers, data: { projectAssignments:[] },
  });
  assert.equal(revoke.status(), 200);
  await btn('Actualizar').click();
  await see('Obra no disponible');
  assert.equal(await page.getByText('Excavación').count(), 0);
  return 'D03 browser passed';
}
