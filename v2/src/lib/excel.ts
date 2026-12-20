import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { inferExcelMappingWithAI, type ExcelColumnMapping } from './excel-normalizer';
import type { ExecutionMode, GanttTask } from './types';

function normKey(k: string): string {
  return k
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function getCol(row: Record<string, unknown>, candidates: Array<string | null | undefined>): unknown {
  const entries = Object.entries(row);
  for (const cand of candidates) {
    if (!cand) continue;
    const nc = normKey(cand);
    const found = entries.find(([k]) => normKey(k) === nc);
    if (found && found[1] !== undefined && found[1] !== null && String(found[1]).trim() !== '') {
      return found[1];
    }
  }
  return undefined;
}

function parseExcelDate(val: unknown, fallback: string): string {
  if (typeof val === 'number' && val > 20000) {
    const d = XLSX.SSF.parse_date_code(Math.floor(val));
    if (d && d.y && d.m && d.d) {
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
  }
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return fallback;
}

function parseBool(val: unknown): boolean {
  const s = String(val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return s === 'si' || s === 'yes' || s === 'true' || s === '1' || s === 'x';
}

function extractRowsWithMapping(
  wb: XLSX.WorkBook,
  mapping: ExcelColumnMapping | null,
): Record<string, unknown>[] {
  const sheetName =
    mapping?.sheetName && wb.Sheets[mapping.sheetName]
      ? mapping.sheetName
      : wb.SheetNames.find((n) =>
          /baseline|schedule|gantt|planific|lookahead|cronograma|programa/i.test(n),
        ) || wb.SheetNames[0];

  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (matrix.length === 0) return [];

  let headerRowIdx = mapping?.headerRowIndex ?? 0;
  if (!mapping) {
    const headerKeywords = new Set([
      'partida',
      'nombre',
      'actividad',
      'tarea',
      'name',
      'task',
      'wbs',
      'codigo',
      'code',
      'semana',
      'week',
      'baselinestart',
      'inicio',
      'fechainicio',
    ]);
    let bestMatches = 0;
    for (let r = 0; r < Math.min(8, matrix.length); r++) {
      const row = matrix[r] || [];
      let matches = 0;
      for (const cell of row) {
        if (headerKeywords.has(normKey(String(cell || '')))) matches++;
      }
      if (matches > bestMatches) {
        bestMatches = matches;
        headerRowIdx = r;
      }
    }
  }

  const headers = (matrix[headerRowIdx] || []).map((h, idx) => {
    const clean = String(h || '').trim();
    return clean || `Col${idx}`;
  });

  const out: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = matrix[r] || [];
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const v = row[c];
      if (v !== '' && v !== null && v !== undefined) hasValue = true;
      obj[headers[c]] = v;
    }
    if (hasValue) out.push(obj);
  }
  return out;
}

export function saveUploadedExcel(buffer: Buffer, originalName: string, prefix: string): string {
  const dir = path.join(process.cwd(), 'data', 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fullPath = path.join(dir, `${prefix}-${Date.now()}-${safeName}`);
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

export async function parseGanttWorkbookNormalized(buffer: Buffer): Promise<{
  tasks: GanttTask[];
  normalizationNote: string;
  usedAi: boolean;
}> {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const aiMap = await inferExcelMappingWithAI(wb, 'gantt');
  const rows = extractRowsWithMapping(wb, aiMap);
  const cols = aiMap?.columns;

  const tasks: GanttTask[] = [];
  let currentPhase = 'General';

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = String(
      getCol(row, [cols?.title, 'Partida', 'Nombre', 'Actividad', 'Tarea', 'Task', 'Name']) || '',
    ).trim();
    if (!name) continue;

    const code = String(
      getCol(row, [cols?.code, 'WBS', 'Codigo', 'Code', 'ID', 'Item']) || `G-${i + 1}`,
    ).trim();
    const resourceVal = String(
      getCol(row, [cols?.resourceOrMode, 'ResourceDemand', 'Recursos', 'Resource']) || '',
    ).trim();

    if (code.includes('.') && code.split('.').length === 2 && !resourceVal) {
      currentPhase = name;
    }

    const phase = String(
      getCol(row, [cols?.phase, 'Fase', 'Etapa', 'Phase', 'Capitulo']) || currentPhase,
    ).trim();
    const zone = String(
      getCol(row, [cols?.zone, 'Zona', 'Sector', 'Piso', 'Zone']) ||
        (resourceVal ? `Recurso: ${resourceVal}` : 'Obra General'),
    ).trim();
    const startDate = parseExcelDate(
      getCol(row, [cols?.startDate, 'Inicio', 'FechaInicio', 'BaselineStart', 'Start', 'StartDate']),
      '2026-12-21',
    );
    const endDate = parseExcelDate(
      getCol(row, [cols?.endDate, 'Termino', 'Fin', 'FechaFin', 'BaselineEnd', 'End', 'Finish']),
      startDate,
    );
    const progressRaw = Number(
      getCol(row, [cols?.progress, 'Avance', 'Progreso', 'Progress', 'PercentageCompleted']) ?? 0,
    );
    const progress = Number.isFinite(progressRaw) ? Math.max(0, Math.min(100, progressRaw)) : 0;
    const isCriticalPath = parseBool(
      getCol(row, [cols?.critical, 'RutaCritica', 'Critica', 'Critical', 'CriticalPath']),
    );

    tasks.push({
      id: `gantt-${code.toLowerCase().replace(/[^a-z0-9]/g, '')}-${i}`,
      code,
      name,
      phase,
      zone,
      startDate,
      endDate,
      progress,
      status: progress >= 100 ? 'completed' : progress > 0 ? 'in_progress' : 'planned',
      isCriticalPath,
    });
  }

  return {
    tasks,
    normalizationNote:
      aiMap?.confidenceNote ||
      `Normalizado automáticamente (${tasks.length} partidas desde "${wb.SheetNames[0]}").`,
    usedAi: Boolean(aiMap?.usedAi),
  };
}

export interface ParsedLookaheadRow {
  week: number;
  ganttCode?: string;
  title: string;
  zone: string;
  plannedDate: string;
  quantityNote?: string;
  executionMode: ExecutionMode;
  responsibleName?: string;
  isCriticalPath: boolean;
}

export async function parseLookaheadWorkbookNormalized(buffer: Buffer): Promise<{
  rows: ParsedLookaheadRow[];
  normalizationNote: string;
  usedAi: boolean;
}> {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const aiMap = await inferExcelMappingWithAI(wb, 'lookahead');
  const rawRows = extractRowsWithMapping(wb, aiMap);
  const cols = aiMap?.columns;

  const filterCol = aiMap?.skipSummaryRowsWithout || null;
  const hasResourceCol =
    Boolean(filterCol) || rawRows.some((r) => Boolean(getCol(r, ['ResourceDemand', 'Resource'])));

  const prelim: Array<{
    explicitWeek?: number;
    ganttCode?: string;
    title: string;
    zone: string;
    plannedDate: string;
    quantityNote?: string;
    executionMode: ExecutionMode;
    responsibleName?: string;
    isCriticalPath: boolean;
  }> = [];

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const title = String(
      getCol(row, [cols?.title, 'Partida', 'Tarea', 'Actividad', 'Nombre', 'Title', 'Task', 'Name']) || '',
    ).trim();
    if (!title) continue;

    const filterVal = filterCol ? getCol(row, [filterCol]) : getCol(row, ['ResourceDemand', 'Resource']);
    if (hasResourceCol && !filterVal) continue;

    const explicitWeekCol = getCol(row, [cols?.week, 'Semana', 'Week', 'Sem']);
    const weekNum = explicitWeekCol !== undefined ? Number(explicitWeekCol) : NaN;
    const explicitWeek = Number.isFinite(weekNum) && weekNum >= 1 ? Math.round(weekNum) : undefined;

    const ganttCodeVal = getCol(row, [cols?.code, 'CodigoGantt', 'Gantt', 'WBS', 'Codigo', 'Code', 'ID']);
    const ganttCode = ganttCodeVal ? String(ganttCodeVal).trim() : undefined;

    const resourceOrModeVal = String(
      getCol(row, [cols?.resourceOrMode, 'Modalidad', 'Ejecucion', 'Tipo', 'ResourceDemand', 'Resource']) || '',
    ).trim();

    const zone = String(
      getCol(row, [cols?.zone, 'Zona', 'Sector', 'Piso', 'Zone']) ||
        (resourceOrModeVal ? `Cuadrilla: ${resourceOrModeVal}` : 'Obra General'),
    ).trim();

    const plannedDate = parseExcelDate(
      getCol(row, [cols?.startDate, 'FechaInicio', 'BaselineStart', 'Fecha', 'Inicio', 'Start', 'Date']),
      '2026-12-21',
    );
    const qtyVal = getCol(row, [cols?.quantity, 'Cantidad', 'Cubicacion', 'Metros', 'Qty', 'Duration']);
    const quantityNote = qtyVal ? String(qtyVal).trim() : undefined;

    const executionMode: ExecutionMode = resourceOrModeVal.toLowerCase().includes('sub')
      ? 'subcontrato'
      : 'casa';

    const respVal = getCol(row, [cols?.responsible, 'Responsable', 'Maestro', 'Encargado', 'Contact']);
    const responsibleName = respVal ? String(respVal).trim() : undefined;

    const isCriticalPath = parseBool(
      getCol(row, [cols?.critical, 'RutaCritica', 'Critica', 'Critical']),
    );

    prelim.push({
      explicitWeek,
      ganttCode,
      title,
      zone,
      plannedDate,
      quantityNote,
      executionMode,
      responsibleName,
      isCriticalPath,
    });
  }

  let minDateMs = Infinity;
  for (const item of prelim) {
    const ms = Date.parse(item.plannedDate);
    if (Number.isFinite(ms) && ms < minDateMs) minDateMs = ms;
  }

  const rows: ParsedLookaheadRow[] = prelim.map((item) => {
    let week = item.explicitWeek;
    if (!week) {
      const ms = Date.parse(item.plannedDate);
      if (Number.isFinite(ms) && Number.isFinite(minDateMs)) {
        week = Math.max(1, Math.floor((ms - minDateMs) / (7 * 86400 * 1000)) + 1);
      } else {
        week = 1;
      }
    }
    return {
      week,
      ganttCode: item.ganttCode,
      title: item.title,
      zone: item.zone,
      plannedDate: item.plannedDate,
      quantityNote: item.quantityNote,
      executionMode: item.executionMode,
      responsibleName: item.responsibleName,
      isCriticalPath: item.isCriticalPath,
    };
  });

  return {
    rows,
    normalizationNote:
      aiMap?.confidenceNote ||
      `Normalizado automáticamente (${rows.length} actividades detectadas).`,
    usedAi: Boolean(aiMap?.usedAi),
  };
}
