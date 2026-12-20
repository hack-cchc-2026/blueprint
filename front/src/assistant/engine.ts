import { api, ApiError, request, type AuthUser, type ProjectItem } from '../lib/api';
import { assistantCredential as confidential } from '@shared/assistant';
import { byName, tools, type Section } from './catalog';
import { identity } from './identity';
import { findOne, normalize, type Args, type Context, type Outcome } from './tools';

async function verifySession(user: AuthUser, signal: AbortSignal) {
  const fresh = await api.me();
  signal.throwIfAborted();
  if (identity(fresh) !== identity(user)) {
    throw new Error('Tu sesión o tus permisos cambiaron. Actualiza la página antes de continuar.');
  }
  return fresh;
}

function namedProjects(projects: ProjectItem[], message: string) {
  const words = (s: string) =>
    ' ' +
    normalize(s)
      .replace(/[^a-z0-9]+/g, ' ')
      .trim() +
    ' ';
  const sentence = words(message);
  return projects.filter((p) => [p.code, p.name].some((label) => sentence.includes(words(label))));
}

function checkProjectCode(projects: ProjectItem[], message: string) {
  const explicit =
    /\b(?:(?:obra|proyecto|project)\s+(?:con c[oó]digo\s+)?|(?:gantt|planificaci[oó]n|edificios|lookahead)\s+(?:de|en|para)\s+)(\w+[-_]\w+)\b/iu.exec(
      message,
    )?.[1];
  if (explicit && !projects.some((p) => normalize(p.code) === normalize(explicit))) {
    throw new Error('No encontré esa obra entre las que tienes disponibles.');
  }
}

export function resolveProject(
  projects: ProjectItem[],
  current: ProjectItem | undefined,
  message: string,
  ref?: string,
) {
  const named = namedProjects(projects, message);
  const key = ref?.trim();
  const labels = (p: ProjectItem) => [p.code, p.name, p.id];
  checkProjectCode(projects, message);
  if (key && !/^(?:esta obra|obra actual|la obra actual|this project)$/i.test(key)) {
    return findOne(projects, key, labels, 'la obra');
  }
  if (named.length) return findOne(named, undefined, labels, 'la obra');
  if (current) return current;
  return findOne(projects, undefined, labels, 'la obra');
}

type Selection =
  | { tool: string; args: Args; revision?: boolean; question?: undefined }
  | { tool: 'clarify'; question: string; args?: undefined };
export type Command = {
  message: string;
  pending?: Outcome['draft'];
  previous: string[];
  section: Section;
  projectId?: string;
  file?: File;
  user: AuthUser;
  signal: AbortSignal;
  logout: () => Promise<void>;
  onAction: (name: string) => void;
};
export { confidential };

export function localCommand(raw: string): Selection | undefined {
  const text = normalize(raw)
    .replace(/^[¿¡]|[.!?]+$/g, '')
    .replace(/^por favor,?\s+/, '');
  for (const entry of tools) {
    const args = entry.match?.(raw, text);
    if (args) return { tool: entry.name, args };
  }
}

async function choose(c: Command): Promise<Selection> {
  const local = localCommand(c.message);
  // Navigation is local even with an AI provider, as are simple explicit commands.
  if (local && ['navigate', 'logout', 'list_projects', 'list_users', 'select_project'].includes(local.tool))
    return local;
  try {
    return await request<Selection>('/ai/plan', {
      method: 'POST',
      signal: c.signal,
      body: JSON.stringify({
        message: c.message,
        section: c.section,
        attached: !!c.file,
        scoped: !!c.projectId,
        pendingTool: c.pending?.tool,
        previous: c.previous.slice(-4),
      }),
    });
  } catch (error) {
    c.signal.throwIfAborted();
    if (!(error instanceof ApiError) || ![404, 502, 503, 504].includes(error.status)) throw error;
    if (local) return local;
    if (
      /prioridad|prioritari|destrabar|que acciones|lookahead|tres semanas|abastecimiento|obras activas|situacion actual|bloqueos|faltantes?|stock|existencias|insumos|ordenes de compra|saldo de (la )?oc|\bwc\b|\boc-\d/.test(
        normalize(c.message),
      )
    ) {
      return { tool: 'ask', args: {} };
    }
    return {
      tool: 'clarify',
      question:
        'La interpretación con IA no está disponible. Prueba con “Lista mis obras”, “Abre planificación” o “Lista contactos”.',
    };
  }
}

function help(user: AuthUser) {
  const readOnly = user.tenantRole === 'MEMBER' && user.projectRoles.every((r) => r.role === 'AUDITOR_ITO');
  return [
    'Soy **Destrabito**, tu asistente de obra.',
    '- Puedo consultar obras, revisar stock y buscar alertas.\n' +
      '- También puedo abrir la planificación.' +
      (readOnly ? '' : '\n- Según tus permisos, puedo preparar cambios, mensajes, llamadas y automatizaciones.'),
    readOnly ? 'Tu acceso a las obras es de lectura.' : 'Verás una vista previa antes de confirmar cualquier cambio.',
    'Pídeme una acción a la vez.',
  ].join('\n\n');
}

function isRecord(input: unknown): input is Args {
  return !!input && typeof input === 'object' && !Array.isArray(input);
}

function revise(draft: Args, changes: Args): Args {
  const result = { ...draft, ...changes };
  const prev = draft.trigger;
  const next = changes.trigger;
  // A threshold edit may contain only params. A different trigger uses its
  // own defaults. Action and condition lists are always replaced as a unit.
  if (isRecord(prev) && isRecord(next) && (next.type === undefined || next.type === prev.type)) {
    const trigger = { ...prev, ...next };
    if (isRecord(prev.params) && isRecord(next.params)) trigger.params = { ...prev.params, ...next.params };
    result.trigger = trigger;
  }
  return result;
}

export async function prepareCommand(c: Command): Promise<Outcome> {
  const message = c.message.trim();
  if (!message || message.length > 2000 || confidential.test(message))
    throw new Error('Escribe una instrucción sin claves ni contraseñas.');
  const greeting = normalize(message).replace(/^[¿¡]|[!?.]+$/g, '');
  if (/^(como te llamas|quien eres)$/.test(greeting)) {
    return { text: 'Soy **Destrabito**, tu asistente de obra.', format: 'markdown', animation: 'wave' };
  }
  if (/^(hola(?:,? destrabito)?|ayuda|que (puedes|sabes) hacer|help|hello)$/.test(greeting)) {
    return { text: help(c.user), format: 'markdown', animation: 'wave' };
  }
  const choice = await choose(c);
  c.signal.throwIfAborted();
  if (choice.tool === 'clarify' && choice.question) return { text: choice.question, animation: 'question' };
  const entry = byName.get(choice.tool);
  if (!entry || !choice.args) throw new Error('No reconocí la acción. Indica qué quieres hacer.');
  if (choice.revision) {
    if (choice.tool !== c.pending?.tool) throw new Error('No hay un borrador de esa acción para corregir.');
    // Only the operation name is sent. Re-resolve the merged proposal with
    // today's records, permissions, strict input schema and a new confirmation.
    choice.args = revise(c.pending.args, choice.args);
  }
  c.onAction(entry.name);

  // Resolve names and IDs from the current principal's filtered API responses,
  // never from model-generated records or snapshots from another conversation.
  const [user, projects, users] = await Promise.all([
    verifySession(c.user, c.signal),
    api.listProjects(),
    api.listUsers(),
  ]);
  c.signal.throwIfAborted();
  let current = projects.find((p) => p.id === c.projectId);
  if (c.projectId && !current) throw new Error('La obra seleccionada ya no está disponible.');
  if (entry.name !== 'create_project') checkProjectCode(projects, message);
  if (entry.name === 'ask' && !choice.args.project) {
    // Let the scoped question API compare all explicitly named sites.
    const named = namedProjects(projects, message);
    if (named.length) current = named.length === 1 ? named[0] : undefined;
  } else if (
    choice.args.project === undefined &&
    [
      'list_users',
      'list_contacts',
      'whatsapp_messages',
      'hse_alerts',
      'hse_acknowledge',
      'hse_resolve',
      'list_calls',
      'download_whatsapp',
      'list_automations',
      'list_runs',
      'list_missions',
      'list_supply',
    ].includes(entry.name)
  ) {
    const named = namedProjects(projects, message);
    if (named.length) {
      current = findOne(named, undefined, (p) => [p.code, p.name], 'la obra');
      if (entry.name === 'list_users') choice.args.project = current.code;
    }
  }
  // Only constrain the primary project. Some tools list additional projects
  // or explicitly transfer a contact or rule to another worksite.
  if (typeof choice.args.project === 'string') {
    const named = namedProjects(projects, message);
    if (named.length === 1 && named[0].id !== resolveProject(projects, current, message, choice.args.project).id) {
      throw new Error('La obra indicada no coincide con la solicitud. Confirma el código de la obra.');
    }
  }
  const ctx: Context = {
    user,
    projects,
    users,
    current,
    message,
    logout: c.logout,
    file: c.file,
    signal: c.signal,
    project: (ref) => resolveProject(projects, current, message, ref),
  };
  const outcome = await entry.prepare(ctx, choice.args);
  const execute = outcome.execute;
  if (!execute) return outcome;
  const deadline = Date.now() + 5 * 60_000;
  let used = false;
  return {
    ...outcome,
    draft: { tool: entry.name, args: choice.args },
    async execute(secret) {
      if (used || Date.now() > deadline) throw new Error('La confirmación venció. Vuelve a pedir la acción.');
      used = true;
      await verifySession(user, c.signal);
      return execute(secret);
    },
  };
}
