import type { ActionItem, SupplyCase, SupplyStep } from '@destraba/database';
import { assessField, sameUnit, stockReply, unitLabel, type Proposal } from './supply-policy';
import { normalized } from '../common/normalized';

type Evidence = Pick<SupplyStep, 'stage' | 'deadline' | 'evidence'>;
type Need = Pick<SupplyCase, 'title' | 'material' | 'remaining' | 'available' | 'unit'>;
type Reply =
  | { kind: 'wait' | 'confirmed' }
  | { kind: 'review'; detail: string; guide?: string }
  | { kind: 'ask'; stage: string; detail: string };

function waiting(step: Evidence, role: string, now: Date): Reply {
  return step.deadline && step.deadline <= now
    ? { kind: 'review', detail: 'Sin confirmación de ' + role + ' dentro del plazo hábil.' }
    : { kind: 'wait' };
}

// Agents return decisions only. The coordinator checks authorization, hours,
// stock and the one-shot reservation before performing any external action.
export function fieldAgent(c: Need, codes: string[], steps: Evidence[], now: Date): Reply {
  const clarification = steps.find((s) => s.stage === 'FIELD_CLARIFY');
  const report = clarification ?? steps.find((s) => s.stage === 'FIELD_WORKER');
  const site = codes.join(' / ') || c.title;
  if (!report)
    return {
      kind: 'ask',
      stage: 'FIELD_WORKER',
      detail:
        '¿Qué falta en ' +
        site +
        ' y cuánto necesitan? El plan indica ' +
        c.remaining +
        ' ' +
        unitLabel(c.remaining, c.unit) +
        ' pendientes de ' +
        c.material +
        '. Cuéntame si cambió la necesidad.',
    };
  if (!report.evidence) return waiting(report, 'terreno', now);
  if (/\b(?:no falta nada|no necesitamos (?:nada|m[aá]s)|ya tenemos todo)\b/i.test(report.evidence))
    return { kind: 'review', detail: 'Terreno indica que no falta material. Confirma la demanda vigente.' };
  const assessment = assessField(report.evidence, c.material, codes, c.remaining, c.unit);
  if (assessment === 'changed')
    return {
      kind: 'review',
      detail: 'Terreno indica que cambió la necesidad. Verificar antes de contactar al proveedor.',
    };
  if (assessment === 'confirmed') return { kind: 'confirmed' };
  if (!clarification)
    return {
      kind: 'ask',
      stage: 'FIELD_CLARIFY',
      detail: 'En ' + site + ', ¿cuánto falta de ' + c.material + '? Indica la cantidad y su unidad.',
    };
  return { kind: 'review', detail: 'Terreno no pudo vincular el reporte con una partida y material únicos.' };
}

export function warehouseAgent(c: Need, steps: Evidence[], now: Date): Reply {
  const report = steps.find((s) => s.stage === 'WAREHOUSE_KEEPER');
  if (!report)
    return {
      kind: 'ask',
      stage: 'WAREHOUSE_KEEPER',
      detail:
        '¿Cuánto stock físico de ' +
        c.material +
        ' hay disponible? El registro indica ' +
        c.available +
        ' ' +
        unitLabel(c.available, c.unit) +
        '. Confirma la cantidad o indica si hay alguna guía sin ingresar.',
    };
  if (!report.evidence) return waiting(report, 'bodega', now);
  if (/\b(?:se rompio|se rompieron|quebrad[oa]s?|rot[oa]s?|danad[oa]s?)\b/.test(normalized(report.evidence)))
    return { kind: 'review', detail: 'Bodega menciona una posible rotura. Verifica cuántas unidades se pueden usar antes de pedir un despacho.' };
  if (stockReply(report.evidence, c.available, c.unit) === 'confirmed') return { kind: 'confirmed' };
  const guide =
    /gu[ií]a|ingres/i.test(report.evidence) && !steps.some((s) => s.stage === 'WAREHOUSE_GUIDE')
      ? 'Registra la guía pendiente de ' + c.material + ' en Bodega para revisar el saldo antes del despacho.'
      : undefined;
  return {
    kind: 'review',
    guide,
    detail: 'Bodega informa un saldo distinto o una guía pendiente. Verifica existencias en la aplicación.',
  };
}

export function procurementAgent(c: Need, outcome: { achieved: boolean; extractedData: Record<string, string> }) {
  const e = outcome.extractedData;
  const qty = Number((e.cantidad_confirmada || '').split(/\s/)[0].replaceAll('.', '').replace(',', '.'));
  if (
    !outcome.achieved ||
    !(qty > 0 && qty <= c.remaining) ||
    !sameUnit(e.unidad || '', c.unit) ||
    !e.fecha_despacho_iso ||
    !e.franja_horaria ||
    !e.compromiso ||
    !e.tipo_entrega
  )
    return {
      detail: 'Respuesta sin compromiso comprobable de cantidad, unidad, fecha y horario. Validar con Adquisiciones.',
    };
  const proposal: Proposal = {
    promisedDate: e.fecha_despacho_iso,
    quantity: e.cantidad_confirmada,
    time: e.franja_horaria,
    evidence: e.compromiso,
    type: e.tipo_entrega,
  };
  const rest = Number((c.remaining - qty).toFixed(3));
  const detail =
    'Propuesta de ' +
    proposal.type +
    ' de ' +
    proposal.quantity +
    ' para el ' +
    proposal.promisedDate +
    ' en horario ' +
    proposal.time +
    (rest > 0 ? '. Sin compromiso para ' + rest + ' ' + unitLabel(rest, c.unit) : '') +
    '. Pendiente de validación por Adquisiciones.';
  return { detail, proposal };
}

type Task = Pick<ActionItem, 'status' | 'commitment' | 'promisedDate' | 'dueDate'>;
type Delivery =
  { kind: 'wait' } | { kind: 'track'; detail: string } | { kind: 'notify'; stage: string; detail: string };
export function deliveryAgent(
  c: Pick<SupplyCase, 'stage' | 'title' | 'remaining' | 'unit'>,
  tasks: Task[],
  orderDate: Date | null,
  today: string,
  reserved: string[],
): Delivery {
  if (c.remaining <= 0) return { kind: 'wait' };
  const deadlines = tasks
    .filter((t) => t.status === 'PENDING')
    .map((t) =>
      t.commitment && t.promisedDate
        ? { type: 'OVERDUE', date: t.promisedDate }
        : { type: 'TASK_DUE', date: t.dueDate },
    );
  if (orderDate) deadlines.push({ type: 'OVERDUE', date: orderDate.toISOString().slice(0, 10) });
  deadlines.sort((a, b) => a.date.localeCompare(b.date));
  const agreement = deadlines.find((d) => d.type === 'OVERDUE');
  if (c.stage === 'VALIDATE_COMMITMENT' && agreement)
    return {
      kind: 'track',
      detail: 'Compromiso registrado para el ' + agreement.date + '. Cotejar recepción con bodega.',
    };
  for (const { date, type } of deadlines) {
    const stage = type + '_' + date;
    if (date >= today || reserved.includes(stage)) continue;
    const pending = ' Faltan ' + c.remaining + ' ' + unitLabel(c.remaining, c.unit) + '. ';
    const detail =
      type === 'OVERDUE'
        ? 'Venció el compromiso del ' +
          date +
          '.' +
          pending +
          'Revisa las guías con bodega y acuerda una nueva fecha con Adquisiciones.'
        : 'Venció la tarea de Adquisiciones el ' + date + '.' + pending + 'Solicita el respaldo de entrega.';
    return { kind: 'notify', stage, detail: c.title + '. ' + detail };
  }
  return { kind: 'wait' };
}
