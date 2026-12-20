require('node:http')
  .createServer(async (req, res) => {
    let s = '';
    for await (const c of req) s += c;
    const b = JSON.parse(s);
    // Keep the simulated model alive when the vector store indexes an event.
    if (req.url === '/v1/embeddings') {
      const inputs = Array.isArray(b.input) ? b.input : [b.input];
      const data = inputs.map((text, index) => {
        const embedding = Array(1536).fill(0);
        for (const char of String(text)) embedding[char.codePointAt(0) % embedding.length]++;
        return { index, embedding, object: 'embedding' };
      });
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ object: 'list', data, usage: { prompt_tokens: 1, total_tokens: 1 } }));
    }
    const q = b.messages.at(-1).content;
    const classification = {
      category4m: 'MATERIALES',
      isHseCritical: true,
      summary: 'QA material',
      suggestedAction: 'QA revisar',
    };
    // Deterministic natural-language planning fixtures for the isolated browser suite.
    // Unmatched instructions exercise the assistant's offline parser.
    let selected = classification;
    if (b.tools && b.messages[0].content.includes('Catálogo de herramientas')) {
      const { message, previous, intent } = JSON.parse(q);
      if (intent === 'create_automation') {
        selected = message === 'Si faltan 25 unidades de acero, asigna a Bodega la revisión del stock en 2 días.'
          ? { clarification: '', rule: { project: null, horario: 'LABORAL',
              name: 'Revisión de acero', trigger: { type: 'WEEKLY_PLAN_SHORTAGE', params: { minShortageQty: 25 } },
              conditions: [{ type: 'MATERIAL_CONTAINS', params: { keyword: 'acero' } }],
              actions: [{ type: 'CREATE_ACTION_ITEM', params: {
                ownerRole: 'Bodega', dueInDays: 2, titleTemplate: 'Revisar stock de {{material}}',
              } }],
            } }
          : { rule: null, clarification: '¿Qué debe ocurrir para iniciar la regla?' };
      } else if (message === 'Quiero registrar una nueva obra de ensayo') {
        selected = { tool: 'clarify', argumentsJson: '{}', clarification: '¿Qué nombre y código tendrá la obra?' };
      } else if (message.startsWith('Se llamará Mirador QA, código ') && previous.includes('Quiero registrar una nueva obra de ensayo')) {
        selected = { tool: 'create_project', argumentsJson: JSON.stringify({ name: 'Mirador QA', code: message.split(' ').at(-1) }), clarification: '' };
      } else if (message === 'Necesito saber quiénes integran el equipo') {
        selected = { tool: 'list_users', argumentsJson: '{}', clarification: '' };
      }
    }
    const content = q.includes('Reporte recibido')
      ? JSON.stringify(classification)
      : 'QA respuesta ' +
        JSON.stringify({
          cord: q.includes('CORD-01'),
          pon: q.includes('PON-02'),
          inbox: q.includes('qa-inbound'),
          po: q.includes('OC-412'),
          other: q.includes('Obra Puerto'),
        });
    const message = { role: 'assistant', content };
    if (b.tools) {
      message.tool_calls = [
        {
          type: 'function',
          id: 'fixture',
          function: { name: b.tools[0].function.name, arguments: JSON.stringify(selected) },
        },
      ];
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'stub',
        created: 1730000000,
        model: b.model,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: b.tools ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
      }),
    );
  })
  .listen(3900);
