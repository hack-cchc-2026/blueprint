const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseCommand, planCommand } = require('../api/dist/ai/assistant-plan');
const request = { message: 'Revisa el stock', section: 'projects', attached: false, scoped: true };

test('planning accepts only bounded instructions, never authority or embedded service requests', async () => {
  assert.deepEqual(parseCommand(request), { ...request, previous: [] });
  for (const extra of [
    { tenantId: 'another' },
    { role: 'TENANT_ADMIN' },
    { tool: 'create_project' },
    { url: '/users' },
    { previous: ['llave de ensayo abc'] },
    { previous: Array(5).fill('x') },
    { message: ' ' },
    { message: 'x'.repeat(2001) },
    { message: 'Crea usuario Ana con clave demo' },
  ]) {
    await assert.rejects(
      planCommand({ ...request, ...extra }, () => assert.fail('model should not run')),
      (error) => error.getStatus() === 400,
    );
  }
});

// Only replace the provider boundary. The real SDK parses tool output and the
// planner still has to resolve the same catalog operation as the browser.
function provider(...responses) {
  return () => ({
    specificationVersion: 'v1',
    provider: 'fixture',
    modelId: 'planner',
    async doGenerate() {
      const result = responses.shift();
      return {
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 10 },
        rawCall: { rawPrompt: null, rawSettings: {} },
        toolCalls: [
          { toolCallType: 'function', toolCallId: 'one', toolName: 'json', args: JSON.stringify(result) },
        ],
      };
    },
  });
}
const proposal = (tool, args) => ({ tool, argumentsJson: JSON.stringify(args), clarification: '' });

test('el asistente no inventa evidencias ni convierte una revisión semanal en publicación', async () => {
  const args = { task: 'SEM-04', action: 'complete', evidence: 'Entrega firmada en bodega' };
  const plan = (message, tool, args) => planCommand({ ...request, message, attached: true }, provider(proposal(tool, args)));
  assert.equal((await plan('Completa la tarea SEM-04', 'planning_follow_up', args)).tool, 'clarify');
  assert.equal((await plan('Vincula SEM-04 a B con 2 días de atraso', 'planning_estimate', {
    constraint: 'SEM-04', wbsCode: 'B', slipDays: 2, evidence: 'Confirmado por proveedor',
  })).tool, 'clarify');
  assert.deepEqual(await plan('Completa la tarea SEM-04: Entrega firmada en bodega', 'planning_follow_up', args),
    { tool: 'planning_follow_up', args });
  for (const message of ['Revisa el plan semanal sin publicar', 'Revisa el plan semanal adjunto']) {
    const review = await plan(message, 'weekly_upload', { autoDispatch: true });
    assert.equal(review.args.previewOnly, true);
    assert.equal(review.args.autoDispatch, false);
  }
});

test('a structured WhatsApp filter is accepted even if the provider did not double-encode it', async () => {
  const args = { project: 'CORD-01', attachmentsOnly: true };
  const result = await planCommand(
    { ...request, message: '¿Hay archivos adjuntos en el WhatsApp de CORD-01?' },
    provider({ tool: 'whatsapp_messages', argumentsJson: args, clarification: '' }),
  );
  assert.deepEqual(result, { tool: 'whatsapp_messages', args });
  for (const bad of [null, [], '[]', 'null', '[malformed]']) {
    await assert.rejects(
      planCommand(request, provider({ tool: 'whatsapp_messages', argumentsJson: bad, clarification: '' })),
      (error) => error.getStatus() === 503,
    );
  }
});

test('an empty optional search cannot prevent reading the latest call transcripts', async () => {
  const result = await planCommand(
    { ...request, message: 'Dame las transcripciones más recientes' },
    provider(proposal('list_calls', { search: '', activeOnly: false, transcript: true })),
  );
  assert.deepEqual(result, { tool: 'list_calls', args: { activeOnly: false, transcript: true } });
});

test('a custom automation uses the rule editor’s typed parameters and stays paused', async () => {
  const message =
    'Crea una regla pausada en CORD-01 llamada Presupuesto. Al superar el 92% del presupuesto avisa al jefe de obra por WhatsApp.';
  const result = await planCommand(
    { ...request, message },
    provider(
      proposal('create_automation', {
        project: 'CORD-01',
        name: 'Presupuesto',
        enabled: false,
        trigger: { type: 'BUDGET_THRESHOLD_EXCEEDED', params: { key: 92 } },
        actions: [{ type: 'NOTIFY_INTERNAL_ROLE', params: { key: 'WHATSAPP' } }],
      }),
      {
        clarification: '',
        rule: {
          name: 'Presupuesto',
          project: 'CORD-01',
          horario: 'LABORAL',
          conditions: [],
          trigger: { type: 'BUDGET_THRESHOLD_EXCEEDED', params: { minUsagePct: 92 } },
          actions: [
            {
              type: 'NOTIFY_INTERNAL_ROLE',
              params: { projectRole: 'SITE_CHIEF', channel: 'WHATSAPP', messageTemplate: 'Revisar presupuesto' },
            },
          ],
        },
      },
    ),
  );
  assert.equal(result.tool, 'create_automation');
  assert.equal(result.args.enabled, false);
  assert.deepEqual(result.args.trigger.params, { minUsagePct: 92 });
  assert.equal(result.args.actions[0].params.projectRole, 'SITE_CHIEF');
});

test('an explicit request to simulate a call cannot be changed by a provider default', async () => {
  const args = { to: 'jefe de obra', objective: 'Consultar el despacho' };
  const propose = () => provider(proposal('start_call', { ...args, mode: 'real' }));
  const normal = await planCommand(
    { ...request, message: 'Llama al jefe de obra para consultar el despacho' },
    propose(),
  );
  assert.deepEqual(normal.args, args);
  const trial = await planCommand(
    { ...request, message: 'Simula una llamada al jefe de obra para consultar el despacho' },
    propose(),
  );
  assert.equal(trial.args.mode, 'sim');
  const real = await planCommand(
    { ...request, message: 'Haz una llamada real al jefe de obra para consultar el despacho' },
    propose(),
  );
  assert.equal(real.args.mode, 'real');
});

test('unspecified null contact fields never clear data or widen access to the whole company', async () => {
  const contact = { name: 'Taller Niebla', contactType: 'SUPPLIER', email: 'taller@example.invalid' };
  const result = await planCommand(
    { ...request, message: 'Agrega al proveedor Taller Niebla con correo taller@example.invalid en esta obra' },
    provider(
      proposal('create_contact', {
        ...contact,
        project: null,
        preferredChannel: null,
        slaMinutes: null,
        phone: null,
      }),
    ),
  );
  assert.deepEqual(result.args, contact);
  const changes = { contact: 'Taller Niebla', specialty: 'Instalaciones' };
  const edit = await planCommand(
    { ...request, message: 'Cambia la especialidad de Taller Niebla a Instalaciones' },
    provider(proposal('update_contact', { ...changes, email: null, phone: null, moveTo: null })),
  );
  assert.deepEqual(edit.args, changes);
  const clear = await planCommand(
    { ...request, message: 'Quita el teléfono de Taller Niebla' },
    provider(proposal('update_contact', { contact: changes.contact, email: null, phone: null, moveTo: null })),
  );
  assert.deepEqual(clear.args, { contact: changes.contact, phone: null });
  const global = await planCommand(
    { ...request, message: 'Agrega al proveedor Taller Niebla para toda la constructora' },
    provider(proposal('create_contact', { ...contact, project: null })),
  );
  assert.equal(global.args.project, null);
});

test('an empty arguments string is valid for logout but cannot turn into an unscoped write', async () => {
  const empty = (tool) => provider({ tool, argumentsJson: '', clarification: '' });
  const selection = await planCommand(
    { ...request, message: 'Quisiera salir de mi cuenta y cerrar la sesión actual' },
    empty('logout'),
  );
  assert.deepEqual(selection, { tool: 'logout', args: {} });
  await assert.rejects(planCommand(request, empty('delete_building')), (e) => e.getStatus() === 503);
});

test('a request to show a resolved safety alert can only read it', async () => {
  const result = await planCommand(
    { ...request, message: 'Muéstrame la urgencia HSE resuelta con folio HSE-001 en CORD-01' },
    provider(proposal('hse_resolve', { project: 'CORD-01', folio: 'HSE-001' })),
  );
  assert.deepEqual(result, {
    tool: 'hse_alerts',
    args: { project: 'CORD-01', folio: 'HSE-001', status: 'RESOLVED' },
  });
});

test('the requested HSE folio survives a mistaken model selection and a lookup stays read-only', async () => {
  for (const tool of ['hse_acknowledge', 'hse_resolve', 'hse_report', 'hse_alerts']) {
    for (const message of [
      'Muestra la urgencia HSE-001',
      'Por favor, muéstrame el estado de hse-001',
      '¿Está resuelta la urgencia HSE-001?',
    ]) {
      const result = await planCommand(
        { ...request, message },
        provider(proposal(tool, { folio: 'HSE-002', reason: 'Otra urgencia' })),
      );
      assert.equal(result.tool, 'hse_alerts');
      assert.equal(result.args.folio, 'HSE-001');
      assert.equal(result.args.reason, undefined);
      assert.equal(result.args.status, undefined);
    }
  }
  for (const tool of ['hse_acknowledge', 'hse_resolve']) {
    const message = tool === 'hse_acknowledge' ? 'Acusa recibo de HSE-007' : 'Resuelve hse-007 por barandas reparadas';
    const result = await planCommand({ ...request, message }, provider(proposal(tool, { folio: 'HSE-001' })));
    assert.equal(result.tool, tool);
    assert.equal(result.args.folio, 'HSE-007');
    const ambiguous = await planCommand(
      { ...request, message: message + ' y HSE-013' },
      provider(proposal(tool, { folio: 'HSE-007' })),
    );
    assert.equal(ambiguous.tool, 'clarify');
  }
});

test('a complete HSE closure keeps the literal reason when the planner asks for it again', async () => {
  const reason = 'andamios reparados e inspeccionados en terreno';
  for (const message of [
    'Resuelve la urgencia HSE HSE-001 en CORD-01 por ' + reason,
    'Cierra la alerta de seguridad hse-001 en la obra CORD-01 con motivo de cierre: ' + reason,
    'Cierra HSE-001 en CORD-01 con motivo ' + reason,
  ]) {
    for (const result of [proposal('clarify', {}), proposal('hse_resolve', { folio: 'HSE-002', reason: 'Otro' })]) {
      const answer = await planCommand({ ...request, message }, provider(result));
      assert.deepEqual(answer, { tool: 'hse_resolve', args: { project: 'CORD-01', folio: 'HSE-001', reason } });
    }
  }
  for (const message of ['Cierra HSE-001', 'Cierra HSE-001 por', 'Cierra HSE-001 por favor', '¿Puedo cerrar HSE-001 por reparación?']) {
    const answer = await planCommand({ ...request, message }, provider(proposal('clarify', {})));
    assert.equal(answer.tool, 'clarify');
  }
  const polite = await planCommand(
    { ...request, message: 'Cierra HSE-001 por favor' },
    provider(proposal('hse_resolve', { folio: 'HSE-001', reason: 'favor' })),
  );
  assert.equal(polite.tool, 'clarify');
});

test('an unambiguous user email in an instruction cannot be truncated by the model', async () => {
  const result = await planCommand(
    { ...request, message: 'Activa los avisos de stock para operadoraabc123@example.invalid por WhatsApp' },
    provider(
      proposal('set_notifications', {
        user: 'abc123@example.invalid',
        eventType: 'STOCK_SHORTAGE',
        channel: 'WHATSAPP',
        enabled: true,
      }),
    ),
  );
  assert.equal(result.args.user, 'operadoraabc123@example.invalid');
});

test('a template keeps the name explicitly given after the template description', async () => {
  const result = await planCommand(
    {
      ...request,
      message:
        'Crea en CORD-01 una automatización pausada con la plantilla de seguimiento al proveedor de la OC llamada Control de despacho',
    },
    provider(proposal('create_automation', { project: 'CORD-01', template: 'po-supplier-chase', enabled: false })),
  );
  assert.equal(result.args.name, 'Control de despacho');
});

test('a correction refers to an unsaved draft, not an existing record', async () => {
  const req = {
    ...request,
    previous: ['Crea en CORD-01 la torre Arce código BR-81 de 7 pisos'],
    pendingTool: 'add_building',
    message: 'Corrige solo el número de pisos a 11',
  };
  const result = await planCommand(req, provider(proposal('revise_draft', { floors: 11 })));
  assert.deepEqual(result, { tool: 'add_building', args: { floors: 11 }, revision: true });
  const mismatch = await planCommand(
    req,
    provider(proposal('edit_building', { project: 'CORD-01', building: 'Arce', floors: 11 })),
  );
  assert.equal(mismatch.tool, 'clarify');
  await assert.rejects(
    planCommand(request, provider(proposal('revise_draft', { floors: 11 }))),
    (e) => e.getStatus() === 503,
  );
});

test('non-material restrictions do not need a placeholder quantity', async () => {
  const args = { task: 'B-S2', title: 'Revisar andamios', category: 'SEGURIDAD' };
  const result = await planCommand(
    { ...request, message: 'Agrega una restricción de seguridad a B-S2, Revisar andamios' },
    provider(proposal('lookahead_add', { ...args, requiredQty: 0 })),
  );
  assert.deepEqual(result.args, args);
  const material = await planCommand(
    { ...request, message: 'Agrega materiales a B-S2' },
    provider(proposal('lookahead_add', { ...args, category: 'MATERIALES', requiredQty: 0 })),
  );
  assert.equal(material.args.requiredQty, 0);
});
test('explicit transcript and attachment filters survive an omitted optional parameter', async () => {
  const result = await planCommand(
    { ...request, message: 'Muestra el historial de llamadas con sus transcripciones' },
    provider(proposal('list_calls', {})),
  );
  assert.equal(result.args.transcript, true);
  const wa = await planCommand(
    { ...request, message: 'Muéstrame solo los mensajes con archivos adjuntos' },
    provider(proposal('whatsapp_messages', {})),
  );
  assert.equal(wa.args.attachmentsOnly, true);
});
test('ambiguous corrections or multiple user targets need clarification', async () => {
  await assert.rejects(
    planCommand({ ...request, pendingTool: 'auth' }, provider(proposal('revise_draft', { floors: 11 }))),
    (e) => e.getStatus() === 400,
  );
  const result = await planCommand(
    { ...request, message: 'Asigna a ana@example.invalid y a ben@example.invalid el cargo de jefe de obra' },
    provider(proposal('assign_role', { user: 'ana@example.invalid', role: 'SITE_CHIEF', operation: 'add' })),
  );
  assert.equal(result.tool, 'clarify');
});

test('roles given by the user match the Spanish labels in the permissions panel', async () => {
  for (const [label, role] of [
    ['jefa de terreno', 'FIELD_CHIEF'],
    ['jefe de obra', 'SITE_CHIEF'],
    ['administrador de obra', 'SITE_ADMIN'],
    ['operadora de máquina', 'OPERATOR'],
  ]) {
    const message = 'Dale a ana@example.invalid el cargo de ' + label + ' en CORD-01';
    const result = await planCommand(
      { ...request, message },
      provider(
        proposal('assign_role', {
          user: 'ana@example.invalid',
          project: 'CORD-01',
          role: 'MACHINERY_CHIEF',
          operation: 'add',
        }),
      ),
    );
    assert.equal(result.args.role, role);
  }
  const result = await planCommand(
    {
      ...request,
      message: 'Asigna a ana@example.invalid los cargos de jefe de obra y jefe de terreno en CORD-01',
    },
    provider(proposal('assign_role', { user: 'ana@example.invalid', role: 'SITE_CHIEF', operation: 'add' })),
  );
  assert.equal(result.tool, 'clarify');
});

test('a site role never implicitly grants organization-wide privileges', async () => {
  const message = 'Crea una cuenta para Julia Prado julia@example.invalid como administradora de obra en CORD-01';
  const result = await planCommand(
    { ...request, message },
    provider(
      proposal('create_user', {
        fullName: 'Julia Prado',
        email: 'julia@example.invalid',
        project: 'CORD-01',
        tenantRole: 'TENANT_ADMIN',
      }),
    ),
  );
  assert.equal(result.args.role, 'SITE_ADMIN');
  assert.equal(result.args.tenantRole, undefined);
  const member = await planCommand(
    { ...request, message: 'Crea el usuario Julia Prado con email julia@example.invalid' },
    provider(
      proposal('create_user', {
        fullName: 'Julia Prado',
        email: 'julia@example.invalid',
        tenantRole: 'OPERATIONS_MANAGER',
      }),
    ),
  );
  assert.equal(member.args.tenantRole, undefined);
});

test('a provider cannot activate outgoing messages or live actions during a dry run', async () => {
  const cases = [
    [
      'weekly_upload',
      'Carga el plan semanal adjunto, sin enviar nada',
      { autoDispatch: true },
      { autoDispatch: false },
    ],
    [
      'weekly_upload',
      'Carga el archivo adjunto como plan semanal',
      { autoDispatch: true },
      { autoDispatch: false },
    ],
    [
      'weekly_upload',
      'Carga el plan semanal con avisos automáticos',
      { autoDispatch: true },
      { autoDispatch: true },
    ],
    [
      'request_dispatch',
      'Pide el despacho interno de la OC-42 sin enviar WhatsApp',
      { order: 'OC-42', channel: 'whatsapp' },
      { order: 'OC-42', channel: 'internal' },
    ],
    [
      'request_dispatch',
      'Simula por WhatsApp el despacho de la OC-42',
      { order: 'OC-42', channel: 'whatsapp' },
      { order: 'OC-42', channel: 'simulate' },
    ],
    [
      'run_automation',
      'Simula la automatización Seguimiento sin enviar nada',
      { rule: 'Seguimiento', mode: 'live' },
      { rule: 'Seguimiento', mode: 'dryRun' },
    ],
    [
      'run_automation',
      'Ejecuta la automatización Seguimiento con efectos reales',
      { rule: 'Seguimiento', mode: 'live' },
      { rule: 'Seguimiento', mode: 'live' },
    ],
  ];
  for (const [tool, message, proposalArgs, args] of cases) {
    const result = await planCommand({ ...request, message }, provider(proposal(tool, proposalArgs)));
    assert.deepEqual(result.args, args, message);
  }
});
test('only the requested nullable field is cleared when a second field should be kept', async () => {
  const result = await planCommand(
    { ...request, message: 'Elimina el teléfono del contacto Fran, sin cambiar el correo ni la empresa' },
    provider(proposal('update_contact', { contact: 'Fran', phone: null, email: null, company: null })),
  );
  assert.deepEqual(result.args, { contact: 'Fran', phone: null });
});
test('read-only safety queries never generate a new emergency or a status transition', async () => {
  const result = await planCommand(
    { ...request, message: 'Muéstrame las urgencias de seguridad HSE abiertas en CORD-01' },
    provider(proposal('hse_report', { project: 'CORD-01', description: 'riesgo' })),
  );
  assert.deepEqual(result, { tool: 'hse_alerts', args: { project: 'CORD-01', status: 'OPEN' } });
});

test('a contact or rule name is not a material filter in a shortage mission', async () => {
  const name = 'Cotización Norte';
  const contactId = 'Proveedor Norte';
  const conditions = [{ type: 'MATERIAL_CONTAINS', params: { keyword: 'Norte' } }];
  const draft = {
    name,
    project: 'CORD-01',
    horario: 'TODO_EL_DIA_24_7',
    trigger: { type: 'WEEKLY_PLAN_SHORTAGE', params: { minShortageQty: 1 } },
    conditions,
    actions: [
      {
        type: 'AGENTIC_CONTACT_MISSION',
        params: {
          targetMode: 'SPECIFIC_CONTACT',
          contactId,
          contactType: null,
          projectRole: null,
          slaMinutes: null,
          channelLadder: ['EMAIL'],
          objectiveTemplate: 'Obtener fecha de entrega',
        },
      },
    ],
  };
  for (const material of ['', ' del material Norte']) {
    const message =
      'Crea la regla Cotización Norte en CORD-01. Si hay un faltante' +
      material +
      ' en el plan semanal inicia una gestión por correo al contacto específico «Proveedor Norte» para obtener la fecha de entrega.';
    const result = await planCommand(
      { ...request, message },
      provider(proposal('create_automation', { name, project: 'CORD-01' }), { clarification: '', rule: draft }),
    );
    assert.deepEqual(result.args.conditions, material ? conditions : []);
    assert.equal(result.args.actions[0].params.contactId, contactId);
  }
  const message =
    'Si hay un faltante del material Norte envía un correo al contacto Proveedor Norte para obtener fecha de entrega en CORD-01.';
  const planned = await planCommand(
    { ...request, message },
    provider(proposal('create_automation', { project: 'CORD-01' }), {
      clarification: '',
      rule: { ...draft, name: 'Norte' },
    }),
  );
  assert.deepEqual(planned.args.conditions, conditions);
});

test('the typed automation planner receives the original request when filling in a missing field', async () => {
  const previous = [
    'Crea una regla para CORD-01 llamada Alerta semanal. Ante faltantes del plan semanal avisa al jefe de obra por WhatsApp.',
  ];
  const message = 'El mínimo es de tres unidades.';
  const getModel = provider(proposal('create_automation', { project: 'CORD-01' }), {
    clarification: '',
    rule: {
      name: 'Alerta semanal',
      project: 'CORD-01',
      horario: 'LABORAL',
      conditions: [],
      trigger: { type: 'WEEKLY_PLAN_SHORTAGE', params: { minShortageQty: 3 } },
      actions: [
        {
          type: 'NOTIFY_INTERNAL_ROLE',
          params: { projectRole: 'SITE_CHIEF', channel: 'WHATSAPP', messageTemplate: 'Revisar faltante' },
        },
      ],
    },
  });
  const inputs = [];
  const result = await planCommand({ ...request, message, previous }, () => {
    const model = getModel();
    return {
      ...model,
      doGenerate(opts) {
        inputs.push(JSON.stringify(opts.prompt));
        return model.doGenerate(opts);
      },
    };
  });
  assert.equal(result.args.trigger.params.minShortageQty, 3);
  assert.match(inputs[1], /Ante faltantes del plan semanal avisa al jefe/);
  assert.match(inputs[1], /El mínimo es de tres unidades/);
});
test('user email handles never count as a requested job title', async () => {
  const message = 'Asigna a ito@example.invalid el cargo de jefe de terreno en CORD-01';
  const result = await planCommand(
    { ...request, message },
    provider(
      proposal('assign_role', {
        user: 'ito@example.invalid',
        project: 'CORD-01',
        role: 'FIELD_CHIEF',
        operation: 'add',
      }),
    ),
  );
  assert.equal(result.args.role, 'FIELD_CHIEF');
});

test('a simulation cannot become an internal dispatch and negated notifications do not become opt-ins', async () => {
  const cases = [
    [
      'request_dispatch',
      'Simula el despacho de la OC-42',
      { order: 'OC-42', channel: 'internal' },
      { order: 'OC-42', channel: 'simulate' },
    ],
    [
      'request_dispatch',
      'Prueba el despacho de OC-42 sin guardar nada',
      { order: 'OC-42' },
      { order: 'OC-42', channel: 'simulate' },
    ],
    [
      'weekly_upload',
      'Sube el plan semanal sin activar avisos ni automatizaciones',
      { autoDispatch: true },
      { autoDispatch: false },
    ],
    [
      'weekly_upload',
      'Importa este plan y no actives las notificaciones',
      { autoDispatch: true },
      { autoDispatch: false },
    ],
    [
      'weekly_upload',
      'Sube el CSV y activa los avisos automáticos',
      { autoDispatch: true },
      { autoDispatch: true },
    ],
  ];
  for (const [tool, message, input, args] of cases) {
    const result = await planCommand({ ...request, message }, provider(proposal(tool, input)));
    assert.deepEqual(result.args, args, message);
  }
});
test('a request to protect existing assignments cannot replace them', async () => {
  const command = {
    ...request,
    message: 'Agrega a ito@example.invalid el rol de jefe de terreno sin sacar los demás cargos',
  };
  const result = await planCommand(
    command,
    provider(proposal('assign_role', { user: 'ito@example.invalid', role: 'FIELD_CHIEF', operation: 'replace' })),
  );
  assert.equal(result.args.operation, 'add');
});
test('without a request to change the channel, a proposed configuration change requires clarification', async () => {
  const result = await planCommand(
    { ...request, message: '¿Qué pasaría si hiciera una llamada real en vez de una de prueba?' },
    provider(proposal('set_channel_mode', { channel: 'CALL', mode: 'real' })),
  );
  assert.equal(result.tool, 'clarify');
});

test('analysis and classification bound provider waits and return recoverable errors without service details', async () => {
  const { AiService } = require('../api/dist/ai/ai.service');
  const empty = { findMany: async () => [] };
  const service = new AiService(
    { project: empty, planVersion: empty, siteEvent: empty },
    { appendAuditEntry: () => assert.fail('failed calls should not be recorded as successful') },
  );
  const ctx = { tenantRole: 'TENANT_ADMIN', projectRoles: [] };
  const signals = [];
  service.getModel = () => ({
    modelName: 'fixture',
    model: {
      specificationVersion: 'v1',
      provider: 'fixture',
      modelId: 'fixture',
      defaultObjectGenerationMode: 'tool',
      async doGenerate({ abortSignal }) {
        signals.push(abortSignal);
        throw new Error('private provider detail');
      },
    },
  });
  for (const [method, input] of [
    ['ask', { question: 'Calcula el total por tres días de atraso' }],
    ['classify', { text: 'No queda acero en bodega' }],
  ]) {
    await assert.rejects(
      service[method](ctx, input),
      (error) => error.getStatus?.() === 503 && !error.message.includes('private'),
    );
  }
  assert.equal(signals.length, 2);
  assert.ok(signals.every((s) => s instanceof AbortSignal));
});

test('an explicit draft correction uses a focused schema and still merges if the model returns the original tool name', async () => {
  const input = { ...request, pendingTool: 'add_building', message: 'Corrige solo la cantidad de pisos a 11' };
  const prompts = [];
  const model = provider(proposal('add_building', { floors: 11 }))();
  const result = await planCommand(input, () => ({
    ...model,
    doGenerate(opts) {
      prompts.push(JSON.stringify(opts.prompt));
      return model.doGenerate(opts);
    },
  }));
  assert.deepEqual(result, { tool: 'add_building', args: { floors: 11 }, revision: true });
  assert.doesNotMatch(prompts[0], /delete_building|assign_role/);
});
test('updates cannot grant company-wide permissions from contact details, and nullable automation fields are intentional', async () => {
  const user = 'tenant_admin@example.invalid';
  const update = await planCommand(
    { ...request, message: 'Actualiza el teléfono de ' + user + ' a +56900000001' },
    provider(proposal('update_user', { user, tenantRole: 'TENANT_ADMIN', phone: '+56900000001' })),
  );
  assert.deepEqual(update.args, { user, phone: '+56900000001' });
  const settings = { rule: 'Pedidos', moveTo: null, description: null };
  const edit = await planCommand(
    { ...request, message: 'Borra la descripción de la regla Pedidos y muévela a toda la constructora' },
    provider(proposal('update_automation', settings)),
  );
  assert.deepEqual(edit.args, settings);
});

test('a global rule or contact lookup is distinct from a transfer and a project named in quotes', async () => {
  for (const project of ['global', 'Toda la constructora', null, undefined]) {
    const result = await planCommand(
      { ...request, message: 'Pausa la automatización global «Entregas»' },
      provider(proposal('update_automation', { rule: 'Entregas', project, moveTo: null, enabled: false })),
    );
    assert.deepEqual(result.args, { rule: 'Entregas', project: null, enabled: false });
  }
  const lookup = await planCommand(
    { ...request, message: 'Quita al proveedor global Ana' },
    provider(proposal('delete_contact', { contact: 'Ana', project: 'Global' })),
  );
  assert.deepEqual(lookup.args, { contact: 'Ana', project: null });
  const create = await planCommand(
    { ...request, message: 'Crea el contacto global Ana con correo ana@example.invalid' },
    provider(proposal('create_contact', { name: 'Ana', project: 'Global', email: 'ana@example.invalid' })),
  );
  assert.equal(create.args.project, null);
  const brand = await planCommand(
    { ...request, message: 'Agrega al proveedor Global Acero con correo ventas@example.invalid' },
    provider(proposal('create_contact', { name: 'Global Acero', email: 'ventas@example.invalid', project: null })),
  );
  assert.equal(brand.args.project, undefined);
  const named = await planCommand(
    { ...request, message: 'Desactiva la regla «Control global» en CORD-01' },
    provider(
      proposal('update_automation', { rule: 'Control global', project: 'CORD-01', moveTo: null, enabled: false }),
    ),
  );
  assert.deepEqual(named.args, { rule: 'Control global', project: 'CORD-01', enabled: false });
});
