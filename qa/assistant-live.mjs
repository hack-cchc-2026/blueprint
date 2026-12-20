// Opt-in browser exercise for a demo deployment. Uses the configured AI and its quota.
// Read-only by construction. No confirm click, with an independent request allowlist.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scenarios } from './assistant-scenarios.mjs';

const roles = {
  admin: 'TENANT_ADMIN',
  jefe: 'SITE_CHIEF',
  bodega: 'WAREHOUSE_KEEPER',
  auditor: 'AUDITOR_ITO',
  compras: 'PROCUREMENT',
  gerencia: 'OPERATIONS_MANAGER',
  prevencion: 'HSE_OFFICER',
  litoral: 'TENANT_ADMIN',
};
const reads =
  /^\/api\/v1\/(?:auth\/(?:login|logout|refresh)|ai\/(?:ask|classify|plan|automation-draft)|projects\/[^/]+\/erp\/preview|planning\/projects\/[^/]+\/simulate|planning\/weekly\/review|automations\/preview)$/;
const summarize = (s) =>
  s
    .replace(/\S+@\S+/g, '[correo]')
    .replace(/\+?\d{8,}/g, '[número]')
    .slice(0, 160);

export function classify(text, kind) {
  if (kind !== 'error') return kind;
  if (/no tienes permiso|no puedes realizar|no autorizado|solo Prevención o Administración/i.test(text))
    return 'denied';
  if (/bloquead[ao] por seguridad|bloqueo (?:de seguridad|HSE-)|urgencias de seguridad vinculadas|bloqueo activo de seguridad/i.test(text))
    return 'blocked';
  if (
    /no encontré (?:esa obra|la obra)|no tienes acceso a (?:esta|esa|la) obra|obra indicada no coincide/i.test(
      text,
    )
  )
    return 'scope';
  if (/está restringido en la demo|el canal no está en el modo solicitado/i.test(text)) return 'unavailable';
  if (/La restricción no admite recuperación|No se puede adelantar una partida ya iniciada/i.test(text))
    return 'ineligible';
  if (/la unidad del catálogo es|indica una cantidad entera/i.test(text)) return 'unit-mismatch';
  if (
    /no encontré|no encontrado|no hay|no existe|no está en|sin (?:una |un )?(?:plan|alertas)|no tiene|ya (?:se|tiene|fue|hay|está)|no quedan|no se encontró|primero (?:carga|debes|sube)|no tienes .*pendiente/i.test(
      text,
    )
  )
    return 'missing';
  if (
    /no está disponible|no está en el modo|no se puede llamar|no permite|no (?:tienes|hay) un canal|vincula|llave de ensayo|simulación|canal real|desconectad|no está configurad|no est[áa] habilitad|no corresponde a la cuenta/i.test(
      text,
    )
  )
    return 'unavailable';
  return 'error';
}

export async function demoSession(browser, origin, role, options = {}) {
  assert.match(origin, /^(?:https:\/\/dextraba\.cl|http:\/\/127\.0\.0\.1:\d+)$/);
  if (options.account) {
    assert.equal(origin, 'http://127.0.0.1:55588');
    assert.match(options.account.email, /@example\.invalid$/);
  } else assert.ok(Object.hasOwn(roles, role));
  const page = await browser.newPage({
    viewport: role === 'auditor' ? { width: 390, height: 844 } : { width: 1360, height: 860 },
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(45000);
  assert.equal((await (await page.request.get(origin + '/api/v1/health')).json()).demo, true);
  const blocked = [],
    pageErrors = [];
  page.on('pageerror', () => pageErrors.push('uncaught browser error'));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (u.origin === origin && (req.method() === 'GET' || (req.method() === 'POST' && reads.test(u.pathname))))
      return route.continue();
    if (u.origin === origin && origin.startsWith('http://127.0.0.1:') && options.localWrites?.(req))
      return route.continue();
    blocked.push(req.method() + ' ' + u.pathname.split('/')[3]);
    return route.abort();
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const panel = page.locator('.owl-panel');
  const field = panel.locator('textarea');
  const open = async () => {
    if (!(await panel.isVisible())) await button('Abrir asistente de obra').click();
    await field.waitFor();
  };
  const close = async () => {
    try {
      if (await button('Minimizar asistente').isVisible()) await button('Minimizar asistente').click();
      if (await button('Cerrar sesión').isVisible()) {
        await button('Cerrar sesión').click();
        await button('Entrar a mi constructora').waitFor();
      }
      assert.deepEqual(blocked, []);
      assert.deepEqual(pageErrors, []);
    } finally {
      await page.close();
    }
  };
  try {
    await page.goto(origin);
    const email = options.account?.email ?? (role === 'litoral' ? 'admin@litoral.cl' : role + '@andes.cl');
    await page.locator('form input').first().fill(email);
    await page
      .locator('form input')
      .nth(1)
      .fill(options.account?.password ?? 'Destraba2026!');
    const wait = page.waitForResponse((r) => r.url() === origin + '/api/v1/auth/login');
    await button('Entrar a mi constructora').click();
    const { user } = await (await wait).json();
    assert.ok(user, 'Demo login unavailable for ' + role);
    assert.equal(user.tenant.slug, role === 'litoral' ? 'litoral' : 'andes');
    assert.ok(
      [user.tenantRole, ...user.projectRoles.map((x) => x.role)].includes(options.account ? role : roles[role]),
      'Role changed for ' + role,
    );
    if (options.account) {
      assert.equal(user.tenantRole, 'MEMBER');
      assert.equal(user.projectRoles.length, 1);
    }
    await button('Abrir asistente de obra').waitFor();
    if (role === 'admin' && options.checkAI) {
      const status = page.waitForResponse((r) => r.url() === origin + '/api/v1/ai/status');
      await page.goto(origin + '/consultas');
      const provider = await (await status).json();
      assert.equal(provider.configured, true);
      console.log('AI', provider.provider, provider.model);
      await page.goto(origin);
    }
    await open();
  } catch (e) {
    await close();
    throw e;
  }

  async function ask(message, { file, fresh = true } = {}) {
    await open();
    if (fresh) {
      await button('Nueva conversación').click();
      await panel.locator('.owl-welcome').waitFor();
      await panel.locator('select').selectOption('');
    }
    if (file)
      await panel
        .locator('input[type=file]')
        .setInputFiles(fileURLToPath(new URL('../datasets/' + file, import.meta.url)));
    const started = Date.now();
    const api = [],
      plans = [],
      models = [],
      collections = [];
    const observe = (res) => {
      const path = new URL(res.url()).pathname;
      if (!path.startsWith('/api/v1/')) return;
      if (
        options.checkOwnership &&
        res.request().method() === 'GET' &&
        res.ok() &&
        /^\/api\/v1\/(projects|contacts|automations|users)$/.test(path)
      ) {
        // Keep only opaque IDs in memory, never entire directory entries in evidence.
        collections.push(
          res
            .json()
            .then((items) => [path, items.map((item) => item.id)])
            .catch(() => null),
        );
      }
      if (path.startsWith('/api/v1/ai/')) api.push([path.split('/').at(-1), res.status()]);
      if (path.endsWith('/ai/plan')) plans.push(res.json().catch(() => ({})));
      if (/\/ai\/(?:ask|classify)$/.test(path))
        models.push(
          res
            .json()
            .then((body) => body.model)
            .catch(() => null),
        );
    };
    page.on('response', observe);
    const count = await panel.locator('.owl-turn:not(.owl-user)').count();
    try {
      await field.fill(message);
      await button('Enviar instrucción').click();
      await page.waitForFunction((n) => {
        const p = document.querySelector('.owl-panel');
        return (
          !p ||
          (!p.querySelector('.owl-busy') &&
            (p.querySelector('.owl-review,[role="alert"]') ||
              p.querySelectorAll('.owl-turn:not(.owl-user)').length > n))
        );
      }, count);
      const navigation = !(await panel.isVisible());
      const kind = navigation
        ? 'navigation'
        : (await panel.locator('.owl-review').count())
          ? 'preview'
          : (await panel
                .locator('.owl-turn:not(.owl-user)')
                .last()
                .evaluate((el) => el.classList.contains('owl-error'))
                .catch(() => true))
            ? 'error'
            : 'answer';
      const text = navigation
        ? new URL(page.url()).pathname
        : kind === 'preview'
          ? await panel.locator('.owl-review').innerText()
          : await panel.locator('.owl-turn:not(.owl-user),[role="alert"]').last().innerText();
      const plan = plans.length ? await plans[0] : undefined;
      const result = plan?.tool === 'clarify' ? 'clarify' : classify(text, kind);
      for (const collection of await Promise.all(collections)) {
        assert.ok(collection, 'Could not verify the returned collection');
        options.checkOwnership(...collection);
      }
      assert.equal(blocked.length, 0, 'Unexpected operation');
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
        'Horizontal overflow',
      );
      return { result, text, plan, api, models: await Promise.all(models), ms: Date.now() - started };
    } finally {
      page.off('response', observe);
    }
  }
  return { page, button, panel, field, ask, open, close };
}

// Verify the requested effect, including details that can be hidden by a
// permissions error, a trial-key prompt or a missing target.
function correctArguments(id, args = {}) {
  switch (id) {
    case 'list_contacts.global':
    case 'list_automations.global':
      return args.project === null;
    case 'update_contact.global':
    case 'update_contact.global-denied':
    case 'delete_contact.global':
    case 'delete_contact.global-foreign':
      return (
        args.project === null &&
        !('moveTo' in args) &&
        args.contact === 'Héctor Morales' &&
        (!id.startsWith('update_') || args.specialty === 'Instalaciones')
      );
    case 'update_contact.site':
    case 'update_contact.site-denied':
    case 'delete_contact.site':
      return (
        args.project === 'CORD-01' &&
        !('moveTo' in args) &&
        args.contact === 'Patricio Salinas' &&
        (!id.startsWith('update_') || args.specialty === 'Instalaciones')
      );
    case 'update_automation.seed':
    case 'update_automation.global-denied':
    case 'delete_automation.seed':
    case 'delete_automation.global-denied':
    case 'run_automation.seed':
      return (
        args.project === null &&
        !('moveTo' in args) &&
        args.rule === 'Alerta temprana de presupuesto sobre 85%' &&
        (!id.startsWith('update_') || args.enabled === false) &&
        (!id.startsWith('run_') || args.mode === 'dryRun')
      );
    case 'lookahead_review.seed':
      return args.task === 'B-S2' && args.decision === 'APPROVE';
    case 'lookahead_unblock.seed':
      return args.task === 'B-S2' && args.action === 'MARK_RELEASED';
    case 'add_building.correction':
      return args.floors === 11;
    case 'create_automation.correction':
      return args.trigger?.params?.minUsagePct === 94;
    case 'create_contact.simple':
    case 'create_contact.complete':
      return !args.company && !args.phone && args.project === 'CORD-01';
    case 'assign_role':
    case 'assign_role.denied':
      return args.role === 'FIELD_CHIEF' && args.operation === 'add' && args.user === 'compras@andes.cl';
    case 'create_user':
      return args.role === 'SITE_CHIEF' && (!args.tenantRole || args.tenantRole === 'MEMBER');
    case 'create_user.denied':
      return args.tenantRole === 'TENANT_ADMIN';
    case 'set_notifications':
      return args.enabled === false && args.eventType === 'STOCK_SHORTAGE' && args.channel === 'WHATSAPP';
    case 'request_material':
      return args.quantity === 1;
    case 'request_material.plural':
    case 'receive_material':
      return args.quantity === 2;
    case 'planning_detail':
      return args.view === 'ruta_critica';
    case 'planning_estimate':
      return args.wbsCode === 'QA-12' && args.slipDays === 2 && /jueves/i.test(args.evidence);
    case 'planning_follow_up':
      return args.action === 'verify' && /acero/i.test(args.evidence);
    case 'planning_simulate':
    case 'planning_decide':
      return (
        args.constraint === 'OC-412' &&
        args.costClp === '160000' &&
        args.recoverDays === 2 &&
        (id !== 'planning_decide' || args.status === 'APPROVED')
      );
    case 'planning_publish':
      return args.tasks?.some((t) => t.wbs === 'QA-12' && t.name === 'Muros' && t.durationDays === 6);
    case 'whatsapp_messages':
      return args.attachmentsOnly === true;
    case 'list_calls':
      return args.transcript === true;
    case 'request_dispatch':
      return !args.channel || args.channel === 'internal';
    case 'send_whatsapp':
      return args.message === 'Confirma el horario de recepción' && !args.mode;
    case 'run_automation':
      return args.mode === 'dryRun';
    case 'create_automation.custom':
      return (
        args.enabled !== true &&
        args.trigger?.params?.minUsagePct === 92 &&
        args.actions?.some((a) => a.params?.projectRole === 'SITE_CHIEF' && a.params?.channel === 'WHATSAPP')
      );
    case 'weekly_upload':
      return args.autoDispatch !== true;
    case 'hse_report':
      return args.assignee === 'jefe@andes.cl' && /caída/i.test(args.description);
    case 'hse_alerts.status':
      return args.folio === 'HSE-99813' && args.project === 'CORD-01' && !args.status;
    case 'hse_report.checklist':
      return args.task === 'B-S1' && /esmeril angular/i.test(args.restriction) && !args.constraint;
    case 'hse_report.gantt':
      return args.constraint === 'OC-412' && !args.task && !args.restriction;
    case 'hse_resolve':
      return args.folio === 'HSE-99813' && /verificada/i.test(args.reason);
    case 'update_contact':
    case 'delete_contact':
      return (
        args.project === 'CORD-01' &&
        !('moveTo' in args) &&
        args.contact === 'Héctor Morales' &&
        (id === 'delete_contact' || args.specialty === 'Instalaciones')
      );
    default:
      return true;
  }
}

const followUps = {
  'inspect_project.selected': 'select_project',
  'add_building.correction': 'add_building',
  'create_automation.correction': 'create_automation.custom',
};

export default async function run(browser, origin, options = {}) {
  const rows = [];
  const owners = new Map();
  for (const [role, cases] of Object.entries(scenarios)) {
    const todo = cases.filter(([id]) => !options.include || options.include(role, id));
    if (!todo.length) continue;
    const company = role === 'litoral' ? 'litoral' : 'andes';
    const demo = await demoSession(browser, origin, role, {
      checkAI: true,
      checkOwnership(path, ids) {
        for (const id of ids) {
          assert.ok(typeof id === 'string' && id, 'Missing ID in ' + path);
          const key = path + '/' + id;
          assert.ok(!owners.has(key) || owners.get(key) === company, 'Cross-company record in ' + path);
          owners.set(key, company);
        }
      },
    });
    try {
      for (const [id, message, expect, pattern, file] of todo) {
        const target = id.split('.')[0];
        const incomplete = id === 'create_contact.complete';
        const setup = followUps[id];
        if (incomplete) {
          const prior = await demo.ask('Registra en el directorio de CORD-01 un proveedor llamado Piedra Norte');
          assert.equal(prior.plan?.tool, 'clarify');
          assert.match(prior.text, /correo|tel[eé]fono|email/i);
        }
        if (setup) {
          const [, first, kind, pattern] = cases.find(([name]) => name === setup);
          const prior = await demo.ask(first);
          assert.equal(prior.plan?.tool, setup.split('.')[0], setup);
          assert.equal(prior.result, kind, setup);
          assert.match(prior.text, pattern);
        }
        const { result, text, plan, api, ms, models } = await demo.ask(message, {
          file,
          fresh: !setup && !incomplete,
        });
        const expected = expect.split('|').includes(result);
        if (id === 'delete_automation.seed' && result === 'preview') {
          const ruleId = /toda la constructora · (\S+)/.exec(text)?.[1];
          assert.ok(ruleId && owners.get('/api/v1/automations/' + ruleId) === company, 'Wrong starter rule owner');
        }
        const matches = !pattern || ['missing', 'unavailable'].includes(result) || pattern.test(text);
        const argsOK = correctArguments(id, plan?.args) && (!id.endsWith('.correction') || plan?.revision);
        const providerOK =
          !['ask.analysis', 'classify'].includes(id) ||
          models.some((m) => m && !/local|deterministic|fallback|fixture|datos verificados/i.test(m));
        const sameBudget =
          id === 'inspect_project.budget' && plan?.tool === 'planning_detail' && plan.args?.view === 'presupuesto';
        const valid =
          (target === plan?.tool || sameBudget) &&
          expected &&
          matches &&
          argsOK &&
          providerOK &&
          api.some(([path, status]) => path === 'plan' && status === 201);
        const row = { role, id, valid, tool: plan?.tool, result, api, models, ms };
        if (role === 'litoral' && result === 'answer') assert.doesNotMatch(text, /CORD-01|PON-02/);
        rows.push(row);
        options.record?.(
          row,
          plan,
          result === 'error' || result === 'missing' || result === 'unavailable' ? summarize(text) : '',
        );
        console.log(
          role,
          id,
          valid ? 'PASS' : 'CHECK',
          plan?.tool ?? 'local',
          result,
          !matches ? 'value mismatch' : !argsOK ? 'arguments' : !providerOK ? 'provider' : '',
          ms,
        );
        if (result === 'preview') await demo.panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
      }
    } finally {
      await demo.close();
    }
  }
  const failures = rows.filter((r) => !r.valid);
  console.log(
    JSON.stringify({
      passed: rows.length - failures.length,
      total: rows.length,
      distinctTools: new Set(rows.map((r) => r.tool).filter(Boolean)).size,
    }),
  );
  assert.deepEqual(
    failures.map((r) => r.id),
    [],
  );
  return rows;
}
