import { BadRequestException } from '@nestjs/common';
import { Prisma, type ResourceItem } from '@destraba/database';
import { LocalDateSchema } from '@destraba/shared/dist/planning/calendar';
import * as XLSX from 'xlsx';
import { normalized } from '../common/normalized';

export interface WeeklyPlanRow {
  wbsCode: string;
  ganttRef?: string;
  taskName: string;
  plannedStart: string;
  plannedEnd: string;
  durationDays: number;
  materialName?: string;
  sku?: string;
  requiredQty: number;
  unit: string;
  owner?: string;
  programType?: string;
  status?: string;
  restrictionText?: string;
  critical?: boolean;
  slipDays?: number;
  shift?: string;
  front?: string;
}

function header(value: string) {
  return normalized(value).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function localDate(raw: string, line: number) {
  const us = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  const date = us
    ? [us[3].length === 2 ? '20' + us[3] : us[3], us[1].padStart(2, '0'), us[2].padStart(2, '0')].join('-')
    : raw;
  if (!LocalDateSchema.safeParse(date).success) {
    throw new BadRequestException(`Fila ${line}. Usa una fecha válida en formato AAAA-MM-DD.`);
  }
  return date;
}

export function readRows(buffer: Buffer, filename: string) {
  try {
    // CSV must stay text. SheetJS otherwise guesses dates and numbers, changing WBS 001 to 1.
    const csv = /\.csv$/i.test(filename);
    const workbook = csv
      ? XLSX.read(new TextDecoder('utf-8', { fatal: true }).decode(buffer), { type: 'string', raw: true })
      : XLSX.read(buffer, { type: 'buffer', cellNF: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet?.['!ref']) return [];
    if (!csv) {
      // Excel stores civil dates as serials. A local display style such as dd/mm/yyyy
      // or #,##0.00 must not change the date or quantity. Retain formatted WBS codes.
      const first = XLSX.utils.decode_range(sheet['!ref']).s.r;
      const numbers = new Set(['cantidad_requerida', 'cantidad', 'qty', 'duracion', 'dias', 'duration', 'atraso_dias', 'slip_days']);
      for (const address of Object.keys(sheet)) {
        const cell = sheet[address];
        if (cell.t !== 'n') continue;
        const { c } = XLSX.utils.decode_cell(address);
        const field = header(String(sheet[XLSX.utils.encode_cell({ r: first, c })]?.v ?? ''));
        if (numbers.has(field)) cell.w = String(cell.v);
        else if (cell.z && XLSX.SSF.is_date(cell.z)) {
          cell.w = XLSX.SSF.format('yyyy-mm-dd', cell.v, { date1904: workbook.Workbook?.WBProps?.date1904 });
        }
      }
    }
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '', raw: false, dateNF: 'yyyy-mm-dd',
    });
  } catch {
    throw new BadRequestException('No se pudo leer el archivo. Adjunta un libro de Excel o un CSV en UTF-8.');
  }
}

export function parseWeeklyPlan(buffer: Buffer, filename: string): WeeklyPlanRow[] {
  const rawRows = readRows(buffer, filename);
  const seen = new Set<string>();
  const rows: WeeklyPlanRow[] = [];
  for (const raw of rawRows) {
    const line = Number(raw.__rowNum__) + 1;
    const fields: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(raw)) {
      fields[header(k)] = String(v ?? '').trim();
    }
    if (!Object.values(fields).some(Boolean)) continue;
    const wbsCode = fields.wbs || fields.task_id || fields.codigo || fields.item || fields.id || `S-${line - 1}`;
    if (seen.has(wbsCode)) throw new BadRequestException(`Fila ${line}. WBS repetida: ${wbsCode}.`);
    seen.add(wbsCode);

    const taskName = fields.partida || fields.description || fields.tarea || fields.actividad || fields.nombre;
    if (!taskName) throw new BadRequestException(`Fila ${line}. Falta el nombre de la partida.`);
    const programType = fields.program_type || undefined;
    const start = fields.fecha_inicio || fields.date || fields.inicio || fields.start;
    // HABER rows in Last Planner are unscheduled reserves. Preserve their missing date.
    const plannedStart = start ? localDate(start, line) : '';
    if (!plannedStart && programType?.toUpperCase() !== 'HABER' &&
        ['fecha_inicio', 'date', 'inicio', 'start'].some(k => k in fields)) {
      throw new BadRequestException(`Fila ${line}. Falta la fecha de inicio.`);
    }
    const end = fields.fecha_fin || fields.fin || fields.termino || fields.end;
    const plannedEnd = end ? localDate(end, line) : plannedStart;
    if (plannedEnd < plannedStart) throw new BadRequestException(`Fila ${line}. El fin es anterior al inicio.`);
    const durationDays = Number(fields.duracion || fields.dias || fields.duration || 1);
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 2147483647) {
      throw new BadRequestException(`Fila ${line}. Usa una duración válida en días completos.`);
    }

    const restrictionText = [fields.restriction_1, fields.restriction_2].filter(Boolean).join(' · ');
    let materialName = fields.material || fields.recurso || fields.insumo || fields.sku;
    let quantity = fields.cantidad_requerida || fields.cantidad || fields.qty || '0';
    let unit = fields.unidad || fields.unit || '';
    // Last Planner can express demand as "OC y despacho 4.200 kg fierro".
    if (!materialName && restrictionText) {
      const match = restrictionText.match(
        /(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(kg|ton|m3|m2|un|unidad|unidades|lt|litros)\s+([a-zA-ZáéíóúñÁÉÍÓÚÑ0-9\- ]+)/i,
      );
      if (match) {
        quantity = match[1].replace(/\./g, '');
        unit = match[2].toLowerCase();
        materialName = match[3].trim();
      }
    }
    const requiredQty = Number(quantity.replace(',', '.'));
    if (!/^\d+(?:[.,]\d+)?$/.test(quantity) || !Number.isFinite(requiredQty) || (requiredQty > 0 && !materialName)) {
      throw new BadRequestException(`Fila ${line}. Revisa el material y la cantidad requerida.`);
    }

    const delay = fields.atraso_dias || fields.slip_days;
    if (delay && (!/^\d+$/.test(delay) || Number(delay) > 365)) {
      throw new BadRequestException(`Fila ${line}. Indica un atraso en días enteros de 0 a 365 o deja el dato pendiente.`);
    }
    rows.push({
      slipDays: delay ? Number(delay) : undefined,
      shift: fields.turno || fields.time_slot || undefined,
      front: fields.frente || fields.zona || fields.sector || undefined,
      wbsCode, ganttRef: fields.gantt_ref || undefined, taskName, plannedStart, plannedEnd, durationDays,
      materialName: materialName || undefined, sku: fields.sku || undefined, requiredQty, unit, programType,
      owner: fields.responsable || fields.crew_id || fields.cargo || fields.owner || undefined,
      status: fields.status || undefined, restrictionText: restrictionText || undefined,
      critical: fields.critical ? ['true', '1'].includes(fields.critical.toLowerCase()) : undefined,
    });
  }
  if (!rows.length) throw new BadRequestException('El archivo está vacío. Incluye al menos una partida semanal.');
  return rows;
}

type Resource<Order> = Pick<ResourceItem, 'id' | 'sku' | 'name' | 'unit'> & {
  stocks: { availableQty: number }[];
  purchaseOrders: Order[];
};

function canonicalUnit(unit: string) {
  const u = normalized(unit);
  if (['kg', 'kgs', 'kilogramo', 'kilogramos'].includes(u)) return 'kg';
  if (['t', 'ton', 'tonelada', 'toneladas'].includes(u)) return 'ton';
  if (['un', 'ud', 'uds', 'unidad', 'unidades'].includes(u)) return 'unidad';
  if (['lt', 'l', 'litro', 'litros'].includes(u)) return 'l';
  return u;
}

function demand(row: WeeklyPlanRow, targetUnit: string) {
  const from = canonicalUnit(row.unit);
  const to = canonicalUnit(targetUnit);
  const quantity = new Prisma.Decimal(row.requiredQty);
  if (from === to) return quantity;
  if (from === 'ton' && to === 'kg') return quantity.times(1000);
  if (from === 'kg' && to === 'ton') return quantity.div(1000);
  throw new BadRequestException(`WBS ${row.wbsCode}. La unidad ${row.unit} no coincide con bodega (${targetUnit}).`);
}

// Each upload models one week, without mutating ERP stock. Consume the same resource once
// across SKU/name references, earliest scheduled date first, then original file order.
export function weeklyBalances<Order>(
  rows: WeeklyPlanRow[], resources: Resource<Order>[], match: 'partial' | 'exact' = 'partial',
) {
  const remaining = new Map<string, Prisma.Decimal>();
  const balances = [];
  const ordered = [...rows].sort((a, b) => a.plannedStart.localeCompare(b.plannedStart));
  for (const row of ordered) {
    if (row.programType?.toUpperCase() === 'HABER' || ['cumplido', 'completed', 'done'].includes(row.status?.toLowerCase() ?? '')) continue;
    if (!row.materialName || !row.requiredQty || !row.unit) continue;
    const explicitSku = row.sku;
    const needle = normalized(explicitSku || row.materialName);
    const sku = resources.find(r => normalized(r.sku) === needle);
    const exact = explicitSku ? [] : resources.filter(r => normalized(r.name) === needle);
    const matches = sku ? [sku] : explicitSku || exact.length || match === 'exact' ? exact : resources.filter(r =>
      normalized(r.name).includes(needle) || needle.includes(normalized(r.name)));
    if (matches.length > 1) {
      throw new BadRequestException(`WBS ${row.wbsCode}. Hay varios materiales posibles. Usa el SKU de bodega.`);
    }
    const resource = matches[0];
    const unit = resource?.unit ?? row.unit;
    const required = demand(row, unit);
    if (!Number.isFinite(required.toNumber())) throw new BadRequestException(`WBS ${row.wbsCode}. Cantidad fuera de rango.`);
    const available = resource
      ? remaining.get(resource.id) ?? resource.stocks.reduce((sum, s) => sum.plus(s.availableQty), new Prisma.Decimal(0))
      : new Prisma.Decimal(0);
    const balance = available.minus(required);
    if (resource) remaining.set(resource.id, Prisma.Decimal.max(0, balance));
    balances.push({
      row, unit, materialName: resource?.name ?? row.materialName, matchedSku: resource?.sku,
      requiredQty: required.toNumber(), availableQty: available.toNumber(),
      shortageQty: Prisma.Decimal.max(0, balance.negated()).toNumber(),
      openPo: resource?.purchaseOrders[0],
    });
  }
  return balances;
}

export function weeklyShortages<Order>(
  rows: WeeklyPlanRow[], resources: Resource<Order>[], match: 'partial' | 'exact' = 'partial',
) {
  return weeklyBalances(rows, resources, match).filter(entry => entry.shortageQty > 0);
}
