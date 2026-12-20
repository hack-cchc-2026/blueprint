import { describeQuantity, readQuantity } from './supply-quantity';
import type { SupplyStep } from '@destraba/database';
import { normalized } from '../common/normalized';
import { sameUnit, unitLabel, type Role } from './supply-policy';

export const chiefQuestions = ['CHIEF_DECISION', 'CHIEF_CLARIFY', 'CHIEF_CLARIFY_2'];
const resultQuestions = ['CHIEF_RESULT', 'CHIEF_RESULT_CLARIFY', 'CHIEF_RESULT_CLARIFY_2'];
const stockQuestions = ['WAREHOUSE_RECOUNT', 'WAREHOUSE_RECOUNT_CLARIFY', 'WAREHOUSE_RECOUNT_CLARIFY_2'];
const fieldQuestions = ['FIELD_RECHECK', 'FIELD_RECHECK_CLARIFY', 'FIELD_RECHECK_CLARIFY_2'];
export const followupQuestions = [...chiefQuestions, ...resultQuestions, ...stockQuestions, ...fieldQuestions];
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
  field: string;
  keeper: string;
  supplier: string;
};
type Choice = 'STOCK' | 'FIELD' | 'BOTH' | 'DRAFT' | 'PAUSE' | 'MANUAL';
type Output =
  { stage: string; role: Role; text: string; ask: boolean } | { stage: string; choice: Choice; text: string };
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
const message = (role: Role, stage: string, text: string, ask = true): Output => ({ role, stage, text, ask });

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

export function chiefBrief(c: Context, required: number | null, summary: string) {
  const amount = (n: number) => n + ' ' + unitLabel(n, c.unit);
  const store = last(c.steps, ['WAREHOUSE_KEEPER', 'WAREHOUSE_CLARIFY', 'WAREHOUSE_CLARIFY_2']);
  const field = last(c.steps, ['FIELD_WORKER', 'FIELD_CLARIFY', 'FIELD_CLARIFY_2']);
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
    '🏗️ *Terreno* · ' +
      c.field +
      ' informó «' +
      safe(field?.evidence || 'sin cifra') +
      '» de faltante.' +
      (required == null ? '' : ' El plan requiere ' + amount(required) + '.'),
    'Falta aclarar si el faltante ya descuenta el stock físico.',
    '',
    '💬 *¿Cómo prefieres proceder?*',
    '1. Pedir un nuevo conteo a ' + c.keeper + '.',
    '2. Confirmar el faltante neto con ' + c.field + '.',
    '3. Hacer ambas consultas.',
    '4. Preparar una propuesta para tu revisión, sin comprar.',
    '5. Dejar en pausa.',
    'Puedes responder con el número o con tus palabras.',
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

export function nextChiefStep(c: Context, now: Date): Output | undefined {
  const find = (stage: string) => c.steps.find((s) => s.stage === stage);
  const instructions: Record<Choice, string> = {
    STOCK: 'Pediré a ' + c.keeper + ' que vuelva a contar las existencias.',
    FIELD: 'Consultaré a ' + c.field + ' cuánto falta después de descontar el stock.',
    BOTH: 'Consultaré a ' + c.keeper + ' y a ' + c.field + ' y te informaré los resultados.',
    DRAFT: 'Preparé un borrador para tu revisión como jefe de obra. No se emitió un pedido.',
    PAUSE: 'Dejé esta gestión en pausa. No habrá más consultas automáticas en este caso.',
    MANUAL: 'La decisión queda pendiente de revisión humana. No se emitió un pedido.',
  };
  const processDecision = (questions: string[], key: string, final: boolean): Output | undefined => {
    const turn = last(c.steps, questions);
    if (!turn) return;
    if (turn.status !== 'REPLIED' || !turn.evidence) {
      if (sent.includes(turn.status) && turn.deadline && turn.deadline <= now)
        return {
          stage: key,
          choice: 'MANUAL',
          text: 'Sin respuesta concluyente dentro del plazo. Revisar con jefatura.',
        };
      return;
    }
    let choice = chiefChoice(turn.evidence);
    if (final && choice !== 'DRAFT' && choice !== 'PAUSE') choice = 'UNCLEAR';
    if (choice === 'UNCLEAR' || choice === 'UNRELATED') {
      const next = questions[questions.indexOf(turn.stage) + 1];
      if (next)
        return message(
          'SITE_CHIEF',
          next,
          final
            ? '¿Prefieres preparar una propuesta sin comprar (4) o dejar la gestión en pausa (5)?'
            : '¿Qué acción prefieres para ' +
                c.material +
                '? 1. Recontar en bodega. 2. Confirmar el faltante en terreno. 3. Ambas. 4. Preparar una propuesta sin comprar. 5. Pausar.',
        );
      choice = 'MANUAL';
    }
    return { stage: key, choice, text: instructions[choice] };
  };
  const plan = find('CHIEF_PLAN');
  if (!plan) return processDecision(chiefQuestions, 'CHIEF_PLAN', false);
  const final = find('CHIEF_NEXT');
  const action = final || plan;
  const ack = action.stage + '_ACK';
  const answered = (final ? resultQuestions : chiefQuestions).some((stage) => find(stage)?.status === 'REPLIED');
  if (!find(ack) && answered)
    return message('SITE_CHIEF', ack, '✅ Recibimos tu respuesta. ' + action.detail + ' ¡Gracias! 🙌', false);
  if (final || !['STOCK', 'FIELD', 'BOTH'].includes(plan.status) || !sent.includes(find(ack)?.status || '')) return;
  const results: string[] = [];
  let waiting = false;
  for (const role of ['WAREHOUSE_KEEPER', 'FIELD_WORKER'] as const) {
    const stock = role === 'WAREHOUSE_KEEPER';
    if (plan.status !== 'BOTH' && plan.status !== (stock ? 'STOCK' : 'FIELD')) continue;
    const questions = stock ? stockQuestions : fieldQuestions;
    const name = stock ? c.keeper : c.field;
    const prompt = stock
      ? '¿Puedes volver a contar las existencias utilizables de ' +
        c.material +
        ' en bodega e indicarme la cantidad exacta?'
      : '¿Cuánto falta de ' +
        c.material +
        ' para completar la partida después de descontar el stock físico? Indica solo el faltante neto.';
    const step = last(c.steps, questions);
    if (!step) return message(role, questions[0], 'Jefatura pidió verificar este dato. ' + prompt);
    if (step.status !== 'REPLIED' || !step.evidence) {
      if (sent.includes(step.status) && step.deadline && step.deadline <= now) {
        const receipt = questions[0] + '_ACK';
        if (!find(receipt) && questions.some((stage) => find(stage)?.status === 'REPLIED'))
          return message(
            role,
            receipt,
            '✅ Recibimos tu respuesta. La cifra quedó pendiente de revisión. ¡Gracias! 🙌',
            false,
          );
        results.push(name + ' · sin confirmación dentro del plazo.');
      } else waiting = true;
      continue;
    }
    const quantity = readQuantity(step.evidence, c.unit);
    const next = questions[questions.indexOf(step.stage) + 1];
    if (!quantity && next) return message(role, next, prompt + ' Indica una sola cantidad y su unidad.');
    const thanks = questions[0] + '_ACK';
    const kind = stock ? 'stock físico' : 'faltante neto';
    if (!find(thanks))
      return message(
        role,
        thanks,
        '✅ Recibimos tu respuesta sobre ' +
          c.material +
          '. ' +
          (quantity ? 'Registramos ' + quantity.label + ' de ' + kind + '.' : 'La cifra quedó pendiente de revisión.') +
          ' ¡Gracias por tu ayuda! 🙌',
        false,
      );
    if (!sent.includes(find(thanks)?.status || '')) waiting = true;
    const result = stock ? stockResult(c, step.evidence) : describeQuantity(step.evidence, c.unit);
    results.push(name + ' · ' + kind + ' ' + result + '.');
  }
  if (waiting) return;
  if (!find('CHIEF_RESULT'))
    return message(
      'SITE_CHIEF',
      'CHIEF_RESULT',
      '📋 *Resultado de la verificación* · ' +
        c.material +
        '\n' +
        results.join('\n') +
        '\nNo se cambió el inventario. ¿Preparamos una propuesta sin comprar (4) o dejamos en pausa (5)?',
    );
  return processDecision(resultQuestions, 'CHIEF_NEXT', true);
}
