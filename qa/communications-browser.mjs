// Use a fresh disposable qa/compose.yaml + qa/browser.yaml stack with the fake worker.
// Import in a Playwright script and call communicationsQA(await browser.newPage()).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const backend = createRequire(new URL('../back/package.json', import.meta.url));
const WebSocket = backend('ws');
const twilio = backend('twilio');
const mediaPath = '/api/v1/voice/media-stream';

// Optional second pass on a dedicated stack. Stop the fake worker before calling
// this function, and supply a callback that starts that same worker again.
export async function workerRecoveryQA(page, origin, restartWorker) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const endpoint = origin + '/api/v1/';
  await page.goto(origin + '/whatsapp');
  const fields = page.locator('form input');
  await fields.nth(0).fill('admin@andes.cl');
  await fields.nth(1).fill('Destraba2026!');
  const login = page.waitForResponse(r => r.url() === endpoint + 'auth/login');
  await page.getByRole('button', { name:'Entrar a mi constructora' }).click();
  const { accessToken } = await (await login).json();
  const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
  const voice = await (await fetch(endpoint + 'voice/status', { headers })).json();
  assert.equal(voice.publicBaseUrl, 'https://qa.example.test');
  await page.getByText('Sin conexión').first().waitFor({ timeout: 40000 });
  const status = await (await fetch(endpoint + 'whatsapp/status', { headers })).json();
  assert.ok(['DISCONNECTED','OFFLINE'].includes(status.status));
  await page.locator('aside button').filter({ hasText:'qa-inbound DM' }).first().click();
  const draft = page.getByPlaceholder(/^Escribir a/);
  const send = page.getByTitle('Enviar mensaje');
  await draft.fill('offline draft');
  assert.ok(await send.isDisabled());
  const response = await fetch(endpoint + 'whatsapp/send', {
    method: 'POST', headers,
    body: JSON.stringify({ transportMode:'real', to:'+56900000000', message:'offline' }),
  });
  assert.equal(response.status, 503);
  await restartWorker();
  await page.getByText('En línea').first().waitFor({ timeout: 20000 });
  assert.equal(await draft.inputValue(), 'offline draft');
  assert.ok(await send.isEnabled());
  const rows = await (await fetch(endpoint + 'whatsapp/messages', { headers })).json();
  for (const externalId of ['test:direct', 'test:group']) {
    assert.equal(rows.filter(m => m.externalId === externalId).length, 1);
  }
  console.log('Stopped worker disabled sending with API 503, restart retained drafts without duplicate messages');
}

function upgrade(origin, signature) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + mediaPath, {
      handshakeTimeout: 3000,
      headers: signature ? { 'X-Twilio-Signature': signature } : {},
    });
    // The bridge creates no AI connection until the provider sends a bound start event.
    ws.once('open', () => { ws.close(); resolve(101); });
    ws.once('error', reject);
    ws.once('unexpected-response', (request, response) => {
      resolve(response.statusCode);
      request.destroy();
    });
  });
}

export default async function communicationsQA(page, origin = 'http://127.0.0.1:55174') {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const endpoint = origin + '/api/v1/';
  const password = 'Destraba2026!';
  async function request(path, user, data, expected = data ? 201 : 200) {
    const r = await fetch(endpoint + path, {
      method: data ? 'POST' : 'GET', body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', ...(user && { Authorization: 'Bearer ' + user.accessToken }) },
    });
    assert.equal(r.status, expected, path + ' returned ' + r.status);
    return r.json();
  }
  const login = email => request('auth/login', null, { email, password });
  const [admin, member, foreign] = await Promise.all(['admin@andes.cl','bodega@andes.cl','admin@litoral.cl'].map(login));
  const voice = user => request('voice/status', user);
  const wa = user => request('whatsapp/status', user);
  const initial = await voice(admin);
  assert.equal(initial.publicBaseUrl, 'https://qa.example.test');
  assert.equal(initial.phoneNumber, null);
  assert.equal(initial.configured, false);
  assert.equal(initial.canCall, false);
  assert.ok(initial.missingFields.includes('TWILIO_PHONE_NUMBER'));
  assert.equal((await voice(member)).missingFields, undefined);
  await request('voice/call',admin,{to:'+56900000000',transportMode:'real'},503);
  await request('voice/callback',null,{},403);
  assert.equal((await wa(admin)).info?.pushname, 'QA Test');
  const signed = twilio.getExpectedTwilioSignature('qa-fixture-only', initial.publicBaseUrl + mediaPath, {});
  assert.equal(await upgrade(origin), 403);
  assert.equal(await upgrade(origin, signed), 101);
  console.log('Voice media proxy and signed handshake passed');

  const restricted = (await request('projects', admin)).find(p => p.code === 'PON-02');
  assert.ok(restricted);
  assert.ok(!(await request('projects', member)).some(p => p.id === restricted.id));
  const to = '+56900000000';
  const tag = 'Comms QA ' + Date.now();
  await request('users', admin, { fullName: tag, phone: to, email: 'comms-' + Date.now() + '@example.test', password });
  const switchMode = (channel, mode) => request(channel + '/mode', admin, { mode });
  for (const channel of ['voice','whatsapp']) {
    await request(channel + '/mode', member, { mode: 'sim' }, 403);
    await request(channel + '/mode', admin, { mode: 'typo' }, 400);
  }

  page.setDefaultTimeout(8000);
  const choose = text => page.locator('aside button').filter({hasText:text}).first().click();
  const draft = page.getByPlaceholder(/^Escribir a/);
  const send = page.getByTitle('Enviar mensaje');
  const refresh = page.getByTitle('Actualizar chats');
  const update = async path => {
    const response = page.waitForResponse(r => r.url() === endpoint + path);
    await refresh.click();
    await response;
  };
  const activeText = text => page.locator('section').getByText(text).first().waitFor();
  try {
    await page.goto(origin + '/whatsapp');
    const fields = page.locator('form input');
    await fields.nth(0).fill('admin@andes.cl');
    await fields.nth(1).fill(password);
    await page.getByRole('button', {name:'Entrar a mi constructora'}).click();
    await choose('qa-inbound DM');
    await draft.fill('test reply');
    const pendingLink = route => route.fulfill({ json: {
      transportMode:'real', status:'QR_READY', canSend:true, canLink:true, readyToSend:false,
      qrDataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    } });
    await page.route(endpoint+'whatsapp/status',pendingLink);
    await update('whatsapp/status');
    await page.getByText('Falta vincular WhatsApp', {exact:true}).first().waitFor();
    assert.ok(await send.isDisabled());
    await page.getByRole('button',{name:'Vincular WhatsApp',exact:true}).click();
    await page.getByAltText('Código QR para vincular WhatsApp').waitFor();
    await page.unroute(endpoint+'whatsapp/status',pendingLink);
    await update('whatsapp/status');
    await page.getByText('En línea').first().waitFor();
    assert.equal(await draft.inputValue(), 'test reply');
    await choose('qa-inbound Grupo');
    await activeText('QA Grupo');
    await activeText('Rodrigo Valdés');
    await activeText('Grupo de solo lectura');
    assert.equal(await send.count(), 0);
    await choose('Rodrigo Valdés');
    assert.equal(await draft.inputValue(), '');
    await choose('qa-inbound DM');
    assert.equal(await draft.inputValue(), 'test reply');
    const reply = page.waitForResponse(r => r.url() === endpoint + 'whatsapp/send');
    await send.click();
    const response = await reply;
    assert.equal(response.status(), 201);
    assert.equal(response.request().postDataJSON().to, '+56922220001');
    await activeText(/Falló el envío/);
    assert.equal(await draft.inputValue(), 'test reply');
    await choose(tag);
    await page.getByLabel('Obra del mensaje').selectOption(restricted.id);
    await draft.fill('QA accepted');
    await send.click();
    await activeText(/en cola/i);
    await activeText(/WhatsApp confirmó el envío/);
    await activeText(/Entrega sin verificar/);
    assert.equal(await draft.inputValue(), '');
    await activeText('QA accepted');
    const unknown = route => route.fulfill({ json:{status:'UNKNOWN'} });
    await page.route(endpoint+'whatsapp/send/*',unknown);
    await draft.fill('incertidumbre');
    await send.click();
    await activeText(/Envío sin confirmar/);
    assert.equal(await draft.inputValue(), 'incertidumbre');
    await page.unroute(endpoint+'whatsapp/send/*',unknown);
    console.log('DM normalization, group identity, scoped drafts and failed/successful jobs passed');

    await draft.fill('preserve draft');
    const outage = route => route.fulfill({ status:503, json:{message:'Offline'} });
    await page.route(endpoint + 'whatsapp/status', outage);
    await update('whatsapp/status');
    await page.getByText('Sin conexión').first().waitFor();
    assert.ok(await send.isDisabled());
    await activeText('QA accepted');
    await page.unroute(endpoint + 'whatsapp/status', outage);
    await page.route(endpoint + 'whatsapp/messages', outage);
    await update('whatsapp/messages');
    await page.getByText('En línea').first().waitFor();
    await page.getByText('No se pudo actualizar la bandeja.').waitFor();
    assert.equal(await draft.inputValue(), 'preserve draft');
    await page.unroute(endpoint + 'whatsapp/messages', outage);
    await update('whatsapp/messages');
    console.log('Independent inbox/status failures, stale send prevention and recovery passed');

    // Test the protected media renderer using the same URL contract as the real API.
    const fakeMedia = async route => {
      const response = await route.fetch();
      const rows = await response.json();
      const dm = rows.find(m => m.senderName === 'QA contacto');
      const attachments = ['image','audio','document'].map(kind => ({
        ...dm, id: 'qa-' + kind, extractedJson: {
          media:{kind, filename:kind+'.bin', filesize:3, aiStatus:'SKIPPED'},
        },
      }));
      await route.fulfill({response, json:[...rows, ...attachments]});
    };
    const mediaPattern = endpoint + 'whatsapp/messages/qa-*/media';
    const files = [];
    const loadMedia = route => {
      const r = route.request();
      assert.ok(r.headers().authorization?.startsWith('Bearer '));
      files.push(r.url());
      return route.fulfill({ status:200, contentType:'application/octet-stream', body:'QA!' });
    };
    await page.route(endpoint+'whatsapp/messages',fakeMedia);
    await page.route(mediaPattern,loadMedia);
    await update('whatsapp/messages');
    await choose('QA contacto');
    await page.locator('section img[src^=blob]').waitFor({state:'attached'});
    await page.locator('section audio[controls][src^=blob]').waitFor({state:'attached'});
    const pdf = page.waitForResponse(r => r.url().endsWith('/qa-document/media'));
    await page.getByRole('button',{name:'Abrir PDF'}).click();
    await pdf;
    assert.equal(new Set(files).size, 3);
    await page.unroute(endpoint+'whatsapp/messages',fakeMedia);
    await page.unroute(mediaPattern,loadMedia);
    console.log('Image, audio and PDF controls used authenticated media requests');

    await page.goto(origin + '/dev-test');
    const call = page.getByRole('button',{name:'Llamar ahora'});
    await call.waitFor();
    await page.getByText(/TWILIO_PHONE_NUMBER/).waitFor();
    await page.getByText('Voz real · No disponible').first().waitFor();
    assert.ok(await call.isDisabled());
    const previousViewport = page.viewportSize();
    const channels = page.getByRole('group',{name:'Canal de prueba'});
    const controls = page.getByRole('group',{name:/^(Modo de (Voz|WhatsApp)|Canal de prueba)$/}).getByRole('button');
    for (const name of ['WhatsApp de obra','Twilio Voice (GPT Live)']) {
      const tab = channels.getByRole('button',{name,exact:true});
      await tab.click();
      await (name === 'WhatsApp de obra' ? page.locator('#wa-to') : call).waitFor();
      assert.equal(await tab.getAttribute('aria-pressed'),'true');
      assert.equal(await controls.count(),4);
      for (const width of [320,390,768,1280]) {
        await page.setViewportSize({width,height:844});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),name+' overflow at '+width);
        assert.ok(await controls.evaluateAll(buttons => buttons.every(b => b.offsetHeight >= 44)),name+' touch targets at '+width);
      }
    }
    if (previousViewport) await page.setViewportSize(previousViewport);
    await page.getByText(/TWILIO_PHONE_NUMBER/).waitFor();
    // Render a configured channel without ever requesting a real call.
    const readyVoice = route => route.fulfill({ json: {
      ...initial, configured: true, canCall: true, blockedReason: null, missingFields: [],
    } });
    await page.route(endpoint+'voice/status',readyVoice);
    await page.getByTitle('Actualizar estado').click();
    await page.getByText('Voz real · Disponible').first().waitFor();
    assert.ok(await call.isEnabled());
    await page.unroute(endpoint+'voice/status',readyVoice);
    await page.getByRole('button',{name:'Real (Twilio)'}).click();
    await page.locator('form button[type=submit]:enabled').waitFor();
    await page.getByText('Simulación · Sin telefonía real').first().waitFor();
    assert.equal((await voice(foreign)).transportMode,'real');
    await page.locator('input[type=tel]').fill(to);
    await page.locator('form select').first().selectOption(restricted.id);
    await page.locator('textarea').fill('Private QA call');
    const calling = page.waitForResponse(r=>r.url()===endpoint+'voice/call');
    await call.click();
    const result = await (await calling).json();
    assert.equal(result.status,'completed');
    assert.ok(result.transcript.length > 1);
    assert.ok(!(await voice(member)).recentCalls.some(c=>c.id===result.id));
    await request('voice/call',member,{to,projectId:restricted.id},403);
    await request('voice/calls/'+result.id+'/hangup',member,{},404);
    await request('voice/calls/'+result.id+'/hangup',foreign,{},404);
    await page.goto(origin + '/llamadas');
    await activeText('Resumen de la llamada');
    assert.equal(await page.getByRole('button',{name:'Reproducir grabación'}).count(),0);
    await switchMode('voice','real');
    assert.ok(!(await voice(admin)).recentCalls.some(c=>c.id===result.id));
    await request('voice/call',admin,{to,transportMode:'sim'},409);
    console.log('Mode refresh, transcript permissions, history and unavailable playback passed');

    await switchMode('whatsapp','sim');
    assert.equal((await wa(foreign)).transportMode,'real');
    const msg = {to, message:tag, projectId:restricted.id, transportMode:'sim'};
    const sim = await request('whatsapp/send',admin,msg);
    assert.equal((await request('whatsapp/send/'+sim.jobId,admin)).status,'SENT');
    assert.ok((await request('whatsapp/messages',admin)).some(m=>m.rawText===tag));
    assert.ok(!(await request('whatsapp/messages',member)).some(m=>m.rawText===tag));
    await switchMode('whatsapp','real');
    await request('whatsapp/send',admin,msg,409);
    assert.ok(!(await request('whatsapp/messages',admin)).some(m=>m.rawText===tag));
    console.log('Tenant transport isolation, simulation separation and stale mode rejection passed');
  } finally {
    await switchMode('whatsapp','real');
    await switchMode('voice','real');
  }
}
