import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// With the isolated QA stack, run this on a fresh Playwright page.
export default async function weeklyBrowser(page, origin = 'http://127.0.0.1:55174') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const base = origin + '/api/v1/';
  const api = page.request;
  assert.equal((await (await api.get(base + 'health')).json()).demo, true);
  const slug = 'wk-' + randomUUID();
  const password = 'QA-Weekly2026!';
  const email = slug + '@example.test';
  const registration = await api.post(base + 'auth/register-tenant', {data: {
    companyName:'QA Semanal',companySlug:slug,fullName:'Admin semanal',email,password,initialProjectName:'Primera obra',
  }});
  assert.equal(registration.status(),201);
  const {accessToken,user} = await registration.json();
  const headers = {Authorization:'Bearer ' + accessToken};
  const first = user.projectRoles[0].projectId;
  const creation = await api.post(base + 'projects', {headers,data:{code:'SEC',name:'Segunda obra'}});
  assert.equal(creation.status(),201);
  const second = (await creation.json()).id;
  page.setDefaultTimeout(8000);
  await page.goto(origin);
  await page.locator('form input').first().fill(email);
  await page.locator('form input').nth(1).fill(password);
  await page.getByRole('button',{name:'Entrar a mi constructora'}).click();
  await page.getByRole('link',{name:'Trabas y Decisiones'}).click();
  const project = page.getByRole('combobox',{name:'Obra', exact:true});
  const input = page.getByLabel('Archivo de planificación semanal');
  const submit = page.getByRole('button',{name:'Subir plan'});
  const approve = page.getByRole('button',{name:'Autorizar despacho'});
  const upload = async name => {
    const data = await readFile(new URL('../datasets/' + name,import.meta.url));
    await input.setInputFiles({name:name.split('/').at(-1),mimeType:name.endsWith('csv')?'text/csv':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:data});
    const review = page.waitForResponse(r => r.url() === base+'planning/weekly/review');
    await page.getByRole('button', {name:'Revisar archivo'}).click();
    assert.equal((await review).status(),201);
    const consent = page.getByRole('checkbox',{name:'Autorizar avisos y automatizaciones de esta carga'});
    await consent.waitFor();
    assert.equal(await consent.isChecked(),false);
    await page.getByText('Sin destinatarios ni automatizaciones habilitadas.').waitFor();
    const done = page.waitForResponse(r => r.url() === base+'planning/weekly/upload');
    await submit.click();
    const response = await done;
    assert.equal(response.status(),201);
    const result = await response.json();
    assert.equal(result.projectId,first);
    await submit.waitFor();
    return result;
  };
  await project.selectOption(first);
  for (const ext of ['xlsx','csv']) {
    const data = await upload('planificacion-semanal-cordillera.' + ext);
    assert.equal(data.rowCount,3);
    assert.equal(data.rows[0].materialName,'WC Cerámico Completo');
    await approve.first().waitFor();
  }
  const data = await upload('processed/obra_demo_chile_plan_semanal.csv');
  assert.equal(data.rowCount,14);
  assert.match(data.rows[1].taskName,/eléctricas/);
  await page.getByText('Faltan 4200 kg · fierro').waitFor();
  assert.ok(data.alerts.every(a => !a.notificationNote && !a.actions.length));
  await page.getByText(/Sin verificar ·/).first().waitFor();
  assert.equal(await approve.count(),1);
  await input.setInputFiles({name:'draft.csv',mimeType:'text/csv',buffer:Buffer.from('draft')});
  const filtered = page.waitForResponse(r => r.url() === base + 'planning/weekly/alerts?projectId=' + second);
  await project.selectOption(second);
  assert.equal((await filtered).status(),200);
  assert.equal(await approve.count(),0);
  assert.equal(await input.inputValue(),'');
  assert.equal(await submit.isDisabled(),true);
  await project.selectOption(first);
  await approve.waitFor();

  // Hold A's response while switching back to B. A's late response cannot restore its buttons.
  const url = base + 'planning/weekly/alerts?projectId=' + first;
  await project.selectOption(second);
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  await page.route(url,async route => {
    const response = await route.fetch();
    await hold;
    await route.fulfill({response});
  });
  try {
    const requested = page.waitForRequest(url);
    await project.selectOption(first);
    await requested;
    await project.selectOption(second);
    const arrived = page.waitForResponse(url);
    resume();
    await arrived;
  } finally {
    resume();
    await page.unroute(url);
  }
  assert.equal(await approve.count(),0);
  await project.selectOption(first);
  await approve.waitFor();
  for(const width of [320,390,768,1024,1366]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),width);
    assert.ok(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth),'overflow at '+width);
  }
  await approve.click();
  await page.getByText('Gestión autorizada',{exact:true}).first().waitFor();
  await page.reload();
  await page.getByText('Gestión autorizada',{exact:true}).first().waitFor();
  return 'Weekly · XLSX and both CSV samples, project switch, file reset, delayed response, five widths, approval and reload passed';
}
