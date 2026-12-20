import { PROJECT_ROLE_LABELS, TENANT_ROLE_LABELS } from '@destraba/shared';
import { normalized } from '../common/normalized';

export const proposalInstructions = [
  'Cargos de obra: ' +
    JSON.stringify(PROJECT_ROLE_LABELS) +
    '. Niveles de constructora: ' +
    JSON.stringify(TENANT_ROLE_LABELS) +
    '.',
  'Jefe o jefa de terreno = FIELD_CHIEF. Jefe o jefa de obra = SITE_CHIEF. Administrador o administradora de obra = SITE_ADMIN, con alcance solo en esa obra. Agregar un cargo conserva los anteriores (operation add).',
  'Los campos con ? son opcionales. Omítelos si faltan, sin pedirlos ni rellenarlos con null. La aplicación valida permisos y resuelve nombres y cargos antes de mostrar la propuesta.',
  'Para una regla o contacto global usa project:null. No es el nombre de una obra. moveTo solo se usa si el usuario pide trasladar el registro a otra obra o cambiar su alcance.',
  'create_project requiere solo nombre y código. Para editar un contacto identificado por nombre usa update_contact con contact y solo los cambios pedidos, por ejemplo specialty.',
  'Al agregar un proveedor o contacto usa create_contact. Con un nombre y un solo medio (email o teléfono) ya está completo. No preguntes nunca por empresa, segundo medio, canal preferido ni SLA. En «añade el proveedor Taller Azul con email ventas@taller.example a MX-4», name es Taller Azul, project es MX-4 y se omite company.',
  'Para hse_report bastan obra, frente, responsable y descripción del riesgo. Sin vinculación solicitada omite constraint, task y restriction. Si piden vincular la urgencia, conserva el vínculo aunque figure después del riesgo.',
  'En hse_report vinculado a una traba de la Gantt usa solo constraint con el WBS o referencia de esa traba. Para el checklist del plan de tres semanas usa juntos task (WBS o nombre de la partida) y restriction (título exacto de la restricción de seguridad). Si falta un dato del vínculo solicitado pregunta por ese dato. Reportar nunca libera la restricción.',
  'Liberar una restricción de seguridad del checklist es lookahead_unblock con action MARK_RELEASED. Cerrar la urgencia HSE por folio es hse_resolve. Acusar recibo es hse_acknowledge.',
  'Para send_whatsapp y start_call usa en to el cargo sin artículo, nombre o teléfono. No preguntes el modo, omite mode salvo petición explícita. Una pregunta para el destinatario ya es un objetivo de llamada completo. Conserva la pregunta en objective sin pedir la respuesta.',
];

// The directory accepts a display title, while assignment tools expect the enum code.
const roles = Object.entries(PROJECT_ROLE_LABELS).map(([code, label]) => {
  const title = label.split(' (')[0];
  const aliases = [code, title, ...title.split(' / ')].map(normalized);
  return { code, title: title.split(' / ')[0], aliases };
});

function normalizeTitle(text: string) {
  return normalized(text)
    .replace(/\bjefa\b/g, 'jefe')
    .replace(/\b(administrador|coordinador|operador|auditor)a\b/g, '$1')
    .replace(/\bbodeguera\b/g, 'bodeguero');
}

function projectRoles(text: string) {
  const words = ' ' + normalizeTitle(text).replace(/[^a-z0-9_]+/g, ' ') + ' ';
  return roles.filter((role) => role.aliases.some((alias) => words.includes(' ' + alias + ' ')));
}

const clearableFields: Record<string, RegExp> = {
  email: /\b(?:correo|email|e-mail)\b/,
  phone: /\b(?:telefono|celular|movil|fono)\b/,
  company: /\b(?:empresa|compania)\b/,
  roleLabel: /\b(?:cargo|rol)\b/,
  specialty: /\bespecialidad\b/,
  erpSupplierMatch: /\berp\b/,
  agentNotes: /\bnotas?\b/,
  description: /\bdescripcion\b/,
};

function omitUnrequestedDefaults(tool: string, args: Record<string, unknown>, text: string) {
  let instruction = text.replace(/[«“"][^»”"]*[»”"]/g, ' ');
  for (const key of ['name', 'company', 'rule', 'contact']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) instruction = instruction.replace(normalized(value), ' ');
  }
  const global =
    /\b(?:global(?:es)?|toda la (?:constructora|empresa|organizacion)|todas (?:las |mis )?obras|sin obra)\b/.test(
      instruction,
    );
  const transfer =
    (tool === 'update_automation' || tool === 'update_contact') &&
    /\b(?:muev\w*|mover|traslad\w*|transfiere\w*|pas[ae]\w*|convierte\w*|haz(?:la|lo)?|cambi\w* (?:su |el )?alcance)\b/.test(
      instruction,
    );
  const namedRecord = [
    'list_contacts',
    'update_contact',
    'delete_contact',
    'list_automations',
    'update_automation',
    'delete_automation',
    'run_automation',
  ].includes(tool);
  const globalLabel = (value: unknown) =>
    typeof value === 'string' &&
    /^(?:global(?:es)?|toda la (?:constructora|empresa|organizacion)|sin obra)$/.test(normalized(value));
  // A global source is a lookup filter. It must not transfer project records
  // to the company or silently fall back to the currently selected site.
  const globalSource = namedRecord && global && !transfer && !/\btodas (?:las |mis )?obras\b/.test(instruction);
  const globalDestination = global && ['create_contact', 'create_automation', 'start_call'].includes(tool);
  if ((globalSource || globalDestination) && globalLabel(args.project)) args.project = null;
  if (globalSource && !args.project) args.project = null;
  if (globalSource) delete args.moveTo;
  if (globalLabel(args.moveTo) && global) {
    if (transfer) args.moveTo = null;
    else delete args.moveTo;
  }
  const clearing =
    text
      .split(/\b(?:sin (?:cambiar|tocar|modificar)|conserva|manten|pero|excepto|no borres)\b/)[0]
      .match(/\b(?:quita|elimina|borra|limpia|vacia|retira|borrar|eliminar|quitar|sin)\b[^,.]*/g) ?? [];
  for (const [key, value] of Object.entries(args)) {
    if (value !== null && !(typeof value === 'string' && !value.trim())) continue;
    // null is meaningful for a global destination or an explicitly cleared field.
    // A model filling in optional fields must never turn omission into either.
    if (value === null && key === 'moveTo' && global && transfer) continue;
    if (value === null && key === 'project' && (tool === 'select_project' || globalSource || globalDestination))
      continue;
    if (
      tool.startsWith('update_') &&
      Object.hasOwn(clearableFields, key) &&
      clearing.some((part) => clearableFields[key].test(part))
    ) {
      args[key] = null;
      continue;
    }
    delete args[key];
  }
}

// The provider sometimes asks for a closure reason already present after
// the folio. Accept only an explicit imperative with one folio and reason.
export function explicitHseClosure(message: string) {
  const head = /^(?:por favor[,\s]+)?(?:resuelve|cierra)\s+(?:(?:la )?(?:urgencia|alerta)(?: de seguridad)? )?(?:HSE )?(HSE-\d+)\b/iu.exec(message);
  if (!head || (message.match(/\bHSE-\d+\b/gi) ?? []).length !== 1 || message.includes('?')) return;
  const rest = message.slice(head[0].length).trim();
  const details = /^(?:(?:en|de) (?:la obra )?(.+?),? )?(?:por|con (?:el )?motivo(?: de cierre)?)\s*:?\s+(.+)$/iu.exec(rest);
  if (!details) return;
  const [, project, reason] = details;
  if (/^favor\b/i.test(reason)) return;
  return { folio: head[1].toUpperCase(), ...(project && { project }), reason: reason.trim() };
}

const userEmail = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi;
// A login such as ito@… is a user identifier, not a request for a role.
export function refineProposal(tool: string, args: Record<string, unknown>, message: string, revision = false) {
  const text = normalized(message).replace(userEmail, '');
  omitUnrequestedDefaults(tool, args, text);
  if (tool === 'planning_estimate' || tool === 'planning_follow_up') {
    if ((!revision || args.evidence !== undefined) &&
        (typeof args.evidence !== 'string' || !normalized(message).includes(normalized(args.evidence)))) {
      return '¿Qué evidencia o fundamento debo registrar? Indica el texto que respalda esta acción.';
    }
  }
  if (tool === 'weekly_upload' && (args.previewOnly === true ||
      /^(?:por favor[,\s]+)?revisa\b/.test(text) ||
      /\b(?:sin publicar|sin subir|sin importar|sin guardar|solo revisa\w*|previsualiza\w*)\b/.test(text))) {
    args.previewOnly = true;
    args.autoDispatch = false;
  }
  if (['hse_alerts', 'hse_acknowledge', 'hse_resolve'].includes(tool)) {
    // Preserve the exact local folio, including leading zeros, even if the
    // generated arguments cite another incident from the conversation.
    const folios = new Set(text.match(/\bhse-\d+\b/g));
    if (folios.size > 1) return '¿Qué urgencia quieres consultar o gestionar primero? Indica un solo folio HSE.';
    if (folios.size === 1) args.folio = [...folios][0].toUpperCase();
    if (tool === 'hse_resolve' && typeof args.reason === 'string' && /^(?:por )?favor\b/i.test(args.reason.trim())) {
      return '¿Qué corrección se verificó para cerrar la urgencia?';
    }
  }
  if (
    tool === 'set_channel_mode' &&
    !/\b(?:cambiar?|cambia(?:me|lo)|configurar?|pasar?|ajustar?|pon(?:er)?|activar?|establecer?|dejar?|usar?)\b/.test(
      text,
    )
  ) {
    return '¿Quieres consultar el modo del canal o cambiar la configuración de toda la constructora?';
  }
  if (['create_user', 'update_user', 'assign_role', 'set_notifications', 'hse_report'].includes(tool)) {
    const emails = new Set(message.match(userEmail)?.map((x) => x.toLowerCase()));
    if (emails.size > 1) return '¿A qué usuario te refieres? Indica un solo correo.';
    if (emails.size === 1)
      args[tool === 'create_user' ? 'email' : tool === 'hse_report' ? 'assignee' : 'user'] = [...emails][0];
  }
  if (tool === 'assign_role' || tool === 'create_user') {
    const mentioned = projectRoles(text);
    if (mentioned.length > 1) return '¿Qué cargo de la obra quieres gestionar primero?';
    if (mentioned.length === 1) args.role = mentioned[0].code;
    if (
      tool === 'assign_role' &&
      args.operation === 'replace' &&
      /\b(?:agrega|agregar|anade|anadir|tambien|adicional|sin (?:sacar|borrar|quitar|reemplazar|eliminar))\b/.test(
        text,
      )
    ) {
      args.operation = 'add';
    }
  }
  if (tool === 'create_user' || tool === 'update_user') {
    if (
      args.tenantRole === 'TENANT_ADMIN' &&
      !/\b(?:tenant_admin|(?:administradora?|admin) (?:de (?:la )?)?(?:empresa|constructora|organizacion|tenant))\b/.test(
        text,
      )
    )
      delete args.tenantRole;
    if (
      args.tenantRole === 'OPERATIONS_MANAGER' &&
      !/\b(?:operations_manager|(?:gerente|gerencia) de operaciones)\b/.test(text)
    )
      delete args.tenantRole;
  }

  const testOnly =
    /\bsimul\w*|\b(?:sin envi\w*|sin llamar|de prueba|de ensayo|no envi\w*|sin contactar|sin comunicar\w*)\b/.test(
      text,
    );
  if (tool === 'send_whatsapp' || tool === 'start_call') {
    if (typeof args.to === 'string') {
      const recipient = normalizeTitle(args.to).replace(/^(?:el|la|al) /, '');
      const role = roles.find((r) => r.aliases.includes(recipient));
      if (role && normalized(args.to) !== normalized(role.title)) args.to = role.title;
    }
    if (testOnly) args.mode = 'sim';
    else if (args.mode === 'real' && !/\b(?:real|realmente|de verdad)\b/.test(text)) delete args.mode;
  }
  if (tool === 'request_dispatch') {
    // Recording an internal dispatch changes the order too.
    if (/\b(?:simula\w*|prueba|sin (?:guardar|registrar))\b/.test(text)) args.channel = 'simulate';
    else if (
      args.channel === 'whatsapp' &&
      (testOnly || /\bintern[oa]\b/.test(text) || !/\b(?:whats\s?app|wa)\b/.test(text))
    )
      args.channel = 'internal';
  }
  if (
    tool === 'weekly_upload' &&
    args.autoDispatch === true &&
    (testOnly ||
      /\b(?:sin|no) (?:activar?|actives|ejecutar?|ejecutes|habilitar?|avisos|notificaciones|automatizaciones)\b/.test(
        text,
      ) ||
      !/\b(?:con|activar?|activando|ejecutar?|ejecutando|enviar?) (?:los |las )?(?:avisos|notificaciones|automatizaciones|envios|mensajes)\b/.test(
        text,
      ))
  ) {
    args.autoDispatch = false;
  }
  if (
    tool === 'run_automation' &&
    args.mode === 'live' &&
    (testOnly || /\b(?:prueba|probar|ensayo|vista previa)\b/.test(text))
  )
    args.mode = 'dryRun';
  if (tool === 'lookahead_add' && args.category && args.category !== 'MATERIALES' && args.requiredQty === 0) {
    delete args.requiredQty;
  }
  if (tool === 'list_calls' && !/\bsin transcrip/.test(text) && /\btranscripcion(?:es)?\b/.test(text)) {
    args.transcript = true;
  }
  if (tool === 'whatsapp_messages' && /\bcon (?:archivos? )?adjuntos?\b/.test(text)) args.attachmentsOnly = true;
  if (tool === 'create_automation' && args.template && !args.name) {
    const name = /\b(?:llamada|denominada|con (?:el )?nombre)\s+(.+?)[.!]?$/iu.exec(message)?.[1];
    if (name && !/\b(?:en|para|con|que|si|cuando|y)\b/i.test(name)) args.name = name.replace(/^[«"“]|[»"”]$/g, '');
  }
}
