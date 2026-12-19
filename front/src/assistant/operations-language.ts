import { PROJECT_ROLE_TEXT, TENANT_ROLE_TEXT } from '../lib/api';
import { normalize, type Tool } from './tools';

// Offline grammar. Preserve the spelling of identifiers, names and work fronts.
// Ambiguous or missing records are resolved by the same tools as model requests.
type Matcher = NonNullable<Tool['match']>;
const clean = (s: string) => s.trim().replace(/^[¿¡"'“\s]+|[?!."'”\s,]+$/g, '');
const number = (v: string) => /^[1-9]\d{0,2}\.\d{3}$/.test(v) ? amount(v) : Number(v.replace(',', '.'));
const amount = (v: string) => Number(v.replace(/\./g, ''));
const codePattern = /^(?:[A-Z\d]+[-_]\w+|[A-Z]+\d+)$/i;
const price = /(?:gasto|costo|coste|valor|daily cost)(?: fijo)?(?: diario)?(?: de| a)?\s*[:$]?\s*\$?([\d.]+)(?:\s*(?:CLP|pesos))?$/i;
const projectEnd = /\s+(?:en|para|in|to|a(?= (?:la obra |el proyecto |obra |proyecto |[\w-]+-\d+$)))\s+(?:(?:la |el |the )?(?:obra |proyecto |project ))?(.+)$/i;
const article = /^(?:la |el |una? |the |a )?(?:obra |proyecto |project )/i;
const ref = (s?: string) => s && clean(s.replace(article, ''));
const content = (s: string) => clean(s).replace(/^(?:por favor,? |please )/i, '');
function splitSite(s: string) {
  const end = s.match(projectEnd);
  return end ? { item: clean(s.slice(0, end.index)), project: ref(end[1]) } : { item: s, project: undefined };
}

function labeled(s: string) {
  const tag = /(?:^|\s)(?:y |con |with )?(?:c[oó]digo|code)\s*[:#]?\s*([\w-]+)/i;
  const match = s.match(tag);
  const body = clean(s.replace(tag, '')).replace(/^(?:(?:y |con |and )?(?:nombre|name)\s*:?\s+|llamad[ao] |named )/i, '');
  if (match) return { code: match[1], name: body };
  const [code, ...rest] = body.split(/\s+/);
  if (codePattern.test(code) && rest.length) {
    return { code, name: clean(rest.join(' ').replace(/^(?:con )?(?:nombre|name) /i, '')) };
  }
}

const units = /^(kg|t|ton|unidad(?:es)?|un|ud|uds|litros?|l|m|m2|m3|m²|m³|sacos?|piezas?)\s+/i;
function material(s: string) {
  const unit = s.match(units)?.[1];
  return { unit: unit && /^unidades$/i.test(unit) ? 'unidad' : unit, material: s.replace(units, '').replace(/^de /i, '') };
}
const byLabel = (labels: Record<string, string>, value: string) =>
  Object.keys(labels).find(key => [normalize(labels[key]), normalize(key)].includes(normalize(value)));

export const local = {
  projects(raw) {
    const m = content(raw).match(/^(?:(?:listar?|muestra|mu[eé]strame|ver|dame|list|show|qu[eé]|cu[aá]ntas?)\s+)?(?:todas |all )?(?:las |mis |my )?(?:obras|proyectos|projects)(?: activ[ao]s)?(?: tengo| hay| puedo ver)?$/i);
    if (m) return {};
  },
  inspect(raw, text) {
    if (/\berp\b/.test(text)) return;
    const m = content(raw).match(/^(?:(?:muestra|mu[eé]strame|lista|dame|ver|consulta|cu[aá]l es|cu[aá]nto|qu[eé]|list|show)\s+)?(?:el |la |los |las |the )?(edificios|buildings|horario(?: laboral)?|jornada|presupuesto|stock|existencias|inventario|bodega|[oó]rdenes(?: de compra)?|ficha|detalles)(?: hay)?(?: (?:de|en|para|in) (.+))?$/i);
    if (!m) return;
    const subject = normalize(m[1]);
    const topic = /edificios|buildings/.test(subject) ? 'buildings' : /horario|jornada/.test(subject) ? 'hours' :
      subject === 'presupuesto' ? 'budget' : /stock|existencias|inventario|bodega/.test(subject) ? 'stock' :
      subject.startsWith('ordenes') ? 'orders' : 'summary';
    const { item, project } = splitSite(m[2] ?? '');
    if (project && ['stock', 'orders', 'buildings'].includes(topic)) return { topic, search: item, project };
    return { topic, project: ref(m[2]) };
  },
  createProject(raw) {
    const m = content(raw).match(/^(?:crea[r]?|agrega[r]?|registra[r]?|create|add) (?:una? |la |el |a )?(?:nuev[ao] |new )?(?:obra|proyecto|project) (.+)$/i);
    if (!m) return;
    const cost = m[1].match(price);
    if (!cost && /\b(?:gasto|costo|coste|CLP|pesos|daily cost)\b|\$/i.test(m[1])) return;
    const body = clean(m[1].replace(price, '')).replace(/ (?:y|con|and|with)$/i, '');
    const location = body.match(/\s+(?:ubicad[ao] en|ubicaci[oó]n|en|in) (.+)$/i);
    const fields = labeled(clean(body.replace(location?.[0] ?? '', '')));
    if (fields) return { ...fields, dailyClp: cost ? amount(cost[1]) : undefined, location: location ? clean(location[1]) : undefined };
  },
  editProject(raw) {
    const value = content(raw);
    const change = value.match(/^(?:renombra[r]?|cambia el nombre de|rename) (?:la |el |the )?(?:obra|proyecto|project) (.+?) (?:a|por|to) (.+)$/i);
    if (change) return { project: clean(change[1]), name: clean(change[2]) };
    const cost = value.match(/^(?:cambia[r]?|ajusta[r]?|actualiza[r]?|fija[r]?) (?:el )?(?:gasto|costo)(?: fijo)? diario(?: (?:de|en) (.+?))? (?:a|en) \$?([\d.]+)(?:\s*(?:CLP|pesos))?$/i);
    if (cost) return { project: ref(cost[1]), dailyClp: amount(cost[2]) };
  },
  hours(raw) {
    const m = content(raw).match(/^(?:cambia[r]?|actualiza[r]?|fija[r]?) (?:el |la )?(?:horario|jornada)(?: laboral)?(?: (?:de|en) (?!lunes a )(.+?))? (?:a |de )?(?:(?:de )?lunes a (viernes|s[aá]bado|domingo) )?(?:de )?(\d{1,2}:\d\d) (?:a|hasta) (\d{1,2}:\d\d)$/i);
    if (m) return { project: ref(m[1]), start: m[3].padStart(5, '0'), end: m[4].padStart(5, '0'),
      ...(m[2] && { days: ['MON','TUE','WED','THU','FRI','SAT','SUN'].slice(0, /^v/i.test(m[2]) ? 5 : /^s/i.test(m[2]) ? 6 : 7) }) };
  },
  addBuilding(raw) {
    const m = content(raw).match(/^(?:crea[r]?|agrega[r]?|a[nñ]ade|registra[r]?|add|create) (?:un |el |a )?(?:edificio|building) (.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[1]);
    const levels = /(?:^|\s)(?:de |con |with )?(\d+) (?:pisos?|floors?)\b/i;
    const count = item.match(levels);
    const fields = labeled(item.replace(levels, ''));
    if (fields && count) return { ...fields, project, floors: Number(count[1]) };
  },
  editBuilding(raw) {
    const m = content(raw).match(/^(cambia[r]?|edita[r]?|actualiza[r]?|renombra[r]?) (?:el )?edificio (.+?) (?:a|con) (.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[3]);
    if (/^renombra/i.test(m[1])) return { building: clean(m[2]), name: clean(item), project };
    const levels = item.match(/^(\d+) pisos?$/i);
    if (levels) return { building: clean(m[2]), floors: Number(levels[1]), project };
  },
  deleteBuilding(raw) {
    const m = content(raw).match(/^(?:elimina[r]?|borra[r]?|quita[r]?|delete) (?:el |the )?(?:edificio|building) (.+?)(?: (?:de|en|from|in) (.+))?$/i);
    if (m) return { building: clean(m[1]), project: ref(m[2]) };
  },
  receive(raw) {
    const m = content(raw).match(/^(?:recib[eí]|recibir|ingresa[r]?|registra[r]? (?:una )?entrada(?: de)?|receive) (\d+(?:[,.]\d+)?) (.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[2].replace(/ en (?:la )?bodega(?: de)?/i, ' en').replace(/ en$/i, ''));
    return { ...material(item), quantity: number(m[1]), project };
  },
  addMaterial(raw) {
    const m = content(raw).match(/^(?:crea[r]?|agrega[r]?|registra[r]?) (?:un )?(?:nuevo )?material (.+?) (?:con )?SKU ([\w-]+)[, ]+(?:con )?(\d+(?:[,.]\d+)?) (.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[4]);
    return { name: clean(m[1]), sku: m[2], quantity: number(m[3]), unit: item, project };
  },
  requests(raw) {
    const m = content(raw).match(/^(?:(?:muestra|lista|ver|mu[eé]strame) )?(?:las |los )?(?:solicitudes (?:a |de )?(?:la )?bodega|despachos internos)( pendientes)?(?: (?:en|de) (.+))?$/i);
    if (m) return { project: ref(m[2]), pendingOnly: !!m[1] };
  },
  requestMaterial(raw) {
    const m = content(raw).match(/^(?:pide|pedir|solicita[r]?) (?:a (?:la )?bodega )?(\d+(?:[,.]\d+)?) (.+?) (?:a (?:la )?bodega )?para (.+)$/i);
    if (!m || !/\bbodega\b/i.test(m[0])) return;
    const { item, project } = splitSite(m[3]);
    return { ...material(m[2]), quantity: number(m[1]), front: item, project };
  },
  issue(raw) {
    const m = content(raw).match(/^(?:entrega[r]?|registra[r]? entrega de) (\d+(?:[,.]\d+)?)(?: (\w+))? (?:de|para|a) (?:la )?(?:solicitud|folio|frente) (.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[3]);
    return { request: item, quantity: number(m[1]), unit: m[2], project };
  },
  dispatch(raw, text) {
    const m = content(raw).match(/^(?:solicita[r]?|pide|pedir|simula[r]?) (?:el )?despacho (?:de )?(?:la )?(OC[-\w]+)(?: (?:por|v[ií]a) WhatsApp)?(?: (?:en|para) (.+))?$/i);
    if (m) return { order: m[1], project: ref(m[2]), channel: text.includes('simula') ? 'simulate' : text.includes('whatsapp') ? 'whatsapp' : 'internal' };
  },
  erp(raw, text) {
    const m = content(raw).match(/^(?:(?:consulta[r]?|actualiza[r]?|muestra|mu[eé]strame|compara[r]? (?:el )?plan(?: semanal)? con) )?(?:(?:el )?(?:stock|inventario) del |el )?ERP(?: (?:en|de|para) (.+))?$/i);
    if (m) return { project: ref(m[1]), comparePlan: text.includes('compara') || undefined };
  },
  team(raw) {
    const value = content(raw);
    if (/^(?:(?:muestra|mu[eé]strame|lista|ver|dame) mis (?:permisos|cargos)|qu[eé] permisos tengo|cu[aá]les son mis permisos)$/i.test(value)) return { search: 'yo' };
    if (/^(?:(?:muestra|mu[eé]strame|lista|ver|dame|show|list) )?(?:el |los |mi |my )?(?:equipo|usuarios|permisos|integrantes|team|users)$/i.test(value)) return {};
    const m = value.match(/^(?:busca[r]? (?:al |el )?(?:usuario|integrante)|(?:lista|muestra|mu[eé]strame) (?:los )?permisos de) (.+)$/i);
    if (m && !/\s(?:y|luego|despu[eé]s)\s/i.test(m[1])) return { search: clean(m[1]) };
  },
  createUser(raw) {
    const m = content(raw).match(/^(?:crea[r]?|agrega[r]?|registra[r]?) (?:un |el )?usuario (.+?) (?:con correo |correo )?([^\s@]+@[^\s@]+)(?: como (.+))?$/i);
    if (!m) return;
    if (!m[3]) return { fullName: clean(m[1]), email: m[2] };
    const { item, project } = splitSite(m[3]);
    const role = byLabel(PROJECT_ROLE_TEXT, item);
    const tenantRole = byLabel(TENANT_ROLE_TEXT, item);
    if (role || tenantRole) return { fullName: clean(m[1]), email: m[2], tenantRole, role, project };
  },
  updateUser(raw) {
    const m = content(raw).match(/^(?:cambia[r]?|actualiza[r]?) (?:el )?(tel[eé]fono|nivel) de (.+?) a (.+)$/i);
    if (!m) return;
    if (/^tel/i.test(m[1]) && /^\+?[\d -]+$/.test(m[3])) return { user: m[2], phone: m[3] };
    const tenantRole = byLabel(TENANT_ROLE_TEXT, m[3]);
    if (tenantRole && m[1] === 'nivel') return { user: m[2], tenantRole };
  },
  assignRole(raw) {
    const m = content(raw).match(/^(asigna[r]?|quita[r]?) (?:a )?(.+?) (?:como |el cargo de |el rol de )(.+)$/i);
    if (!m) return;
    const { item, project } = splitSite(m[3]);
    const role = byLabel(PROJECT_ROLE_TEXT, item);
    if (role) return { user: m[2], role, project, operation: /^quita/i.test(m[1]) ? 'remove' : 'add' };
  },
  notifications(raw) {
    const m = content(raw).match(/^(activa[r]?|desactiva[r]?) (?:las |los )?(?:avisos|notificaciones|alertas) de (seguridad|HSE|stock|atrasos|trabas|decisiones) por (WhatsApp|llamada) para (.+)$/i);
    if (m) return {
      user: m[4], channel: /^whatsapp$/i.test(m[3]) ? 'WHATSAPP' : 'CALL', enabled: /^activa/i.test(m[1]),
      eventType: /^seguridad|hse/i.test(m[2]) ? 'HSE_CRITICAL' : /^stock/i.test(m[2]) ? 'STOCK_SHORTAGE' : /^decisiones/i.test(m[2]) ? 'DECISION_APPROVED' : 'SCHEDULE_BLOCKER',
    };
  },
} satisfies Record<string, Matcher>;
