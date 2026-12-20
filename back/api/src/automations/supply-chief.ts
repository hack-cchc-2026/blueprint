import { describeQuantity, readQuantity } from './supply-quantity';
import type { SupplyStep } from '@destraba/database';
import { normalized } from '../common/normalized';
import { unitLabel } from './supply-policy';

export const chiefQuestions = ['CHIEF_DECISION', 'CHIEF_CLARIFY', 'CHIEF_CLARIFY_2'];
const resultQuestions = ['CHIEF_RESULT', 'CHIEF_RESULT_CLARIFY', 'CHIEF_RESULT_CLARIFY_2'];
const stockQuestions = ['WAREHOUSE_RECOUNT', 'WAREHOUSE_RECOUNT_CLARIFY', 'WAREHOUSE_RECOUNT_CLARIFY_2'];
const fieldQuestions = ['FIELD_RECHECK', 'FIELD_RECHECK_CLARIFY', 'FIELD_RECHECK_CLARIFY_2'];
// Older questions remain readable in historical reports only.
export const reportQuestions = [...chiefQuestions, ...resultQuestions, ...stockQuestions, ...fieldQuestions];
export const chiefEnabled = () =>
  process.env.HOSTED_PILOT === 'true' &&
  process.env.SUPPLY_PILOT === 'true' &&
  process.env.SUPPLY_CHIEF_FOLLOWUP === 'true';

type Step = Pick<SupplyStep, 'status' | 'stage' | 'evidence' | 'deadline' | 'detail'>;
type Context = {
  steps: Step[];
  material: string;
  available: number;
  unit: string;
  field?: string;
  keeper: string;
  supplier: string;
};
type Choice = 'STOCK' | 'FIELD' | 'BOTH' | 'DRAFT' | 'PAUSE' | 'MANUAL';
type Output =
  | { stage: string; role: 'SITE_CHIEF'; text: string; ask: boolean }
  | { stage: 'CHIEF_PLAN'; choice: Choice | 'NO_REPLY'; text: string };
const sent = ['SENT', 'DELIVERED', 'SIMULATED'];
const safe = (text: string) =>
  text
    .replace(/[\r\n*#]+/g, ' ')
    .trim()
    .slice(0, 460);
const clean = (raw: string) =>
  normalized(raw)
    .replace(/\s+/g, ' ')
    .replace(/[.!]+$/, '')
    .trim();
const last = (steps: Step[], stages: string[]) =>
  [...stages]
    .reverse()
    .map((stage) => steps.find((s) => s.stage === stage))
    .find((s) => !!s);
const message = (stage: string, text: string, ask = true): Output => ({ role: 'SITE_CHIEF', stage, text, ask });

// Untrusted replies can select only bounded internal actions, never a supplier,
// a new address, an inventory adjustment or a purchase authorization.
export function chiefChoice(raw: string): Choice | 'UNCLEAR' | 'UNRELATED' {
  const text = clean(raw)
    .replace(/^(?:por favor|porfa|hola)[, ]+/, '')
    .replace(/[, ]+(?:por favor|porfa|gracias)$/, '')
    .replace(/[, ]+sin (?:comprar|emitir (?:un )?pedido)$/, '');
  const n = text.match(
    /^(?:(?:elijo |vamos con |prefiero |quiero |opto por |hagamos )?(?:la )?(?:opcion )?)([1-5]|un[ao]|dos|tres|cuatro|cinco)$/,
  )?.[1];
  const options: Record<string, Choice> = {
    '1': 'STOCK',
    uno: 'STOCK',
    una: 'STOCK',
    '2': 'FIELD',
    dos: 'FIELD',
    '3': 'BOTH',
    tres: 'BOTH',
    '4': 'DRAFT',
    cuatro: 'DRAFT',
    '5': 'PAUSE',
    cinco: 'PAUSE',
  };
  if (n) return options[n];
  if (
    /^(?:no (?:hacer|hagan|hagas) nada|no (?:seguir|continuen|avancen)|dej(?:ar|a|alo|emos|emoslo) (?:en )?pausa|en espera|paus\w*|esper\w*|deten\w*|parar|cancel\w*)(?: (?:por ahora|hasta manana|la gestion|el flujo|todo))?$/.test(
      text,
    )
  )
    return 'PAUSE';
  if (/^(?:1 y 2|2 y 1|amb[ao]s|l[ao]s dos|validar amb[ao]s|consultar a ambos|las dos primeras)$/.test(text))
    return 'BOTH';
  const mentions = (name?: string) => !!name && text.split(/[^a-z]+/).includes(normalized(name).split(' ')[0]);
  const stock =
    /\b(?:bodega|bodeguero|stock|inventario|recuent\w*|recont\w*|revisar existencias|conteo|volver a contar)\b/.test(
      text,
    ) || mentions(process.env.SUPPLY_WAREHOUSE_KEEPER_NAME);
  const field =
    /\b(?:terreno|obrero|cuadrilla|demanda|faltante|necesidad)\b/.test(text) ||
    mentions(process.env.SUPPLY_FIELD_WORKER_NAME);
  const draft =
    /\b(?:propuesta|adquisiciones|cotiz\w*|presupuesto|borrador|solicitud de compra|pedido|despach\w*|orden de compra)\b/.test(
      text,
    ) ||
    /\bcompr(?:a|ar|en|emos|alo|alas|alos|ale|arla|arlos|arlas)?(?:$| (?:\d+|material|ceramicos|lo necesario|lo que falta|el saldo|las unidades)\b)/.test(
      text,
    );
  const pause = /\b(?:paus\w*|esper\w*|deten\w*|cancel\w*)\b/.test(text);
  if (!stock && !field && !draft && !pause)
    return /^(?:si|ok|ya|dale|bueno|no|claro|adelante|procede\w*|avanc\w*|de acuerdo|confirmo|no se|autorizo|aprobado|[0-9]+)$|\b(?:material|proveedor|plazo|entrega|obra|unidades|llama\w*|ceramicos|opcion|decidir)\b/.test(
      text,
    )
      ? 'UNCLEAR'
      : 'UNRELATED';
  if (
    /[?¿]|\b(?:no|nunca|sin|quizas?|tal vez|si es|si hay|o|pero|antes de|despues|luego|salvo|excepto|siempre que|depende)\b/.test(
      text,
    ) ||
    pause ||
    (draft && (stock || field))
  )
    return 'UNCLEAR';
  if (draft) return 'DRAFT';
  if (
    !/^(?:bodega|terreno|stock|recuento|conteo|faltante|inventario|bodega y terreno|terreno y bodega)$/.test(text) &&
    !/\b(?:pregunt\w*|solicit\w*|verific\w*|revis\w*|valid\w*|recont\w*|recuent\w*|conteo|contar|cuent\w*|consult\w*|confirm\w*|pid\w*|pedir|contact\w*|habl\w*|coordin\w*|aclar\w*|cheque\w*)\b/.test(
      text,
    )
  )
    return 'UNCLEAR';
  return stock && field ? 'BOTH' : stock ? 'STOCK' : 'FIELD';
}

// Only comparable amounts can be subtracted from the stock record.
export function countOf(raw: string, unit: string): number | undefined {
  const quantity = readQuantity(raw, unit);
  return quantity?.comparable ? quantity.value : undefined;
}

// In a closed confirmation, the amount is in the preceding reply.
function confirmedReport(c: Context, stages: string[]) {
  const turn = last(c.steps, stages);
  if (
    !turn ||
    !/^(?:si|confirmo|si,? confirmo|correcto|exacto|asi es|afirmativo|tal cual|👍)$/.test(clean(turn.evidence || ''))
  )
    return turn;
  const previous = last(c.steps, stages.slice(0, stages.indexOf(turn.stage)));
  return readQuantity(previous?.evidence || '', c.unit) ? previous : turn;
}

export function chiefBrief(c: Context, required: number | null, summary: string) {
  const amount = (n: number) => n + ' ' + unitLabel(n, c.unit);
  const store = confirmedReport(c, ['WAREHOUSE_KEEPER', 'WAREHOUSE_CLARIFY', 'WAREHOUSE_CLARIFY_2']);
  const field = confirmedReport(c, ['FIELD_WORKER', 'FIELD_CLARIFY', 'FIELD_CLARIFY_2']);
  const actual = countOf(store?.evidence || '', c.unit);
  const diff = actual == null ? null : actual - c.available;
  const delta =
    diff == null
      ? readQuantity(store?.evidence || '', c.unit)
        ? 'equivalencia pendiente'
        : 'conteo por verificar'
      : diff === 0
        ? 'sin diferencia'
        : amount(Math.abs(diff)) + (diff < 0 ? ' menos' : ' más');
  return [
    '📞 *' + c.supplier + ' · ' + c.material + '*',
    safe(summary),
    'Es una estimación. No hay un pedido ni un despacho confirmado.',
    '',
    '📦 *Bodega* · Registro de ' +
      amount(c.available) +
      '. ' +
      c.keeper +
      ' informó ' +
      (actual == null ? '«' + safe(store?.evidence || 'sin cifra') + '»' : amount(actual)) +
      ' (' +
      delta +
      ').',
    ...(c.field ? [
      '🏗️ *Terreno* · ' + c.field + ' informó «' +
        (readQuantity(field?.evidence || '', c.unit)?.label ?? safe(field?.evidence || 'sin cifra')) +
        '» de faltante.' + (required == null ? '' : ' El plan requiere ' + amount(required) + '.'),
      'Falta aclarar si el faltante ya descuenta el stock físico.',
    ] : required == null ? [] : [
      '📋 *Plan semanal* · ' + amount(required) + '.' +
        (actual == null ? '' : ' Por cubrir según el conteo físico · ' + amount(Math.max(0, required - actual)) + '.'),
    ]),
    '',
    '💬 *¿Qué decisión dejamos registrada?*',
    '1. Revisar el stock de bodega.',
    c.field ? '2. Revisar el faltante de terreno.' : '2. Revisar el faltante del plan semanal.',
    '3. Revisar ambos datos.',
    '4. Evaluar una propuesta interna.',
    '5. Dejar en pausa.',
    'Responde con el número o con tus palabras. El ensayo termina con tu decisión, sin ejecutar acciones.',
  ].join('\n');
}

function stockResult(c: Context, raw: string) {
  const count = countOf(raw, c.unit);
  const quantity = describeQuantity(raw, c.unit);
  if (count == null || count === c.available) return quantity;
  const diff = Math.abs(count - c.available);
  return (
    quantity +
    ' (' +
    diff.toLocaleString('es-CL', { maximumFractionDigits: 6 }) +
    ' ' +
    unitLabel(diff, c.unit) +
    (count < c.available ? ' menos' : ' más') +
    ' que el registro)'
  );
}

export function draftForReview(c: Context) {
  const stock = last(c.steps, stockQuestions);
  const field = last(c.steps, fieldQuestions);
  return [
    'Borrador interno para jefatura · ' + c.material,
    'Primera ronda · ' + findBrief(c),
    stock ? 'Nuevo conteo · ' + stockResult(c, stock.evidence || '') : '',
    field ? 'Faltante neto informado · ' + describeQuantity(field.evidence || '', c.unit) : '',
    'Jefatura revisará las diferencias. Sin cambios de inventario ni pedidos.',
  ]
    .filter(Boolean)
    .join('\n');
}

function findBrief(c: Context) {
  return (
    c.steps
      .find((s) => s.stage === 'CHIEF_DECISION')
      ?.detail?.split('💬')[0]
      .trim() || ''
  );
}

const decisions: Record<Choice, string> = {
  STOCK: 'Revisar el stock de bodega',
  FIELD: 'Revisar el faltante de terreno',
  BOTH: 'Revisar el stock y el faltante',
  DRAFT: 'Evaluar una propuesta interna',
  PAUSE: 'Dejar la gestión en pausa',
  MANUAL: 'Sin decisión concluyente',
};

function choiceLabel(c: Context, choice: Choice) {
  return !c.field && choice === 'FIELD' ? 'Revisar el faltante del plan semanal' : decisions[choice];
}

export function nextChiefStep(c: Context, now: Date): Output | undefined {
  const plan = c.steps.find((s) => s.stage === 'CHIEF_PLAN');
  const answered = c.steps.some((s) => chiefQuestions.includes(s.stage) && s.status === 'REPLIED');
  if (plan) {
    if (!answered || c.steps.some((s) => s.stage === 'CHIEF_PLAN_ACK')) return;
    const choice = choiceLabel(c, plan.status as Choice);
    if (!choice) return;
    const receipt =
      plan.status === 'MANUAL'
        ? 'Recibimos tu respuesta sin una decisión concluyente.'
        : 'Registramos tu decisión · ' + choice + '.';
    return message('CHIEF_PLAN_ACK', '✅ ' + receipt + ' El ensayo terminó. ¡Gracias por tu ayuda! 🙌', false);
  }
  const turn = last(c.steps, chiefQuestions);
  if (!turn) return;
  if (turn.status !== 'REPLIED' || !turn.evidence) {
    if (sent.includes(turn.status) && turn.deadline && turn.deadline <= now)
      return {
        stage: 'CHIEF_PLAN',
        choice: answered ? 'MANUAL' : 'NO_REPLY',
        text: 'Plazo agotado sin decisión concluyente.',
      };
    return;
  }
  let choice = chiefChoice(turn.evidence);
  if (choice === 'UNRELATED') return;
  if (choice === 'UNCLEAR') {
    const next = chiefQuestions[chiefQuestions.indexOf(turn.stage) + 1];
    if (next)
      return message(
        next,
        '¿Qué decisión registramos para ' +
          c.material +
          '? 1. Revisar bodega. 2. Revisar ' + (c.field ? 'terreno' : 'el faltante del plan semanal') +
          '. 3. Ambas. 4. Evaluar una propuesta. 5. Pausar. Con tu decisión termina el ensayo.',
      );
    choice = 'MANUAL';
  }
  return { stage: 'CHIEF_PLAN', choice, text: choiceLabel(c, choice) + '. Fin del ensayo.' };
}
