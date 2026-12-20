import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/franciscobarra/Desktop/hack-cchc/dextraba-v2/node_modules/puppeteer');

const BASE_URL = 'http://127.0.0.1:3005';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEMO_DIR = '/Users/franciscobarra/Desktop/hack-cchc/dextraba-v2-demo';
const AUDIO_MANIFEST = path.join(DEMO_DIR, 'audio_v2', 'manifest.json');
const OUT_DIR = path.join(DEMO_DIR, 'out_v2');
fs.mkdirSync(OUT_DIR, { recursive: true });

let durations = {
  '01_problema': 46,
  '02_solucion': 34,
  '03_obra_equipo': 44,
  '04_planificaciones': 49,
  '05_catalogo_seguimiento': 50,
  '06_whatsapp': 39,
  '07_llamada': 35,
  '08_resultado_cierre': 35,
};

if (fs.existsSync(AUDIO_MANIFEST)) {
  const m = JSON.parse(fs.readFileSync(AUDIO_MANIFEST, 'utf-8'));
  for (const k of Object.keys(durations)) {
    if (m[k]?.duration) durations[k] = Number(m[k].duration) + 0.9;
  }
}

const STUDIO_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Dextraba Demo Studio 1080p</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1920px; height: 1080px; overflow: hidden;
    background: #0F172A; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
  }
  #stage {
    position: relative; width: 1920px; height: 1080px; display: flex; overflow: hidden;
    background: #0B1221;
  }
  #browser-pane {
    width: 1920px; height: 1080px; flex-shrink: 0;
    transition: width 750ms cubic-bezier(0.22, 1, 0.36, 1);
    background: #FAF9F6; position: relative; overflow: hidden;
    box-shadow: 8px 0 32px rgba(0,0,0,0.35); z-index: 2;
  }
  #stage.split #browser-pane { width: 1470px; }
  #app-frame { width: 100%; height: 100%; border: none; display: block; background: #FAF9F6; }

  #phone-pane {
    width: 450px; height: 1080px; flex-shrink: 0;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    background: radial-gradient(circle at 30% 20%, #1E293B 0%, #0B1221 75%);
    transform: translateX(450px); opacity: 0;
    transition: transform 750ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms ease;
    position: relative; z-index: 1; padding: 24px;
  }
  #stage.split #phone-pane { transform: translateX(0); opacity: 1; }
  .phone-caption {
    color: #94A3B8; font-size: 13px; font-weight: 600; letter-spacing: 0.08em;
    text-transform: uppercase; margin-bottom: 16px; display: flex; align-items: center; gap: 8px;
  }
  .phone-caption .dot {
    width: 8px; height: 8px; border-radius: 50%; background: #22C55E;
    box-shadow: 0 0 12px #22C55E; animation: pulse 1.4s infinite;
  }
  @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.45; transform: scale(0.85); } }

  .iphone {
    width: 374px; height: 790px; border-radius: 52px;
    background: #111318; padding: 12px;
    box-shadow: 0 32px 70px rgba(0,0,0,0.6), inset 0 0 0 2px #334155;
    position: relative;
  }
  .iphone-screen {
    width: 100%; height: 100%; border-radius: 42px; overflow: hidden;
    position: relative; display: flex; flex-direction: column; background: #EFEAE2;
  }
  .dynamic-island {
    position: absolute; top: 10px; left: 50%; transform: translateX(-50%);
    width: 106px; height: 28px; border-radius: 16px; background: #000; z-index: 20;
  }

  /* WhatsApp UI */
  #wa-ui { display: none; flex-direction: column; height: 100%; background: #EFEAE2; }
  #wa-ui.active { display: flex; }
  .wa-header {
    background: #075E54; color: #fff; padding: 48px 16px 12px;
    display: flex; align-items: center; gap: 11px;
  }
  .wa-avatar {
    width: 40px; height: 40px; border-radius: 50%; background: #128C7E;
    display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 15px;
  }
  .wa-name { font-size: 16px; font-weight: 600; line-height: 1.2; }
  .wa-sub { font-size: 12px; color: #CCFBF1; }
  .wa-chat {
    flex: 1; padding: 16px 14px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto;
    background-image: radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px);
    background-size: 18px 18px;
  }
  .wa-bubble {
    max-width: 88%; padding: 10px 13px; border-radius: 14px; font-size: 13.5px; line-height: 1.42;
    box-shadow: 0 1px 2px rgba(0,0,0,0.08); opacity: 0; transform: translateY(10px);
    transition: opacity 400ms ease, transform 400ms ease;
  }
  .wa-bubble.show { opacity: 1; transform: translateY(0); }
  .wa-in { align-self: flex-start; background: #fff; color: #111827; border-top-left-radius: 4px; }
  .wa-out { align-self: flex-end; background: #DCF8C6; color: #111827; border-top-right-radius: 4px; }
  .wa-meta { font-size: 10.5px; color: #64748B; text-align: right; margin-top: 4px; }
  .wa-typing {
    align-self: flex-end; background: #DCF8C6; padding: 8px 14px; border-radius: 14px;
    font-size: 12.5px; color: #15803D; font-style: italic; display: none;
  }
  .wa-typing.show { display: block; }
  .wa-input {
    background: #F0F2F5; padding: 10px 14px 20px; display: flex; align-items: center; gap: 8px;
  }
  .wa-input-box {
    flex: 1; background: #fff; border-radius: 20px; height: 36px; padding: 0 14px;
    display: flex; align-items: center; color: #94A3B8; font-size: 13px;
  }

  /* iOS Call UI */
  #call-ui {
    display: none; flex-direction: column; align-items: center; justify-content: space-between;
    height: 100%; padding: 64px 22px 36px;
    background: linear-gradient(160deg, #0F172A 0%, #1E293B 50%, #0F172A 100%);
    color: #fff; text-align: center;
  }
  #call-ui.active { display: flex; }
  .call-avatar {
    width: 96px; height: 96px; border-radius: 50%; background: linear-gradient(135deg, #B84A0E, #EA580C);
    display: flex; align-items: center; justify-content: center; font-size: 34px; font-weight: 700;
    margin: 0 auto 14px; box-shadow: 0 0 0 10px rgba(234, 88, 12, 0.18);
  }
  .call-name { font-size: 24px; font-weight: 700; }
  .call-company { font-size: 13.5px; color: #94A3B8; margin-top: 4px; }
  .call-state {
    margin-top: 10px; display: inline-flex; align-items: center; gap: 8px;
    padding: 5px 14px; border-radius: 999px; background: rgba(34, 197, 94, 0.16);
    color: #4ADE80; font-size: 13px; font-weight: 600;
  }
  .wave-bars {
    display: flex; align-items: center; justify-content: center; gap: 5px; height: 48px; margin: 18px 0;
  }
  .wave-bar {
    width: 5px; border-radius: 4px; background: #38BDF8;
    animation: wave 0.9s ease-in-out infinite alternate;
  }
  @keyframes wave { from { height: 10px; opacity: 0.45; } to { height: 42px; opacity: 1; } }
  .call-transcript {
    width: 100%; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12);
    border-radius: 14px; padding: 12px 14px; text-align: left; font-size: 12.5px; line-height: 1.45;
    min-height: 124px; color: #E2E8F0;
  }
  .call-speaker { font-weight: 700; color: #38BDF8; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.05em; }
  .call-speaker.client { color: #4ADE80; }
  .call-end-btn {
    width: 64px; height: 64px; border-radius: 50%; background: #DC2626;
    display: flex; align-items: center; justify-content: center; font-size: 24px;
    box-shadow: 0 10px 24px rgba(220, 38, 38, 0.45);
  }

  /* Cinematic Overlays */
  #overlay {
    position: absolute; inset: 0; z-index: 50;
    background: linear-gradient(135deg, #0B1221 0%, #132347 55%, #0F172A 100%);
    color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center;
    padding: 80px; opacity: 0; pointer-events: none; transition: opacity 700ms ease;
  }
  #overlay.show { opacity: 1; }
  .ov-badge {
    font-size: 13px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase;
    padding: 7px 16px; border-radius: 999px; background: rgba(56, 189, 248, 0.16);
    color: #7DD3FC; border: 1px solid rgba(125, 211, 252, 0.3); margin-bottom: 24px;
  }
  .ov-title {
    font-size: 54px; font-weight: 800; text-align: center; line-height: 1.12;
    max-width: 1120px; letter-spacing: -0.02em;
  }
  .ov-sub {
    font-size: 22px; color: #CBD5E1; text-align: center; max-width: 920px; margin-top: 20px; line-height: 1.45;
  }
  .ov-grid {
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 22px;
    width: 100%; max-width: 1360px; margin-top: 52px;
  }
  .ov-card {
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.12);
    border-radius: 18px; padding: 26px 24px; opacity: 0; transform: translateY(18px);
    transition: opacity 550ms ease, transform 550ms ease;
  }
  .ov-card.show { opacity: 1; transform: translateY(0); }
  .ov-card-title { font-size: 19px; font-weight: 700; margin-bottom: 10px; color: #F8FAFC; }
  .ov-card-desc { font-size: 15px; color: #CBD5E1; line-height: 1.48; }

  #cursor {
    position: absolute; left: 960px; top: 540px; width: 24px; height: 24px;
    pointer-events: none; z-index: 100; opacity: 0;
    transition: left 620ms cubic-bezier(0.22, 1, 0.36, 1), top 620ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease, transform 150ms ease;
  }
  #cursor.show { opacity: 1; }
  #cursor.click { transform: scale(0.82); }
</style>
</head>
<body>
<div id="stage">
  <div id="browser-pane">
    <iframe id="app-frame" src="${BASE_URL}/"></iframe>
  </div>
  <div id="phone-pane">
    <div class="phone-caption"><span class="dot"></span><span id="phone-label">WhatsApp en vivo</span></div>
    <div class="iphone">
      <div class="dynamic-island"></div>
      <div class="iphone-screen">
        <div id="wa-ui">
          <div class="wa-header">
            <div class="wa-avatar">RF</div>
            <div>
              <div class="wa-name">Rodrigo Fuentes</div>
              <div class="wa-sub">Bodeguero · Casa Los Robles</div>
            </div>
          </div>
          <div class="wa-chat">
            <div id="wa-msg-1" class="wa-bubble wa-in">
              Hola Rodrigo, te escribe <b>Dextraba</b> por <b>Casa Los Robles</b>.<br/><br/>
              Para iniciar <b>Instalación de Cerámica</b> el lunes 21 a las 08:00 en Baño Principal y Cocina, ¿confirmas si tienes listos <b>2 focos LED y extensión eléctrica</b> en bodega?
              <div class="wa-meta">10:14 ✓✓</div>
            </div>
            <div id="wa-typing" class="wa-typing">Rodrigo Fuentes está escribiendo...</div>
            <div id="wa-msg-2" class="wa-bubble wa-out">
              Sí, confirmado. Ya dejé los 2 focos LED y la extensión eléctrica separados en bodega para partir el lunes a las 8:00.
              <div class="wa-meta">10:15 ✓✓</div>
            </div>
          </div>
          <div class="wa-input"><div class="wa-input-box">Mensaje</div></div>
        </div>

        <div id="call-ui">
          <div style="width:100%;">
            <div class="call-avatar">CV</div>
            <div class="call-name">Camila Vega</div>
            <div class="call-company">Materiales Cordillera SpA · Proveedora</div>
            <div class="call-state" id="call-state">Llamando...</div>
            <div class="wave-bars" id="call-waves">
              <div class="wave-bar" style="animation-delay:0.0s"></div>
              <div class="wave-bar" style="animation-delay:0.15s"></div>
              <div class="wave-bar" style="animation-delay:0.3s"></div>
              <div class="wave-bar" style="animation-delay:0.45s"></div>
              <div class="wave-bar" style="animation-delay:0.2s"></div>
              <div class="wave-bar" style="animation-delay:0.35s"></div>
              <div class="wave-bar" style="animation-delay:0.1s"></div>
            </div>
          </div>
          <div class="call-transcript" id="call-transcript">
            <div class="call-speaker">Agente Dextraba</div>
            <div style="margin-top:4px;">Conectando llamada con Camila Vega...</div>
          </div>
          <div class="call-end-btn">✕</div>
        </div>
      </div>
    </div>
  </div>

  <div id="overlay" class="show">
    <div class="ov-badge" id="ov-badge">El Problema en Obra</div>
    <div class="ov-title" id="ov-title">Planificación, inventario y comunicación<br/>desconectados frenan tu obra</div>
    <div class="ov-sub" id="ov-sub">Construir una casa involucra decenas de dependencias que hoy se persiguen entre planillas Excel, correos y chats sueltos.</div>
    <div class="ov-grid" id="ov-grid">
      <div class="ov-card" id="ov-c1"><div class="ov-card-title">Información dispersa</div><div class="ov-card-desc">Gantt en Excel, stock en ERP y compras en correos que nunca conversan entre sí.</div></div>
      <div class="ov-card" id="ov-c2"><div class="ov-card-title">Sin visibilidad real</div><div class="ov-card-desc">No se sabe qué partida está realmente lista hasta que la cuadrilla llega a terreno.</div></div>
      <div class="ov-card" id="ov-c3"><div class="ov-card-title">Chats fragmentados</div><div class="ov-card-desc">Confirmaciones con bodega, proveedores y maestros perdidas en llamadas y WhatsApp.</div></div>
      <div class="ov-card" id="ov-c4"><div class="ov-card-title">Atrasos el lunes</div><div class="ov-card-desc">Un solo insumo faltante detiene la ruta crítica y dispara sobrecostos en la entrega.</div></div>
    </div>
  </div>

  <svg id="cursor" viewBox="0 0 24 24" fill="none">
    <path d="M4 2L20 12.5L12.5 14.5L9.5 22L4 2Z" fill="#132347" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
  </svg>
</div>
</body>
</html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

async function moveCursor(page, x, y, doClick = false) {
  await page.evaluate(
    ({ x, y }) => {
      const c = document.getElementById('cursor');
      c.classList.add('show');
      c.style.left = `${x}px`;
      c.style.top = `${y}px`;
    },
    { x, y },
  );
  await sleep(650);
  if (doClick) {
    await page.evaluate(() => document.getElementById('cursor').classList.add('click'));
    await sleep(160);
    await page.evaluate(() => document.getElementById('cursor').classList.remove('click'));
  }
}

async function getAppFrame(page) {
  const handle = await page.waitForSelector('#app-frame');
  return handle.contentFrame();
}

async function clickByText(page, text, tagSelector = 'button, a, div, span') {
  const frame = await getAppFrame(page);
  const box = await frame.evaluate(
    ({ text, tagSelector }) => {
      const els = Array.from(document.querySelectorAll(tagSelector));
      const match = els.find(
        (el) => el.offsetParent !== null && (el.textContent || '').includes(text),
      );
      if (!match) return null;
      match.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const r = match.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    { text, tagSelector },
  );
  if (box) {
    await moveCursor(page, Math.round(box.x), Math.round(box.y), true);
  }
  await frame.evaluate(
    ({ text, tagSelector }) => {
      const els = Array.from(document.querySelectorAll(tagSelector));
      const match = els.find(
        (el) => el.offsetParent !== null && (el.textContent || '').includes(text),
      );
      if (match) match.click();
    },
    { text, tagSelector },
  );
}

async function clickBySelector(page, selector) {
  const frame = await getAppFrame(page);
  const box = await frame.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
  if (box) {
    await moveCursor(page, Math.round(box.x), Math.round(box.y), true);
  }
  await frame.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (el) el.click();
  }, selector);
}

async function scrollElementWithText(page, text) {
  const frame = await getAppFrame(page);
  await frame.evaluate((t) => {
    const els = Array.from(document.querySelectorAll('h1, h2, h3, span, div'));
    const m = els.find((el) => (el.textContent || '').includes(t));
    if (m) m.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, text);
}

async function run() {
  const studioPath = path.join(OUT_DIR, 'studio.html');
  fs.writeFileSync(studioPath, STUDIO_HTML, 'utf-8');
  const rawOut = path.join(OUT_DIR, 'raw_recording.webm');

  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: CHROME_PATH,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=1920,1080'],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.goto(`file://${studioPath}`, { waitUntil: 'networkidle0' });
  await sleep(1500);

  // Exact single wall-clock CDP frame capture (same clock as audio timeline => 0ms drift)
  const FRAMES_DIR = path.join(OUT_DIR, 'frames');
  fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
  fs.mkdirSync(FRAMES_DIR, { recursive: true });
  const frames = [];
  let recordingActive = true;
  const startWallMs = Date.now();
  const client = await page.createCDPSession();
  client.on('Page.screencastFrame', async ({ data, sessionId }) => {
    if (!recordingActive) return;
    const tsMs = Date.now() - startWallMs;
    const f = path.join(FRAMES_DIR, `f_${String(frames.length).padStart(6, '0')}.jpg`);
    fs.writeFileSync(f, Buffer.from(data, 'base64'));
    frames.push({ f, tsMs });
    try {
      await client.send('Page.screencastFrameAck', { sessionId });
    } catch {
      // ignore
    }
  });
  await client.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 90,
    maxWidth: 1920,
    maxHeight: 1080,
    everyNthFrame: 1,
  });
  const recorder = {
    stop: async () => {
      recordingActive = false;
      await client.send('Page.stopScreencast').catch(() => {});
      const ffLines = ['ffconcat version 1.0'];
      if (frames.length > 0 && frames[0].tsMs > 20) {
        ffLines.push(`file '${frames[0].f}'`);
        ffLines.push(`duration ${(frames[0].tsMs / 1000).toFixed(4)}`);
      }
      for (let i = 0; i < frames.length; i++) {
        const cur = frames[i];
        const nextMs = i + 1 < frames.length ? frames[i + 1].tsMs : cur.tsMs + 40;
        const durSec = Math.max(0.01, (nextMs - cur.tsMs) / 1000);
        ffLines.push(`file '${cur.f}'`);
        ffLines.push(`duration ${durSec.toFixed(4)}`);
      }
      if (frames.length > 0) {
        ffLines.push(`file '${frames[frames.length - 1].f}'`);
      }
      fs.writeFileSync(path.join(OUT_DIR, 'frames.ffconcat'), ffLines.join('\n') + '\n', 'utf-8');
      console.log(`FRAMES: ${frames.length} (${((frames[frames.length - 1]?.tsMs || 0) / 1000).toFixed(2)}s)`);
    },
  };
  const timeline = [];
  const mark = (scene) => {
    const startMs = Date.now() - startWallMs;
    timeline.push({ scene, startMs, startSec: Number((startMs / 1000).toFixed(3)) });
    console.log(`[${(startMs / 1000).toFixed(2)}s] SCENE ${scene}`);
  };
  const waitUntilSceneEnd = async (sceneKey, sceneStartMs) => {
    const targetMs = durations[sceneKey] * 1000;
    const elapsed = Date.now() - sceneStartMs;
    if (elapsed < targetMs) await sleep(targetMs - elapsed);
  };

  // === ESCENA 1: EL PROBLEMA ===
  let sStart = Date.now();
  mark('01_problema');
  await sleep(2500);
  for (const id of ['ov-c1', 'ov-c2', 'ov-c3', 'ov-c4']) {
    await page.evaluate((cid) => document.getElementById(cid).classList.add('show'), id);
    await sleep(9500);
  }
  await waitUntilSceneEnd('01_problema', sStart);

  // === ESCENA 2: PRESENTACIÓN DE LA SOLUCIÓN ===
  sStart = Date.now();
  mark('02_solucion');
  await page.evaluate(() => document.getElementById('overlay').classList.remove('show'));
  await sleep(1200);
  await moveCursor(page, 260, 28);
  await sleep(3000);
  await moveCursor(page, 1400, 28);
  await sleep(3000);
  await moveCursor(page, 380, 260);
  await sleep(3500);
  await moveCursor(page, 1380, 320);
  await waitUntilSceneEnd('02_solucion', sStart);

  // === ESCENA 3: GESTIÓN DE LA OBRA (CASA LOS ROBLES + EQUIPO) ===
  sStart = Date.now();
  mark('03_obra_equipo');
  await clickBySelector(page, 'button[title*="Configuración"]');
  await sleep(1500);
  await clickByText(page, 'Obra, Gantt y ERP', 'button');
  await sleep(4500);
  await moveCursor(page, 560, 380);
  await sleep(4500);
  await moveCursor(page, 1320, 380);
  await sleep(4500);
  await clickByText(page, 'Equipo', 'header button');
  await sleep(4000);
  await clickByText(page, 'Proveedores', 'aside button');
  await sleep(4000);
  await clickByText(page, 'Contactos', 'aside button');
  await waitUntilSceneEnd('03_obra_equipo', sStart);

  // === ESCENA 4: LAS DOS PLANIFICACIONES ===
  sStart = Date.now();
  mark('04_planificaciones');
  await clickBySelector(page, 'button[title*="Configuración"]');
  await sleep(1200);
  await clickByText(page, 'Obra, Gantt y ERP', 'button');
  await sleep(1500);
  await scrollElementWithText(page, 'Carta Gantt Maestra');
  await sleep(5500);
  await moveCursor(page, 520, 620);
  await sleep(4500);
  await clickByText(page, 'Volver a Planificación', 'button');
  await sleep(3500);
  await clickByText(page, 'Instalación de Puertas y Ventanas Termopanel', 'button, div');
  await sleep(5000);
  await clickByText(page, 'Instalación de WC, Vanitorio y Grifería', 'button, div');
  await sleep(5000);
  await clickByText(page, 'Instalación de Cerámica — Baño Principal y Cocina', 'button, div');
  await waitUntilSceneEnd('04_planificaciones', sStart);

  // === ESCENA 5: OPERACIÓN, CATÁLOGO CONDICIONAL Y SEGUIMIENTO ===
  sStart = Date.now();
  mark('05_catalogo_seguimiento');
  await clickByText(page, 'Catálogo', 'header button');
  await sleep(4500);
  await moveCursor(page, 820, 320);
  await sleep(4500);
  await scrollElementWithText(page, 'Paso 2');
  await sleep(5500);
  await scrollElementWithText(page, 'Paso 5');
  await sleep(5000);
  await clickByText(page, 'Planificación', 'button');
  await sleep(2200);
  await clickByText(page, 'Editar flujo', 'button');
  await sleep(1800);
  await clickByText(page, 'Abrir editor visual', 'button');
  await waitUntilSceneEnd('05_catalogo_seguimiento', sStart);

  // === ESCENA 6: WHATSAPP CON SPLIT-SCREEN DINÁMICO REAL ===
  sStart = Date.now();
  mark('06_whatsapp');
  await clickByText(page, 'Probar paso', 'button');
  await sleep(600);
  await page.evaluate(() => {
    document.getElementById('phone-label').textContent = 'WhatsApp en vivo · Rodrigo Fuentes';
    document.getElementById('call-ui').classList.remove('active');
    document.getElementById('wa-ui').classList.add('active');
    document.getElementById('stage').classList.add('split');
  });
  await sleep(2200);
  await page.evaluate(() => document.getElementById('wa-msg-1').classList.add('show'));
  await sleep(5500);
  await page.evaluate(() => document.getElementById('wa-typing').classList.add('show'));
  await sleep(4000);
  await page.evaluate(() => {
    document.getElementById('wa-typing').classList.remove('show');
    document.getElementById('wa-msg-2').classList.add('show');
  });
  // Fire REAL reply into Dextraba API so the left platform updates live!
  await fetch(`${BASE_URL}/api/automations/auto-casa-ceramica/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stepId: 'step-casa-wa',
      replyText:
        'Sí, confirmado. Ya dejé los 2 focos LED y la extensión eléctrica separados en bodega para partir el lunes a las 8:00.',
      resolvesBlocker: true,
    }),
  });
  await sleep(8000);
  await page.evaluate(() => document.getElementById('stage').classList.remove('split'));
  await waitUntilSceneEnd('06_whatsapp', sStart);

  // === ESCENA 7: LLAMADA CON SPLIT-SCREEN DINÁMICO REAL ===
  sStart = Date.now();
  mark('07_llamada');
  await clickByText(page, 'LLAMADA TWILIO — PASO 2', 'span, div');
  await sleep(1000);
  await clickByText(page, 'Probar paso', 'button');
  await sleep(600);
  await page.evaluate(() => {
    document.getElementById('phone-label').textContent = 'Llamada en vivo · Camila Vega';
    document.getElementById('wa-ui').classList.remove('active');
    document.getElementById('call-ui').classList.add('active');
    document.getElementById('call-state').textContent = 'Llamando...';
    document.getElementById('stage').classList.add('split');
  });
  await sleep(2600);
  await page.evaluate(() => {
    document.getElementById('call-state').textContent = 'En curso · 00:04';
    document.getElementById('call-transcript').innerHTML =
      '<div class="call-speaker">Agente Dextraba</div>' +
      '<div style="margin-top:4px;">“Hola Camila, llamamos de obra Casa Los Robles por Instalación de Cerámica. Necesitamos confirmar 3 sacos de fragüe blanco y 4 bolsas de niveladores antes del lunes a las 8:00.”</div>';
  });
  await sleep(6500);
  await page.evaluate(() => {
    document.getElementById('call-state').textContent = 'En curso · 00:12';
    document.getElementById('call-transcript').innerHTML =
      '<div class="call-speaker client">Camila Vega · Proveedora</div>' +
      '<div style="margin-top:4px;">“Sí, confirmado. El camión sale hoy a las cinco y entrega mañana temprano en Casa Los Robles los 3 sacos de fragüe y los niveladores.”</div>';
  });
  await sleep(6500);
  await page.evaluate(() => {
    document.getElementById('call-state').textContent = 'Llamada finalizada · 00:18';
    document.getElementById('call-waves').style.opacity = '0.2';
  });
  await fetch(`${BASE_URL}/api/automations/auto-casa-ceramica/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stepId: 'step-casa-call',
      replyText:
        'Confirmado por llamada: despacho de 3 sacos de fragüe blanco y 4 bolsas de niveladores llega mañana a las 08:00 a Casa Los Robles.',
      resolvesBlocker: true,
    }),
  });
  await sleep(6500);
  await page.evaluate(() => document.getElementById('stage').classList.remove('split'));
  await waitUntilSceneEnd('07_llamada', sStart);

  // === ESCENA 8: RESULTADO DE LA OPERACIÓN Y CIERRE ===
  sStart = Date.now();
  mark('08_resultado_cierre');
  await clickByText(page, 'Volver a Planificación', 'button');
  await sleep(5500);
  await moveCursor(page, 1360, 320);
  await sleep(6500);
  await page.evaluate(() => {
    document.getElementById('cursor').classList.remove('show');
    document.getElementById('ov-badge').textContent = 'Dextraba · Operación Agéntica de Obra';
    document.getElementById('ov-title').innerHTML =
      'Planifica con certeza.<br/>Libera trabas antes del lunes.';
    document.getElementById('ov-sub').textContent =
      'Carta Gantt, Planificación Semanal, ERP, WhatsApp y Llamadas unificados en una sola plataforma.';
    document.getElementById('ov-c1').innerHTML =
      '<div class="ov-card-title">5/5 Liberadas</div><div class="ov-card-desc">La partida crítica de Casa Los Robles quedó 100% destrabada antes del inicio.</div>';
    document.getElementById('ov-c2').innerHTML =
      '<div class="ov-card-title">Trazabilidad total</div><div class="ov-card-desc">Cada consulta ERP, mensaje de WhatsApp y llamada queda registrada en la obra.</div>';
    document.getElementById('ov-c3').innerHTML =
      '<div class="ov-card-title">Catálogo inteligente</div><div class="ov-card-desc">Flujos condicionales reutilizables y recomendados con IA para cada partida.</div>';
    document.getElementById('ov-c4').innerHTML =
      '<div class="ov-card-title">Entregas a tiempo</div><div class="ov-card-desc">Protege la ruta crítica, evita cuadrillas detenidas y reduce sobrecostos.</div>';
    document.getElementById('overlay').classList.add('show');
  });
  await waitUntilSceneEnd('08_resultado_cierre', sStart);
  await sleep(1500);

  await recorder.stop();
  await browser.close();

  fs.writeFileSync(path.join(OUT_DIR, 'timeline.json'), JSON.stringify(timeline, null, 2));
  console.log(`RECORDED FRAMES + TIMELINE`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
