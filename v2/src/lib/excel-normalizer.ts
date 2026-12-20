import OpenAI from 'openai';
import * as XLSX from 'xlsx';
import { logger } from './logger';

export interface ExcelColumnMapping {
  sheetName: string;
  headerRowIndex: number;
  columns: {
    code: string | null;
    title: string | null;
    startDate: string | null;
    endDate: string | null;
    week: string | null;
    zone: string | null;
    phase: string | null;
    quantity: string | null;
    resourceOrMode: string | null;
    responsible: string | null;
    critical: string | null;
    progress: string | null;
  };
  skipSummaryRowsWithout: string | null;
  confidenceNote: string;
  usedAi: boolean;
}

/**
 * Inspects ANY uploaded Excel/CSV workbook (MS Project, Primavera, ProTrack, custom Spanish/English spreadsheets)
 * and uses OpenAI (single fast schema-mapping call) to normalize it into Dextraba's canonical column schema.
 */
export async function inferExcelMappingWithAI(
  wb: XLSX.WorkBook,
  purpose: 'gantt' | 'lookahead',
): Promise<ExcelColumnMapping | null> {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey || apiKey.length < 10) return null;

  try {
    // Build compact sample of up to 4 non-empty sheets (first 10 rows, first 12 columns)
    const sheetPreviews: Array<{ sheet: string; rowCount: number; sample: unknown[][] }> = [];
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
      const nonEmpty = matrix.filter((r) => r.some((c) => String(c || '').trim() !== ''));
      if (nonEmpty.length === 0) continue;
      sheetPreviews.push({
        sheet: name,
        rowCount: nonEmpty.length,
        sample: matrix.slice(0, 10).map((r) => r.slice(0, 12)),
      });
      if (sheetPreviews.length >= 4) break;
    }

    if (sheetPreviews.length === 0) return null;

    const client = new OpenAI({
      apiKey,
      baseURL: process.env.OPENAI_BASE_URL || undefined,
    });

    const completion = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: `Eres el normalizador universal de archivos Excel de construcción de Dextraba.
Tu trabajo es analizar la estructura de CUALQUIER planilla (MS Project, Primavera, ProTrack, Excel casero de obra en español o inglés) y devolver el mapeo exacto hacia el esquema canónico de Dextraba.

Reglas:
1. Elige la hoja ("sheetName") más adecuada para "${purpose === 'gantt' ? 'Carta Gantt maestra' : 'Planificación semanal (Lookahead)'}".
2. Identifica "headerRowIndex" (0-indexed) donde están los nombres reales de las columnas (ignora filas de títulos agrupados arriba).
3. En "columns", coloca el nombre EXACTO del encabezado de esa fila (tal como aparece en la celda) para cada campo canónico, o null si no existe:
   - code: código de partida / WBS / ID
   - title: nombre de actividad / partida / tarea (obligatorio)
   - startDate: fecha de inicio
   - endDate: fecha de término
   - week: número de semana (si existe)
   - zone: zona / piso / sector / ubicación
   - phase: fase / capítulo / etapa
   - quantity: cantidad / cubicación / m² / duración
   - resourceOrMode: modalidad (Por la casa / Subcontratista) o recurso asignado (ej. Resource Demand)
   - responsible: nombre del responsable / maestro / encargado
   - critical: indicador de ruta crítica
   - progress: porcentaje de avance
4. Si la planilla tiene filas resumen de WBS mezcladas con actividades ejecutables y existe una columna que solo se llena en actividades ejecutables (ej. "Resource Demand"), indícala en "skipSummaryRowsWithout" cuando purpose="lookahead"; si no, pon null.
5. Escribe "confidenceNote" en español explicando brevemente qué formato detectaste y cómo se normalizó.

Responde SOLO JSON válido con esta estructura exacta:
{
  "sheetName": "...",
  "headerRowIndex": 0,
  "columns": {
    "code": null, "title": null, "startDate": null, "endDate": null,
    "week": null, "zone": null, "phase": null, "quantity": null,
    "resourceOrMode": null, "responsible": null, "critical": null, "progress": null
  },
  "skipSummaryRowsWithout": null,
  "confidenceNote": "..."
}`,
        },
        {
          role: 'user',
          content: JSON.stringify(sheetPreviews),
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExcelColumnMapping>;
    if (!parsed.sheetName || !wb.Sheets[parsed.sheetName] || !parsed.columns?.title) {
      return null;
    }

    return {
      sheetName: parsed.sheetName,
      headerRowIndex: Number.isFinite(Number(parsed.headerRowIndex))
        ? Number(parsed.headerRowIndex)
        : 0,
      columns: {
        code: parsed.columns.code || null,
        title: parsed.columns.title || null,
        startDate: parsed.columns.startDate || null,
        endDate: parsed.columns.endDate || null,
        week: parsed.columns.week || null,
        zone: parsed.columns.zone || null,
        phase: parsed.columns.phase || null,
        quantity: parsed.columns.quantity || null,
        resourceOrMode: parsed.columns.resourceOrMode || null,
        responsible: parsed.columns.responsible || null,
        critical: parsed.columns.critical || null,
        progress: parsed.columns.progress || null,
      },
      skipSummaryRowsWithout: parsed.skipSummaryRowsWithout || null,
      confidenceNote:
        parsed.confidenceNote ||
        `Normalizado con IA desde hoja "${parsed.sheetName}" (encabezados en fila ${Number(parsed.headerRowIndex || 0) + 1}).`,
      usedAi: true,
    };
  } catch (err) {
    logger.warn('excel.ai_normalizer.fallback', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
