import type { PlanningConstraint, SupplyCase } from '@destraba/database';
import type { PreventiveAlert } from '../planning/weekly-planning.service';
import { unitLabel, type Role } from './supply-policy';

const line = (s: string) => s.replace(/[\r\n*]+/g, ' ').trim();
const amount = (n: number, unit: string) => n.toLocaleString('es-CL', {maximumFractionDigits: 6}) + ' ' + unitLabel(n,unit);
const date = (s: string) => s.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');

function figures(material: string, unit: string, required: number | null, stock: number, shortage: number) {
  return [
    '• *Material* · ' + line(material),
    required == null ? '' : '• *Plan* · ' + amount(required,unit),
    '• *En bodega* · ' + amount(stock,unit),
    '• *Por cubrir* · ' + amount(shortage,unit),
  ].filter(Boolean).join('\n');
}

export function weeklyAlertMessage(a: PreventiveAlert) {
  // This header also identifies system alerts to the inbound signal filters.
  return [
    '⚠️ *Alerta Preventiva Destraba · ' + line(a.projectName) + '*',
    'Plan semanal v' + a.planVersionNumber + ' · Falta material para esta partida',
    '',
    '📋 *' + line(a.wbsCode) + ' · ' + line(a.taskName) + '*',
    'Inicio previsto · ' + date(a.plannedStart),
    figures(a.materialName,a.unit,a.requiredQty,a.availableQty,a.shortageQty),
    '',
    '🚚 *ERP* · ' + line(a.erpCheck.summary),
    '',
    '👉 Revisa el stock físico y confirma si el material llegará antes del inicio.',
  ].join('\n');
}

type Row = Pick<PlanningConstraint,'taskName'|'wbsCode'|'requiredQty'|'erpSummary'>;
type Need = Pick<SupplyCase,'material'|'unit'|'available'|'remaining'>;
export function supplyMessage(c: Need, rows: Row[], project: string, name: string, role: Role,
  stage: string, body: string, trial: boolean | 'live-demo') {
  const heading = stage === 'FIELD_CLOSED' ? '✅ Recepción verificada'
    : role === 'FIELD_WORKER' ? '🏗️ Consulta a terreno'
    : role === 'WAREHOUSE_KEEPER' ? '📦 Revisión de bodega'
    : role === 'SUPPLIER' ? '🚚 Entrega a obra'
    : stage === 'REPORT_REVIEW' ? '⚠️ Alerta de abastecimiento' : '📋 Seguimiento de entrega';
  const greeting = '👋 Hola ' + line(name) + ', soy el asistente de Dextraba.' +
    (trial === true ? ' Prueba de coordinación, sin pedido real.' : '');
  if (stage.startsWith('CHIEF_') && !stage.endsWith('_ACK'))
    return greeting + '\n\n*📋 Decisión de jefatura · ' + line(project) + '*\n\n' + body;
  // Both pilots identify the assistant on every turn, including short receipts.
  if (stage.endsWith('_ACK') || stage.endsWith('_UNRESOLVED') || stage.includes('_CLARIFY')) {
    const intro = trial ? greeting + '\n\n' : '';
    return intro + '*' + line(project) + '*\n' + (stage.includes('_CLARIFY') ? '💬 ' : '') + body;
  }
  const header = greeting + '\n\n*' + heading + ' · ' + line(project) + '*';
  if (role === 'SUPPLIER' || stage === 'FIELD_CLOSED' || stage === 'WAREHOUSE_GUIDE' ||
      !['FIELD_WORKER','WAREHOUSE_KEEPER','REPORT_REVIEW'].includes(stage)) return header + '\n\n' + body;
  const parts = rows.slice(0,3).map(r=>'• *Partida* · ' + line(r.wbsCode) + ' · ' + line(r.taskName));
  if (rows.length > 3) parts.push('• Otras partidas · ' + (rows.length - 3));
  const need = rows.length && rows.every(r=>r.requiredQty != null) ? rows.reduce((n,r)=>n+r.requiredQty!,0) : null;
  const ask = role === 'FIELD_WORKER' ? '💬 ¿Cuánto falta en terreno? Si cambió la necesidad, cuéntame qué necesitan ahora.'
    : role === 'WAREHOUSE_KEEPER' ? '💬 ¿Cuánto material hay disponible físicamente? Avísame si queda alguna guía por ingresar.'
    : '👉 ' + body;
  return [header, ...parts, figures(c.material,c.unit,need,c.available,c.remaining),
    role === 'SITE_CHIEF' && rows[0]?.erpSummary ? '\n🚚 *ERP* · ' + line(rows[0].erpSummary) : '',
    '\n' + ask].filter(Boolean).join('\n');
}
