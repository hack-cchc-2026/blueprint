import { readQuantity, describeQuantity } from './supply-quantity';
import { chiefChoice } from './supply-chief';
import type { SupplyCase, SupplyStep } from '@destraba/database';
import { normalized } from '../common/normalized';
import { assessField, sameUnit, unitLabel } from './supply-policy';

export type CrewRole = 'FIELD_WORKER' | 'WAREHOUSE_KEEPER';
type Need = Pick<SupplyCase, 'title' | 'material' | 'remaining' | 'available' | 'unit'>;
type Evidence = Pick<SupplyStep, 'stage' | 'deadline' | 'evidence'>;
export type Reply =
  | { kind: 'wait' | 'confirmed' }
  | { kind: 'review'; detail: string; guide?: string; unresolved?: boolean; warehouseCount?: number }
  | { kind: 'ask'; stage: string; detail: string };

export const questionStages = {
  FIELD_WORKER: ['FIELD_WORKER', 'FIELD_CLARIFY', 'FIELD_CLARIFY_2'],
  WAREHOUSE_KEEPER: ['WAREHOUSE_KEEPER', 'WAREHOUSE_CLARIFY', 'WAREHOUSE_CLARIFY_2'],
} as const;

export const supplierQuestions = ['SUPPLIER_WHATSAPP', 'SUPPLIER_CLARIFY', 'SUPPLIER_CLARIFY_2'] as const;

const clean = (text: string) => normalized(text.replace(/#D[A-F0-9]{8}\b/gi, '')).replace(/\s+/g, ' ');
const yes = /^(?:si(?:,? confirmo)?|confirmo|correcto|exacto|asi es|afirmativo|tal cual|👍)[.!]*$/;
const unsure =
  /[¿?]|\b(?:creo|tal vez|quizas?|parece|aprox\w*|unos|unas|entre|casi|mas o menos|o|no se|no estoy segur\w*)\b/;
const numberOnly =
  /^(?:(?:faltan?|necesitamos|necesito|hay|quedan?|tengo|tenemos|son|confirmo) )?(\d+(?:[.,]\d+)?)[.!]?$/;
const confirmation =
  /^(?:si,? )?(?:confirmo(?: que)? )?(?:hay|quedan?|tengo|tenemos|son|disponemos de|cuento con|stock(?: fisico)?(?: de)?|en bodega hay)?\s*(\d+(?:[.,]\d+)?)(?:\s+([a-z]+[²³23]?))?(?: disponibles?| utilizables?)?[.!]?$/;
const damage = /\b(?:se rompio|se rompieron|quebrad[oa]s?|rot[oa]s?|danad[oa]s?)\b/;
const guide = /\bguias?\b/;
const warehouseIncident = /\b(?:pieza[s]?|unidades?|cajas?|sacos?|material|bodega|stock|existencias|mercaderia)\b/;
const pendingGuide =
  /\bguias? (?:de despacho|pendientes?|por ingresar|sin ingresar|sin registrar|por registrar|ingresad[ao]s?)\b|\bpendiente (?:una |la )?guia\b/;
const affirmativePrefix = /^si[,!]? /;

// This describes coverage, not a count. Match the whole reply so statements
// about unrelated people or items never consume a warehouse question.
function describesAvailability(text: string) {
  const value = text.replace(/^[¡¿]/, '').replace(affirmativePrefix, '').replace(/[.!?]+$/, '');
  return /^(?:en bodega[, ]+)?(?:(?:hay|queda|tenemos|tengo|esta|estan) )?(?:tod[oa]s?|todo el material|lo necesario|suficiente)(?: (?:esta |estan )?disponibles?)?(?: en bodega)?$/.test(value)
    || /^(?:hay|tenemos|tengo|esta|estan) disponibles?(?: en bodega)?$/.test(value);
}

export function stopRequested(text: string) {
  return /\b(?:no (?:me )?(?:escribas|escriban|contactes|contacten|mandes|envies)|no quiero (?:mas )?(?:mensajes|recibir)|deja de (?:escribir|enviar)|dame de baja|baja de avisos|stop)\b/.test(
    clean(text),
  );
}

function mentionsMaterial(text: string, material: string) {
  const words = new Set(text.match(/[\p{L}\p{N}]+/gu));
  return normalized(material)
    .split(/[^\p{L}\p{N}]+/u)
    .some(
      (w) =>
        w.length > 1 &&
        !['de', 'del', 'en', 'la', 'el', 'para', 'con', 'sin'].includes(w) &&
        (words.has(w) || (w.endsWith('s') && words.has(w.slice(0, -1)))),
    );
}

// An open question identifies the conversation, not the meaning of every chat message.
export function relatedReply(raw: string, stage: string, material: string, unit: string) {
  const text = clean(raw);
  if (!text) return false;
  if (stopRequested(text)) return true;
  if (stage.startsWith('CHIEF_')) return chiefChoice(text) !== 'UNRELATED' || mentionsMaterial(text,material);
  if ((stage.startsWith('FIELD_') || stage.startsWith('WAREHOUSE_')) && readQuantity(text, unit)) return true;
  if (mentionsMaterial(text, material)) return true;
  if (
    /^(?:si|no|ok|ya|listo|confirmo|no se|no estoy segur[ao]|no entendi|no entiendo|cuanto|cual|correcto|exacto|asi es|tal cual|puede ser|tal vez|quizas?|no lo se|no me queda claro|quedan pocos|varios|algun[oa]s|poc[oa]s|👍)[?!.]*$/.test(
      text.replace(/^¿/, ''),
    )
  )
    return true;
  if (yes.test(text) || numberOnly.test(text)) return true;
  if (stage.startsWith('WAREHOUSE') && describesAvailability(text)) return true;
  if (stage.startsWith('WAREHOUSE') && warehouseCount(text, { material, unit }) != null) return true;
  if (stage.startsWith('SUPPLIER'))
    return (
      /\b(entreg\w*|despach\w*|llegada|disponibilidad|plazo|stock|camion)\b/.test(text) ||
      /^(?:en )?(?:hoy|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|\d+ dias?)(?:$| (?:entre|a las|por la|de |desde))/.test(
        text,
      ) ||
      /^(?:de |entre )?\d{1,2}(?::\d\d)? (?:a|y) \d{1,2}(?::\d\d)?(?: horas?)?[.!]?$/.test(text)
    );
  if (
    stage.startsWith('WAREHOUSE') &&
    ((damage.test(text) &&
      (warehouseIncident.test(text) ||
        /^(?:se rompi(?:o|eron) (?:\d+|un[ao]|dos|tres)|(?:\d+|un[ao]|dos|tres) se rompi(?:o|eron))[.!]*$/.test(
          text,
        ))) ||
      pendingGuide.test(text) ||
      /\b(stock|existencias|inventario|conteo)\b/.test(text) ||
      /^(?:creo que |en bodega |confirmo )?(?:hay|quedan?|tengo|tenemos|son|cuento con) [\d.,]+ (?:disponibles?|utilizables?)[.!?]*$/.test(
        text,
      ))
  )
    return true;
  if (
    /\b(?:no falta nada|no necesitamos (?:nada|mas)|ya tenemos todo|cambio la necesidad|ya llego todo|no queda nada|no hay nada|sin material)\b/.test(
      text,
    )
  )
    return true;
  // Short uncertain counts still deserve a focused question. A number in a
  // different subject (a match score, time, phone number...) is not a count.
  const count = text
    .replace(/^¿/, '')
    .replace(affirmativePrefix, '')
    .replace(/^(?:en terreno|en bodega|en obra)[, ]+/, '')
    .replace(/^(?:hola[,!]? )?(?:creo que |quizas |aprox\.? |me parece que )?/, '')
    .replace(/^(?:faltan?|necesitamos|necesito|quedan?|hay|son|tengo|tenemos|confirmo) /, '');
  if (
    /^(?:much[oa]s|poc[oa]s|vari[oa]s|algun[oa]s|mas|menos|un par|bastantes|material|la mitad|nada)[.!?]*$/.test(count)
  )
    return true;
  if (/^(?:\d+(?:[.,]\d+)?)(?: (?:o|u|a|y) \d+)?[.!?]*$/.test(count)) return true;
  const match = count.match(
    /^(?:unas? |unos? |entre )?\d+(?:[.,]\d+)?(?: (?:o|u|a|y) \d+)?\s*([a-z]+[²³23]?)(?:[.!?]|$| (?:aprox|para|en|pero|mas|menos|creo|de la partida)\b)/,
  );
  return (
    !!match &&
    (sameUnit(match[1], unit) || /^(?:unidad(?:es)?|cajas?|sacos?|piezas?|kg|kilos?|m[²³23]?)$/.test(match[1]))
  );
}

function warehouseCount(text: string, c: Pick<Need, 'material' | 'unit'>) {
  const value = text.replace(/^simulacion\. /, '').replace(/^(?:confirmo )?stock fisico de /, '')
    .replace(/^(?:(?:hay|son|tenemos|tengo) )?(?:las|los) (?=\d)/, '');
  const found = value.match(confirmation);
  if (
    !found ||
    (found[2] &&
      !sameUnit(found[2], c.unit) &&
      !/^disponibles?$/.test(found[2]) &&
      !(sameUnit('unidad', c.unit) && mentionsMaterial(found[2], c.material)))
  )
    return;
  if (!found[2] && !sameUnit('unidad', c.unit)) return;
  return Number(found[1].replace(',', '.'));
}

export function crewDecision(role: CrewRole, c: Need, codes: string[], steps: Evidence[], now: Date): Reply {
  const field = role === 'FIELD_WORKER';
  const stages = questionStages[role];
  const turns = stages.map((stage) => steps.find((s) => s.stage === stage)).filter((s): s is Evidence => !!s);
  const report = turns.at(-1);
  const who = field ? 'terreno' : 'bodega';
  const subject = field ? 'falta en terreno' : 'hay disponible en bodega';
  const amount = (n: number) => n + ' ' + unitLabel(n, c.unit);
  const question = '¿Qué cantidad de ' + c.material + ' ' + subject + '?';
  if (!report) return { kind: 'ask', stage: role, detail: question };
  if (!report.evidence)
    return report.deadline && report.deadline <= now
      ? { kind: 'review', unresolved: true, detail: 'Sin confirmación de ' + who + ' dentro del plazo hábil.' }
      : { kind: 'wait' };
  const ask = (detail: string): Reply =>
    turns.length < stages.length
      ? { kind: 'ask', stage: stages[turns.length], detail }
      : {
          kind: 'review',
          unresolved: true,
          detail: 'No se pudo confirmar la cantidad de ' + c.material + ' con ' + who + '. Revisar con jefatura.',
        };
  const previous = clean(turns.at(-2)?.evidence || '').replace(affirmativePrefix, '');
  let text = clean(report.evidence).replace(affirmativePrefix, '');
  const previousCount = field
    ? previous.match(numberOnly)?.[1]
    : turns.length === 2
      ? warehouseCount(previous, c)
      : undefined;
  if (yes.test(text) && previousCount != null) text = amount(Number(String(previousCount).replace(',', '.')));
  if (!field && /^(?:no (?:hay|queda) nada|sin stock|no tenemos stock)[.!]*$/.test(text)) text = amount(0);
  if (!field && turns.length === 1 && describesAvailability(text))
    return ask('Para comprobarlo, ¿qué cantidad de ' + c.material +
      ' hay físicamente en bodega? Indícame el número y la unidad.');
  if (
    field &&
    /^(?:ya )?(?:no falta nada|no necesitamos (?:nada|mas)(?: material)?|ya tenemos todo|ya llego todo)[.!]*$/.test(
      text,
    )
  )
    return { kind: 'review', detail: 'Terreno indica que no falta material. Confirma la demanda vigente.' };
  if (!field && damage.test(text))
    return {
      kind: 'review',
      detail:
        'Bodega menciona una posible rotura. Verifica cuántas unidades se pueden usar antes de pedir un despacho.',
    };
  if (!field && guide.test(text) && !unsure.test(text))
    return {
      kind: 'review',
      guide: 'Registra la guía pendiente de ' + c.material + ' en Bodega para revisar el saldo antes del despacho.',
      detail: 'Bodega informa una posible guía pendiente. Verifica existencias en la aplicación.',
    };
  if (!unsure.test(text)) {
    const reported = readQuantity(text, c.unit);
    if (reported && !reported.comparable)
      return { kind: 'review', detail: 'Cantidad informada por ' + who + ' · ' + describeQuantity(text, c.unit) + '.' };
    if (field) {
      const result = assessField(
        text.replace(/^(?:en terreno|en obra)[, ]+/, '').replace(/^son /, ''),
        c.material,
        codes,
        c.remaining,
        c.unit,
      );
      if (result === 'confirmed') return { kind: 'confirmed' };
      if (result === 'changed')
        return {
          kind: 'review',
          detail: 'Terreno indica que cambió la necesidad. Verificar antes de contactar al proveedor.',
        };
      const bare = text.match(numberOnly);
      if (bare) {
        const quantity = Number(bare[1].replace(',', '.'));
        return ask(
          '¿Confirmas que ' +
            (quantity === 1 ? 'falta ' : 'faltan ') +
            amount(quantity) +
            ' de ' +
            c.material +
            ' en terreno?',
        );
      }
    } else {
      const n = warehouseCount(text, c);
      if (n === c.available) return { kind: 'confirmed' };
      if (n != null) {
        if (turns.length === 1)
          return ask(
            'El registro indica ' +
              amount(c.available) +
              '. ¿Confirmas que hay ' +
              amount(n) +
              ' de ' +
              c.material +
              ' disponibles físicamente?',
          );
        return {
          kind: 'review',
          warehouseCount: n,
          detail:
            'Bodega informa ' +
            amount(n) +
            ' de ' +
            c.material +
            '. El registro indica ' +
            amount(c.available) +
            '. Revisar la diferencia.',
        };
      }
    }
  }
  if (turns.length === 1) return ask(question + ' Indica una sola cantidad y su unidad.');
  return ask(
    'Me falta confirmar el dato de ' +
      who +
      '. ' +
      question +
      ' Puedes responder con un número y la unidad (' +
      c.unit +
      ').',
  );
}
