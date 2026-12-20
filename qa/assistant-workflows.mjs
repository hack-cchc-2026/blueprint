// Only for the local QA stack on loopback with a temporary DB, simulated
// channels, and no outbound worker. Each confirmation permits one expected request.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { demoSession } from './assistant-live.mjs';
import { scenarios } from './assistant-scenarios.mjs';

const endpoints = {
  create_project: 'POST projects',
  edit_project: 'PATCH projects/:',
  set_working_hours: 'PATCH projects/:/working-hours',
  add_building: 'POST projects/:/buildings',
  edit_building: 'PATCH projects/:/buildings/:',
  delete_building: 'DELETE projects/:/buildings/:',
  add_material: 'POST projects/:/material-receipts',
  receive_material: 'POST projects/:/material-receipts',
  request_material: 'POST projects/:/internal-dispatches',
  issue_material: 'PATCH projects/:/internal-dispatches/:',
  request_dispatch: 'PATCH projects/:/purchase-orders/:/dispatch-request',
  create_user: 'POST users',
  update_user: 'PATCH users/:/roles',
  assign_role: 'PATCH users/:/roles',
  set_notifications: 'PATCH users/:/notifications',
  create_contact: 'POST contacts',
  update_contact: 'PATCH contacts/:',
  delete_contact: 'DELETE contacts/:',
  create_automation: 'POST automations',
  update_automation: 'PATCH automations/:',
  delete_automation: 'DELETE automations/:',
  run_automation: 'POST automations/:/run',
  advance_mission: 'POST automations/missions/:/advance',
  planning_publish: 'POST planning/projects/:/plans',
  planning_decide: 'POST planning/projects/:/decisions',
  weekly_upload: 'POST planning/weekly/upload',
  weekly_action: 'POST planning/weekly/alerts/:/action',
  lookahead_demo: 'POST planning/lookahead/demo-bathroom',
  lookahead_upload: 'POST planning/lookahead/upload',
  lookahead_mode: 'PATCH planning/lookahead/plans/:/tasks/:/mode',
  lookahead_suggest: 'POST planning/lookahead/plans/:/tasks/:/suggest',
  lookahead_add: 'POST planning/lookahead/plans/:/tasks/:/constraints',
  lookahead_review: 'POST planning/lookahead/plans/:/tasks/:/constraints/:/review',
  lookahead_unblock: 'POST planning/lookahead/plans/:/tasks/:/constraints/:/unblock',
  hse_report: 'POST events/hse',
  hse_acknowledge: 'POST events/hse/:/ack',
  hse_resolve: 'POST events/hse/:/resolve',
  send_whatsapp: 'POST whatsapp/send',
  start_call: 'POST voice/call',
  set_channel_mode: 'POST whatsapp/mode',
  hangup_call: 'POST voice/calls/call_qa_832/hangup',
};

export default async function workflows(browser, origin, include = /.*/) {
  assert.equal(origin, 'http://127.0.0.1:55588');
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  const actors = new Map(),
    accounts = new Map();
  const results = [],
    failures = [];
  let permit;
  function localWrites(req) {
    if (!permit) return false;
    const endpoint = req.method() + ' ' + new URL(req.url()).pathname.replace(/^\/api\/v1\//, '');
    if (!permit.pattern.test(endpoint) || permit.request) return false;
    if (['start_call', 'send_whatsapp'].includes(permit.tool) && req.postDataJSON().transportMode !== 'sim')
      return false;
    if (permit.tool === 'set_channel_mode' && req.postDataJSON().mode !== 'sim') return false;
    if (permit.tool === 'weekly_upload' && req.postDataBuffer().toString().includes('\r\n\r\ntrue\r\n'))
      return false;
    if (permit.tool === 'request_dispatch' && req.postDataJSON().whatsapp?.transportMode === 'real') return false;
    if (
      permit.tool === 'run_automation' &&
      !req.postDataJSON().dryRun &&
      (!permit.rule || endpoint !== 'POST automations/' + permit.rule + '/run')
    )
      return false;
    permit.request = req;
    return true;
  }
  async function session(role) {
    if (!actors.has(role))
      actors.set(role, await demoSession(browser, origin, role, { localWrites, account: accounts.get(role) }));
    return actors.get(role);
  }
  async function run(name, fn) {
    if (!include.test(name)) return;
    try {
      await fn();
      console.log('PASS', name);
    } catch (e) {
      console.error('FAIL', name, e.message.slice(0, 430));
      failures.push(name);
    } finally {
      permit = undefined;
    }
  }
  async function step(role, tool, message, options = {}) {
    const { ask, panel, page } = await session(role);
    const name = tool.split('.')[0];
    const example = Object.values(scenarios)
      .flat()
      .find(([id]) => tool === id);
    const q = message || example?.[1];
    assert.ok(q, tool);
    const { text, plan, result, api } = await ask(q, { file: options.file || example?.[4], fresh: options.fresh });
    const expected = options.expect || (endpoints[name] ? 'preview' : 'answer');
    const summary = [role, tool, result, plan?.tool, JSON.stringify(plan?.args || plan), text.slice(0, 220)].join(
      ' ',
    );
    assert.equal(plan?.tool, name, summary);
    assert.ok(
      api.some(([n, status]) => n === 'plan' && status === 201),
      summary,
    );
    assert.equal(result, expected, summary);
    if (options.check) assert.match(text, options.check, summary);
    if (expected !== 'preview' || options.preview) {
      console.log('CHECKED', role, tool, result);
      results.push(name);
      return { text };
    }
    const path = tool === 'set_channel_mode.calls' ? 'POST voice/mode' : endpoints[name];
    const pattern = new RegExp('^' + path.replaceAll(':', '[^/]+') + '$');
    assert.equal(await panel.locator('.owl-review').count(), 1);
    if (name === 'create_user')
      await panel.locator('input[type="password"]').fill(options.password ?? randomUUID() + '!9aA');
    permit = { tool: name, pattern, rule: options.rule };
    await panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.owl-busy,.owl-review'));
    const request = permit.request;
    permit = undefined;
    const response = await request?.response();
    const reply = await panel.locator('.owl-turn:not(.owl-user)').last().innerText();
    if (!response?.ok() || (await panel.locator('.owl-error').count()))
      throw new Error(tool + ' ' + response?.status() + ' ' + reply.slice(0, 280));
    const data = await response.json();
    console.log('SAVED', role, tool, response.status(), reply.slice(0, 95).replaceAll('\n', ' '));
    results.push(name);
    return { text: reply, data, request };
  }
  const admin = (...args) => step('admin', ...args);
  try {
    await run('assistant-status', () =>
      step('auditor', 'assistant_status', null, { check: /Asistente activo · \S+/ }),
    );
    await run('projects', async () => {
      const code = 'N-' + suffix;
      await step(
        'gerencia',
        'create_project',
        'Registra una obra en Los Andes con nombre Volcán Azul y código ' + code + ' y costo diario de $480.000',
        { check: /480.000/ },
      );
      await admin('edit_project', 'Ajusta en la obra ' + code + ' el costo diario a $550.000', {
        check: /550.000/,
      });
      await admin(
        'set_working_hours',
        'Cambia el horario de la obra ' + code + ' a lunes a viernes de 07:30 a 16:30',
        { check: /07:30.*16:30/ },
      );
      await admin('inspect_project', '¿Cuál es el horario de trabajo de la obra ' + code + '?', {
        check: /07:30.*16:30/,
      });
      await admin('add_building', 'Crea en la obra ' + code + ' el edificio Brisa con código BR-81 de 9 pisos', {
        check: /BR-81.*9 pisos/,
      });
      await admin('edit_building', 'Cambia el edificio BR-81 de la obra ' + code + ' a 12 pisos', {
        check: /12 pisos/,
      });
      await admin('inspect_project', '¿Qué edificios hay en la obra ' + code + '?', {
        check: /BR-81(?:\s+·)?\s+Brisa · 12 pisos\b/,
      });
      await admin('delete_building', 'Elimina el edificio BR-81 de la obra ' + code, { check: /BR-81/ });
      const after = await admin('inspect_project', 'Lista los edificios de la obra ' + code);
      assert.doesNotMatch(after.text, /BR-81/);
    });
    await run('correction', async () => {
      const code = 'T-' + suffix;
      await admin('add_building', 'Agrega a CORD-01 la torre de 7 pisos llamada Arce, con código ' + code, {
        preview: true,
        check: /7 pisos/,
      });
      await admin('add_building', 'Corrige solo el número de pisos a 11', {
        fresh: false,
        check: new RegExp(code + '.*11 pisos'),
      });
      await admin('delete_building', 'Elimina el edificio ' + code + ' de la obra CORD-01', {
        check: new RegExp(code),
      });
    });
    await run('directory', async () => {
      const name = 'Taller ' + suffix,
        email = 'prueba' + suffix.toLowerCase() + '@example.invalid';
      await admin(
        'create_contact',
        'Añade al directorio de CORD-01 un proveedor llamado ' + name + ' con email ' + email,
        { check: new RegExp(suffix + '@example', 'i') },
      );
      await admin('update_contact', 'En CORD-01 cambia la especialidad del contacto ' + name + ' a Fachadas', {
        check: /Fachadas/i,
      });
      const found = await admin('list_contacts', 'Busca el contacto ' + name + ' en el directorio de CORD-01', {
        check: new RegExp(suffix + '@example', 'i'),
      });
      assert.match(found.text, /Fachadas/i);
      await admin('delete_contact', 'Elimina del directorio el contacto ' + name + ' de la obra CORD-01');
      const after = await admin('list_contacts', 'Busca el contacto ' + name + ' en el directorio de CORD-01');
      assert.doesNotMatch(after.text, new RegExp(suffix + '@example', 'i'));
    });
    await run('global-contact', async () => {
      const name = 'Central ' + suffix;
      const email = 'central' + suffix.toLowerCase() + '@example.invalid';
      const created = await admin(
        'create_contact',
        'Registra un proveedor global para toda la constructora llamado ' + name + ' con correo ' + email,
        { check: /Toda la constructora/i },
      );
      assert.equal(created.data.projectId, null);
      const edit = 'Cambia la especialidad del proveedor global «' + name + '» a Herramientas';
      await step('jefe', 'update_contact', edit, { expect: 'denied' });
      const updated = await admin('update_contact', edit, { check: /Herramientas/ });
      assert.equal(updated.data.id, created.data.id);
      assert.equal(updated.data.projectId, null);
      assert.equal(updated.data.email, email);
      assert.equal(updated.data.specialty, 'Herramientas');
      const removed = await admin('delete_contact', 'Quita del directorio al proveedor global «' + name + '»');
      assert.ok(removed.request.url().endsWith('/' + created.data.id));
    });
    await run('global-rule', async () => {
      const name = 'Margen ' + suffix;
      const created = await admin(
        'create_automation',
        'Crea para toda la constructora la automatización global pausada «' +
          name +
          '». Cuando una cuenta supere el 92% del presupuesto, muestra una alerta en pantalla.',
        { check: /Toda la constructora.*Inactiva/i },
      );
      assert.equal(created.data.projectId, null);
      assert.equal(created.data.enabled, false);
      const edit = 'Cambia solo la descripción de la regla global «' + name + '» a «Revisión de costos»';
      await step('jefe', 'update_automation', edit, { expect: 'denied' });
      const updated = await admin('update_automation', edit, { check: /Revisión de costos/i });
      assert.equal(updated.data.id, created.data.id);
      assert.equal(updated.data.projectId, null);
      assert.equal(updated.data.enabled, false);
      assert.equal(updated.data.trigger.params.minUsagePct, 92);
      const trial = await admin('run_automation', 'Haz una prueba sin envíos de la regla global «' + name + '»', {
        check: /Todas las obras visibles/,
      });
      assert.ok(trial.request.postDataJSON().dryRun);
      assert.equal(trial.request.postDataJSON().projectId, undefined);
      const removed = await admin('delete_automation', 'Elimina la automatización global «' + name + '»');
      assert.ok(removed.request.url().endsWith('/' + created.data.id));
    });
    await run('team', async () => {
      const email = 'operadora' + suffix.toLowerCase() + '@example.invalid';
      await step(
        'gerencia',
        'create_user',
        'Crea la usuaria Julia Prado con correo ' +
          email +
          ' como miembro y cargo de operadora de máquina en CORD-01',
        { check: /Operador/i },
      );
      await admin('update_user', 'Cambia el nivel de constructora de ' + email + ' a gerente de operaciones', {
        check: /Gerencia|Gerente/i,
      });
      await admin(
        'assign_role',
        'Añade a ' + email + ' el cargo adicional de jefe de terreno en CORD-01 sin quitar otros cargos',
        { check: /terreno/i },
      );
      await step(
        'gerencia',
        'set_notifications',
        'Activa para ' + email + ' los avisos de quiebre de stock por WhatsApp',
        { check: /stock/i },
      );
      const check = await admin('list_users', 'Busca en el equipo a ' + email);
      assert.match(check.text, /terreno/i);
      assert.match(check.text, /Operador/i);
    });
    const newAccounts = {
      SITE_ADMIN: 'administradora de obra',
      FIELD_CHIEF: 'jefa de terreno',
      MACHINERY_CHIEF: 'jefa de maquinaria',
      BIM_COORDINATOR: 'coordinadora BIM',
      OPERATOR: 'operadora de máquina',
    };
    for (const [role, title] of Object.entries(newAccounts))
      await run('member-' + role, async () => {
        const email = 'qa.' + role.toLowerCase() + '.' + suffix.toLowerCase() + '@example.invalid';
        const password = randomUUID() + '!9aA';
        await admin(
          'create_user',
          'Crea una usuaria llamada Sol Díaz con correo ' +
            email +
            ' como integrante de obra con cargo de ' +
            title +
            ' en CORD-01',
          { password, check: new RegExp(email, 'i') },
        );
        accounts.set(role, { email, password });
        const actor = await session(role);
        const accessible = await step(role, 'list_projects', '¿A qué obras de mi constructora tengo acceso?', {
          check: /CORD-01/,
        });
        assert.doesNotMatch(accessible.text, /PON-02|PTO-01/);
        await step(role, 'inspect_project.denied', null, { expect: 'scope' });
        await step(role, 'create_project.denied', null, { expect: 'denied' });
        await step(role, 'receive_material.denied', null, { expect: 'denied' });
        if (role === 'SITE_ADMIN' || role === 'FIELD_CHIEF') {
          await step(
            role,
            'request_material',
            'Solicita a bodega una unidad de SAN-WC-01 para el frente Taller ' + suffix + ' en CORD-01',
            { preview: true, check: /Taller/i },
          );
          if (role === 'FIELD_CHIEF') {
            await admin(
              'assign_role',
              'Reemplaza todos los cargos de ' + email + ' en CORD-01 por el de auditor ITO',
              { check: /→ Auditor/ },
            );
            // Two tabs, real sessions. The only permitted write was the admin's role change.
            await actor.panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
            await actor.page.waitForFunction(() => !document.querySelector('.owl-review,.owl-busy'));
            assert.match(
              await actor.page.locator('body').innerText(),
              /permisos cambiaron|sesión (?:cambió|venció|expiró)|Entrar a mi constructora/i,
            );
            console.log('CHECKED confirmation after revocation');
          } else {
            await actor.panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
            await step(role, 'hse_report', null, { preview: true, check: /Patio Azul/ });
            await actor.panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
          }
        } else {
          await step(role, 'request_material', null, { expect: 'denied' });
          await step(
            role,
            'create_contact',
            'Añade el proveedor Pruebas ' + suffix + ' con email pruebas' + suffix + '@example.invalid a CORD-01',
            { preview: true, check: /Pruebas/i },
          );
          await actor.panel.getByRole('button', { name: 'Cancelar', exact: true }).click();
        }
      });
    await run('warehouse', async () => {
      const sku = 'MAT-' + suffix;
      await step(
        'gerencia',
        'add_material',
        'Crea en la bodega de CORD-01 un nuevo material llamado Tornillo Zinc con SKU ' +
          sku +
          ', unidad kg y 40 kg iniciales',
        { check: /40 kg/ },
      );
      await step(
        'bodega',
        'receive_material',
        'Registra la recepción de 12 kg del material ' + sku + ' en CORD-01',
        { check: /12 kg/ },
      );
      const order = await step(
        'jefe',
        'request_material',
        'Solicita 6 kilos de ' + sku + ' a la bodega de CORD-01 para el frente Patio ' + suffix,
        { check: /6 kg/ },
      );
      assert.ok(order.data.folio);
      await step(
        'bodega',
        'issue_material',
        'Entrega 4 kg de la solicitud interna ' + order.data.folio + ' en CORD-01',
        { check: /4 kg/ },
      );
      const read = await step(
        'jefe',
        'warehouse_requests',
        'Consulta las solicitudes de bodega pendientes para el frente Patio ' + suffix + ' en CORD-01',
      );
      assert.match(read.text, /pendiente 2 kg/);
    });
    await run('hse', async () => {
      const report = await step('prevencion', 'hse_report', null, { check: /Patio Azul/ });
      const folio = report.data.folio;
      assert.ok(folio);
      await step('jefe', 'hse_acknowledge', 'Acusa recibo de la urgencia ' + folio + ' en la obra CORD-01');
      await step(
        'jefe',
        'hse_resolve',
        'Resuelve la alerta de seguridad ' + folio + ' en la obra CORD-01 por riesgo eliminado en terreno',
        { expect: 'denied' },
      );
      await step(
        'prevencion',
        'hse_resolve',
        'Resuelve la alerta de seguridad ' + folio + ' en la obra CORD-01 por riesgo eliminado en terreno',
        { check: /riesgo eliminado/i },
      );
      await step(
        'prevencion',
        'hse_alerts',
        'Muéstrame la urgencia HSE resuelta con folio ' + folio + ' en CORD-01',
        { check: /Resuelta/ },
      );
    });
    await run('lookahead', async () => {
      await admin('lookahead_demo');
      await admin('lookahead_upload');
      await admin('lookahead_mode');
      const suggested = await admin('lookahead_suggest');
      const task = suggested.data.tasks?.find((t) => t.wbsCode === 'B-S2');
      const title = task?.constraints?.find((c) => c.approvalStatus === 'PENDING_REVIEW')?.title;
      if (title)
        await admin(
          'lookahead_review',
          'Aprueba la sugerencia de restricción «' +
            title +
            '» de la tarea B-S2 del plan de tres semanas en CORD-01',
        );
      await admin('lookahead_add');
      await admin(
        'lookahead_list',
        'Muéstrame el checklist de la partida B-S2 del plan de tres semanas en CORD-01',
        { check: /Revisar andamios/i },
      );
      await admin('lookahead_unblock');
      await admin('lookahead_list', 'Lista el checklist de la tarea B-S2 de las tres semanas de CORD-01', {
        check: /Revisar andamios.*LIBERADA/i,
      });
    });
    await run('gantt', async () => {
      await admin(
        'planning_publish',
        'Publica una versión de la Gantt de CORD-01, con inicio y corte el 2026-12-21 y costo diario de 1200000 CLP. Partidas SEM-01 Instalación de WC de 3 días, SEM-02 Perforación de 2 días depende de SEM-01, SEM-03 Enfierradura de 3 días depende de SEM-02',
        { check: /SEM-03/ },
      );
      await admin('planning_detail', 'Dime la ruta crítica de la obra CORD-01', { check: /SEM-03/ });
      await admin('weekly_upload', null, { check: /Sin activar/i });
      await admin('weekly_alerts', null, { check: /SEM-01/ });
      await admin(
        'planning_simulate',
        'Simula recuperar un día con un costo de 150000 CLP para la traba SEM-01 de CORD-01 sin guardar la decisión',
      );
      await admin(
        'planning_decide',
        'Aprueba recuperar 1 día con costo de 150000 pesos en la traba SEM-01 de CORD-01',
        { check: /150.000/ },
      );
      await admin('planning_detail', 'Consulta las decisiones registradas en CORD-01', { check: /150.000/ });
      await admin('weekly_action');
    });
    await run('channels', async () => {
      await admin('set_channel_mode', null, { check: /Simula/i });
      await admin('set_channel_mode.calls', null, { check: /Simula/i });
      const wa = await admin(
        'send_whatsapp',
        'Envía un WhatsApp simulado al jefe de obra de CORD-01 que diga «Confirma la recepción del WC»',
        { check: /Simula/i },
      );
      assert.ok(wa.data.jobId.startsWith('sim_'));
      await admin('whatsapp_delivery', '¿En qué estado está el envío de WhatsApp con ID ' + wa.data.jobId + '?');
      await admin(
        'whatsapp_messages',
        'Busca en WhatsApp de CORD-01 los mensajes con la frase «Confirma la recepción»',
        { check: /recepci/i },
      );
      await admin(
        'start_call',
        'Haz una llamada simulada al jefe de obra en CORD-01 para preguntar la hora de entrega del material',
        { check: /Simula/i },
      );
      await admin('list_calls', 'Muéstrame las transcripciones de las llamadas recientes', { check: /Simula/i });
    });
    await run('attachment', async () => {
      const msg = 'Descarga el archivo qa-materiales.pdf recibido por WhatsApp';
      await step('litoral', 'download_whatsapp', msg, { expect: 'missing' });
      await admin('whatsapp_messages', 'Muéstrame los mensajes de WhatsApp de CORD-01 con archivos adjuntos', {
        check: /qa-materiales.pdf/,
      });
      await admin('download_whatsapp', msg, { expect: 'preview', preview: true, check: /qa-materiales.pdf/ });
      const actor = await session('admin');
      const wait = actor.page.waitForEvent('download');
      await actor.panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
      const file = await wait;
      assert.equal(file.suggestedFilename(), 'qa-materiales.pdf');
      assert.equal(await readFile(await file.path(), 'utf8'), 'QA protected download');
      await file.delete();
    });
    await run('hangup', async () => {
      const msg = 'Cuelga la llamada en curso con identificador call_qa_832';
      await step('auditor', 'hangup_call', msg, { expect: 'denied' });
      const call = await admin('hangup_call', msg, { check: /call_qa_832/ });
      assert.equal(call.data.status, 'completed');
      await admin('hangup_call', msg, { expect: 'missing' });
    });
    await run('automations', async () => {
      const name = 'Resguardo ' + suffix;
      await admin(
        'create_automation',
        'Para CORD-01 crea una regla pausada llamada ' +
          name +
          '. Si el uso de una cuenta supera el 92% del presupuesto, genera una alerta en pantalla',
        { check: /92/ },
      );
      await admin('list_automations', '¿Qué condiciones y acciones tiene la regla ' + name + ' en CORD-01?', {
        check: /92/,
      });
      await admin('update_automation', 'Activa la automatización ' + name + ' en CORD-01', { check: /activa/i });
      await admin('run_automation', 'Haz una prueba sin envíos de la regla guardada ' + name + ' en CORD-01', {
        check: /sin envíos/i,
      });
      await admin('list_runs', 'Consulta el historial de pruebas de la regla ' + name + ' en CORD-01');
      await admin('delete_automation', 'Borra la regla ' + name + ' en CORD-01');
    });
    await run('rule-edits', async () => {
      const name = 'Revisión ' + suffix;
      await admin(
        'create_automation',
        'Crea en CORD-01 una regla pausada llamada ' +
          name +
          '. Si el uso del presupuesto de una cuenta supera el 91%, avisa al jefe de obra por WhatsApp.',
        { preview: true, check: /91/ },
      );
      const corrected = await admin(
        'create_automation',
        'Corrige solo el umbral del presupuesto a 94 por ciento.',
        { fresh: false, check: /94/ },
      );
      assert.equal(corrected.data.trigger.params.minUsagePct, 94);
      assert.equal(corrected.data.actions[0].params.channel, 'WHATSAPP');
      assert.equal(corrected.data.enabled, false);
      const updated = await admin(
        'update_automation',
        'Modifica la regla ' +
          name +
          ' de CORD-01. El disparador de uso del presupuesto debe activarse al superar el 96 por ciento. Conserva sus acciones.',
        { check: /96/ },
      );
      assert.equal(updated.data.trigger.params.minUsagePct, 96);
      assert.equal(updated.data.actions[0].params.channel, 'WHATSAPP');
      assert.equal(updated.data.enabled, false);
      await admin('delete_automation', 'Borra la regla ' + name + ' en CORD-01');
    });
    await run('missions', async () => {
      const name = 'Cotización ' + suffix,
        contact = 'Proveedor ' + suffix;
      const email = 'cotiza' + suffix.toLowerCase() + '@example.invalid';
      const recipient = await admin(
        'create_contact',
        'Agrega al directorio de CORD-01 un proveedor llamado ' + contact + ' con correo ' + email,
      );
      await admin('weekly_upload', null, { check: /Sin activar/i });
      const rule = await admin(
        'create_automation',
        'Crea en CORD-01 una regla pausada llamada ' +
          name +
          '. Ante un faltante en el plan semanal inicia una gestión autónoma con el contacto específico del directorio «' +
          contact +
          '» solo por correo electrónico para obtener la fecha de entrega. Debe funcionar 24/7.',
        { check: new RegExp(email, 'i') },
      );
      const params = rule.data.actions[0].params;
      assert.deepEqual(rule.data.conditions, []);
      assert.equal(params.contactId, recipient.data.id);
      assert.deepEqual(params.channelLadder, ['EMAIL']);
      assert.equal(rule.data.respectWorkingHours, false);
      await admin('update_automation', 'Activa la automatización ' + name + ' en CORD-01');
      // This disposable stack routes all three transports to the simulator.
      // Restrict the run to our own rule and the reserved invalid address.
      await admin(
        'run_automation',
        'Ejecuta ahora la regla guardada ' + name + ' en CORD-01 con sus acciones activas',
        { rule: rule.data.id, check: /Ejecutar con efectos reales/ },
      );
      const list = await admin(
        'list_missions',
        'Lista las gestiones de contacto pendientes de respuesta en CORD-01',
        { check: new RegExp(contact) },
      );
      const ids = Array.from(
        list.text.matchAll(new RegExp(contact + '[^\\n]*\\nSimulación · WAITING_REPLY · EMAIL · (\\w+)', 'g')),
        (m) => m[1],
      );
      assert.ok(ids.length >= 1 && ids.length <= 3);
      await step(
        'auditor',
        'advance_mission',
        'Cancela la gestión de contacto con identificador ' + ids[0] + ' en CORD-01',
        { expect: 'denied' },
      );
      for (const id of ids) {
        const result = await admin(
          'advance_mission',
          'Cancela la gestión de contacto con identificador ' + id + ' en CORD-01',
          { check: new RegExp(contact) },
        );
        assert.equal(result.data.status, 'CANCELLED');
        await admin('list_missions', 'Muéstrame el detalle de la gestión de contacto ' + id + ' en CORD-01', {
          check: /CANCELLED/,
        });
      }
      await admin('delete_automation', 'Borra la regla ' + name + ' en CORD-01');
      await admin('delete_contact', 'Elimina del directorio el contacto ' + contact + ' de la obra CORD-01');
    });
    await run('dispatch', async () => {
      const simulation = await admin(
        'request_dispatch',
        'Simula por WhatsApp el despacho del saldo pendiente de OC-412 en CORD-01',
        { check: /Simular WhatsApp/i },
      );
      assert.equal(simulation.data.status, 'SIMULATED');
      const internal = await admin('request_dispatch', null, { check: /interno/i });
      assert.equal(internal.data.status, 'INTERNAL');
    });
    await run('gantt-hse', async () => {
      const publish = 'Publica una versión de la Gantt de CORD-01, inicio y corte el 2026-12-21, costo diario de 1200000 CLP, partida SEM-01 Instalación de WC de 3 días sin predecesoras';
      await admin('planning_publish', publish, { check: /SEM-01/ });
      const week = await admin('weekly_upload', null, { check: /Sin activar/i });
      const shortage = week.data.alerts.find((a) => a.wbsCode === 'SEM-01');
      assert.ok(shortage?.constraintId);
      const simulation = 'Simula recuperar un día por 150000 pesos en la traba SEM-01 de CORD-01 sin guardar la decisión';
      await admin('planning_simulate', simulation, { check: /SEM-01/ });

      // An incident can be filed by another user while a review is open.
      await admin('planning_publish', publish, { preview: true, check: /SEM-01/ });
      const report = 'Publica una urgencia HSE en CORD-01 en el frente Torre Norte por peligro de caída. Asigna a jefe@andes.cl y vincula el reporte a la traba SEM-01 de la Gantt.';
      const { data } = await step('prevencion', 'hse_report', report, { check: /Gantt.*SEM-01/i });
      assert.equal(data.constraintId, shortage.constraintId);
      assert.equal(data.lookaheadConstraintId, null);
      const { folio } = data;
      const reviewer = await session('admin');
      permit = { tool: 'planning_publish', pattern: /^POST planning\/projects\/[^/]+\/plans$/ };
      await reviewer.panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await reviewer.page.waitForFunction(() => !document.querySelector('.owl-busy,.owl-review'));
      assert.equal((await permit.request?.response())?.status(), 409);
      permit = undefined;
      assert.match(await reviewer.panel.locator('.owl-error').last().innerText(), new RegExp(folio));
      console.log('CHECKED admin planning_publish blocked-at-confirmation');
      results.push('planning_publish');
      const blocked = { expect: 'blocked', check: /SEM-01/ };
      await step('auditor', 'planning_detail', 'Muéstrame las trabas de la Gantt de CORD-01', { check: new RegExp(folio) });
      await admin('planning_simulate', simulation, blocked);
      await admin('weekly_action', null, blocked);
      await admin('planning_publish', publish, { expect: 'blocked', check: new RegExp(folio) });
      await step('auditor', 'hse_acknowledge', 'Acusa recibo de ' + folio + ' en CORD-01', { expect: 'denied' });
      await step('jefe', 'hse_acknowledge', 'Acusa recibo de ' + folio + ' en CORD-01');
      await admin('planning_decide', 'Aprueba recuperar 1 día por 150000 pesos en la traba SEM-01 de CORD-01', blocked);
      const close = 'Resuelve la urgencia ' + folio + ' en CORD-01 por instalación e inspección de barandas';
      await step('gerencia', 'hse_resolve', close, { expect: 'denied' });
      await step('prevencion', 'hse_resolve', close, { check: new RegExp(folio) });
      await admin('planning_simulate', simulation, { check: /SEM-01/ });
      await admin('weekly_action', null, { check: /SEM-01/ });
    });
    await run('linked-hse', async () => {
      await admin('lookahead_demo');
      const added = await admin('lookahead_add', null, { check: /Revisar andamios.*SEGURIDAD/i });
      const task = (plan) => plan.tasks.find((row) => row.wbsCode === 'B-S2');
      const safety = task(added.data).constraints.find((c) => c.title === 'Revisar andamios');
      assert.ok(safety?.id && safety.category === 'SEGURIDAD' && safety.approvalStatus === 'APPROVED');
      const checklist = 'Muéstrame el checklist de la partida B-S2 del plan de tres semanas en CORD-01';
      const release = 'Marca como liberada la restricción «Revisar andamios» del checklist de B-S2 en CORD-01';
      const report = async (risk) => {
        const { data } = await step(
          'prevencion',
          'hse_report',
          'Reporta una urgencia HSE en CORD-01, frente Patio Azul, por ' + risk +
            '. Asigna a jefe@andes.cl y vincúlala a la restricción de seguridad «Revisar andamios» del checklist de la partida B-S2 del plan de tres semanas.',
          { check: /B-S2[\s\S]*Revisar andamios/i },
        );
        assert.equal(data.lookaheadConstraintId, safety.id);
        assert.equal(data.constraintId, null);
        assert.equal(data.status, 'OPEN');
        assert.match(data.folio, /^HSE-\d+$/);
        const read = await step('auditor', 'lookahead_list', checklist);
        assert.ok(read.text.includes(data.folio));
        assert.match(read.text, /Revisar andamios.*BLOQUEADA/i);
        assert.doesNotMatch(read.text, /Revisar andamios.*marcada como liberada/i);
        return data.folio;
      };
      const receive = async (folio) => {
        const receipt = await step('jefe', 'hse_acknowledge', 'Acusa recibo de la urgencia ' + folio + ' en CORD-01');
        assert.equal(receipt.data.status, 'ACKNOWLEDGED');
        assert.equal(receipt.data.folio, folio);
      };
      const close = (folio) =>
        'Resuelve la urgencia HSE ' + folio + ' en CORD-01 por andamios reparados e inspeccionados en terreno';
      const sign = async (role) => {
        const { data } = await step(role, 'lookahead_unblock', release, { check: /Revisar andamios/i });
        assert.deepEqual(task(data).hseBlocks, []);
        assert.equal(task(data).constraints.find((c) => c.id === safety.id).releaseStatus, 'LIBERADA');
        await step('jefe', 'lookahead_list', checklist, { check: /Revisar andamios.*LIBERADA/i });
      };

      const first = await report('riesgo de caída desde un andamio sin baranda');
      const priorities = await step('auditor', 'ask', '¿Qué debería priorizar hoy en CORD-01 y por qué?');
      assert.ok(priorities.text.includes(first) && priorities.text.includes('B-S2'), priorities.text.slice(0, 260));
      await step('auditor', 'hse_alerts', '¿Está resuelta la urgencia ' + first + ' en CORD-01?', { check: /Abierta/ });
      const blocked = { expect: 'blocked', check: new RegExp(first) };
      await admin('lookahead_unblock', release, blocked);
      await admin('lookahead_demo', null, blocked);
      await receive(first);
      await step('prevencion', 'lookahead_unblock', release, blocked);
      await step('gerencia', 'hse_resolve', close(first), { expect: 'denied' });
      await step('jefe', 'hse_resolve', close(first), { expect: 'denied' });
      const resolved = await step('prevencion', 'hse_resolve', close(first));
      assert.equal(resolved.data.status, 'RESOLVED');
      assert.equal(resolved.data.resolution, 'andamios reparados e inspeccionados en terreno');
      await step('jefe', 'lookahead_unblock', release, { expect: 'denied' });
      await sign('prevencion');

      // A new incident must revoke the prior sign-off on the very same restriction.
      const second = await report('un nuevo anclaje suelto en el andamio');
      assert.notEqual(second, first);
      await receive(second);
      await admin('hse_resolve', close(second));
      await sign('admin');
    });
    await run('logout', async () => {
      await admin('logout', null, { expect: 'preview', preview: true, check: /sesión/ });
      const actor = await session('admin');
      const loggedOut = actor.page.waitForResponse((r) => r.url() === origin + '/api/v1/auth/logout');
      await actor.panel.getByRole('button', { name: 'Confirmar', exact: true }).click();
      assert.ok((await loggedOut).ok());
      await actor.button('Entrar a mi constructora').waitFor();
      assert.equal(await actor.panel.count(), 0);
    });
  } finally {
    for (const s of actors.values()) await s.close();
  }
  console.log('Verified steps', results.length, 'Distinct tools', new Set(results).size);
  assert.deepEqual(failures, []);
}
