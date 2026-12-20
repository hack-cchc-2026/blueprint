import { crewDecision } from './supply-dialogue';
import type { ActionItem, SupplyCase, SupplyStep } from '@destraba/database';
import { sameUnit, unitLabel, type Proposal } from './supply-policy';

type Evidence = Pick<SupplyStep, 'stage' | 'deadline' | 'evidence'>;
type Need = Pick<SupplyCase, 'title' | 'material' | 'remaining' | 'available' | 'unit'>;
export function fieldAgent(c: Need, codes: string[], steps: Evidence[], now: Date) {
  return crewDecision('FIELD_WORKER', c, codes, steps, now);
}

export function warehouseAgent(c: Need, steps: Evidence[], now: Date) {
  return crewDecision('WAREHOUSE_KEEPER', c, [], steps, now);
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
