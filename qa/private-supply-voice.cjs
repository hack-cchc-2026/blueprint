// No calls or WhatsApp actions. Configure the isolated API or probe its voice gateway.
'use strict';
const { readFileSync, writeFileSync, renameSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { parseEnv } = require('node:util');
const { randomBytes, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const back = createRequire(resolve(__dirname, '../back/package.json'));
const twilio = back('twilio');
const WebSocket = back('ws');
const base = resolve(__dirname, '../.dev-data/piloto-obra');
const read = f => readFileSync(resolve(base, f), 'utf8');
const env = f => parseEnv(read(f));
class CheckError extends Error {}
function check(ok, message) { if (!ok) throw new CheckError(message); }
const fresh = () => randomBytes(32).toString('hex');
const sim = { WA_TRANSPORT: 'sim', VOICE_TRANSPORT: 'sim', EMAIL_TRANSPORT: 'sim' };
function save(name, values) {
  const tmp = resolve(base, name + '.' + randomUUID());
  const data = Object.entries(values).map(([key, value]) => {
    check(typeof value === 'string' && /^[A-Za-z0-9+:./_-]+$/.test(value), 'Valor inválido para ' + key);
    return key + '=' + value + '\n';
  }).join('');
  writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
  renameSync(tmp, resolve(base, name));
}
function tunnel() {
  const urls = [...read('tunnel.log').matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s)/g)];
  check(urls.length && read('tunnel.log').includes('Registered tunnel connection'), 'Falta el túnel del piloto.');
  return urls.at(-1)[0];
}
async function configure(mode) {
  if (mode === 'off') return save('channels.env', sim);
  const origin = tunnel();
  if (mode === 'prepare-probe') {
    check(env('channels.env').WA_TRANSPORT === 'sim', 'Detén los canales antes de probar.');
    return save('channels.env', { ...sim, PUBLIC_BASE_URL: origin, TWILIO_AUTH_TOKEN: fresh() });
  }
  const source = parseEnv(readFileSync(resolve(__dirname, '../.env'), 'utf8'));
  const token = env('.env').TWILIO_AUTH_TOKEN?.trim() || source.TWILIO_AUTH_TOKEN?.trim();
  check(/^[a-f0-9]{32}$/i.test(token || ''), 'Falta el Auth Token de Twilio en el archivo privado.');
  const account = source.TWILIO_ACCOUNT_SID;
  check(/^AC[a-f0-9]{32}$/i.test(account) && /^SK[a-f0-9]{32}$/i.test(source.TWILIO_API_KEY_SID) &&
    /^\+[1-9]\d{7,14}$/.test(source.TWILIO_PHONE_NUMBER), 'Revisa la cuenta y el número de voz.');
  const phone = source.TWILIO_PHONE_NUMBER;
  // A local HMAC round trip alone cannot prove that Twilio accepts this token.
  const line = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + account +
    '/IncomingPhoneNumbers.json?PhoneNumber=' + encodeURIComponent(phone), {
    headers: { Authorization: 'Basic ' + Buffer.from(account + ':' + token).toString('base64') },
    redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  check(line.ok && (await line.json()).incoming_phone_numbers?.some(n =>
    n.phone_number === phone && n.account_sid === account && n.capabilities?.voice === true),
    'Twilio no pudo validar el Auth Token con el número configurado.');
  const contacts = env('contacts.env');
  const scope = env('scope.env');
  const destination = contacts.SUPPLY_SUPPLIER_PHONE;
  check(destination === contacts.SUPPLY_WHATSAPP_SENDER && /^\+569\d{8}$/.test(destination) &&
    destination !== phone && Date.parse(scope.SUPPLY_PILOT_EXPIRES_AT) > Date.now() &&
    scope.SUPPLY_PROJECT_ID && scope.SUPPLY_CONSTRAINT_ID && scope.SUPPLY_RULE_ID, 'Revisa el alcance y el vencimiento.');
  // The same trial key survives API restarts. Never rotate it on an uncertain response.
  if (!existsSync(resolve(base, 'trial.env')))
    writeFileSync(resolve(base, 'trial.env'), 'VOICE_TRIAL_KEY=' + fresh() + '\n', { flag: 'wx', mode: 0o600 });
  const setup = env('trial.env');
  check(/^[a-f0-9]{64}$/.test(setup.VOICE_TRIAL_KEY || ''), 'Revisa la llave de ensayo existente.');
  const keys = ['TWILIO_ACCOUNT_SID','TWILIO_API_KEY_SID','TWILIO_API_KEY_SECRET','TWILIO_PHONE_NUMBER',
    'OPENAI_API_KEY', ...['OPENAI_LIVE_BACKEND_MODEL','OPENAI_REALTIME_VOICE'].filter(k => source[k]?.trim())];
  save('channels.env', { ...Object.fromEntries(keys.map(k => [k, source[k]])), PUBLIC_BASE_URL: origin,
    TWILIO_AUTH_TOKEN: token, VOICE_TRIAL_KEY: setup.VOICE_TRIAL_KEY, VOICE_ALLOWED_DESTINATION: destination,
    WA_TRANSPORT: 'real', VOICE_TRANSPORT: 'real', EMAIL_TRANSPORT: 'sim' });
  console.log('Credencial y línea verificadas. La configuración no activa la regla.');
}
async function probe() {
  const { PUBLIC_BASE_URL: origin, TWILIO_AUTH_TOKEN: token } = env('channels.env');
  check(origin && origin === tunnel() && token, 'Verifica el origen de voz del ensayo.');
  const sign = (url, data) => twilio.getExpectedTwilioSignature(token, url, data);
  const opts = { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(25000) };
  for (const path of ['/','/api/v1/health','/api/v1/auth/login','/api/v1/whatsapp/status']) {
    const response = await fetch(origin + path, opts);
    check(response.status === 404, 'El gateway no respondió 404 en ruta privada. HTTP ' + response.status);
  }
  for (const path of ['incoming','callback']) {
    const url = origin + '/api/v1/voice/' + path + '?contextId=call_' + randomUUID();
    const params = { Probe: randomUUID() };
    for (const valid of [false, true]) {
      const r = await fetch(url, { ...opts, headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': valid ? sign(url, params) : 'invalid',
      }, body: new URLSearchParams(params) });
      // No CallSid or AccountSid. Expect a rejected payload even with a valid signature.
      check(r.status === (valid ? 400 : 403), path + ' firma ' + valid + ' HTTP ' + r.status);
    }
  }
  const url = origin + '/api/v1/voice/media-stream';
  for (const valid of [false, true]) {
    const code = await new Promise((resolve, reject) => {
      const ws = new WebSocket(url.replace(/^https:/,'wss:'), {
        headers: { 'X-Twilio-Signature': valid ? sign(url, {}) : 'invalid' },
        handshakeTimeout: 10000,
      });
      ws.on('error', reject);
      ws.on('unexpected-response', (req, res) => { res.resume(); resolve(res.statusCode); req.destroy(); });
      ws.on('open', () => { resolve(101); ws.close(); });
    });
    check(code === (valid ? 101 : 403), 'WSS firma ' + valid + ' HTTP ' + code);
  }
  console.log('HTTPS y WSS con firma válida e inválida verificados. Rutas privadas bloqueadas.');
}
async function main() {
  const action = process.argv[2];
  check(['prepare-probe','probe','configure-real','off'].includes(action), 'Indica prepare-probe, probe, configure-real u off.');
  if (action === 'probe') return probe();
  return configure(action);
}
main().catch(e => {
  console.error(e instanceof CheckError ? e.message : 'No se pudo comprobar voz. ' + (e.cause?.code || e.code || e.name));
  process.exitCode = 1;
});
