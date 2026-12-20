'use client';

import { useState } from 'react';
import { FileUp, Plus, Trash2, X } from 'lucide-react';
import type { Contact } from '@/lib/types';

interface DraftRow {
  title: string;
  week: 1 | 2 | 3;
  zone: string;
  plannedDate: string;
  ganttCode: string;
  assignedContactId: string;
  executionMode: 'casa' | 'subcontrato';
}

interface UploadPlanModalProps {
  open: boolean;
  contacts: Contact[];
  onClose: () => void;
  onSubmit: (tasks: DraftRow[], replaceExisting: boolean) => Promise<void>;
  busy: boolean;
}

const SAMPLE_ROWS: DraftRow[] = [
  {
    title: 'Instalación de Cerámica — Baño Piso 4',
    week: 1,
    zone: 'Edificio Norte · Baño Piso 4',
    plannedDate: '2026-12-21',
    ganttCode: 'G-14',
    assignedContactId: 'contact-cristopher',
    executionMode: 'casa',
  },
  {
    title: 'Instalación WC y Vanitorio — Baño Piso 4',
    week: 2,
    zone: 'Edificio Norte · Baño Piso 4',
    plannedDate: '2026-12-28',
    ganttCode: 'G-15',
    assignedContactId: 'contact-cristopher',
    executionMode: 'casa',
  },
  {
    title: 'Instalación Grifería, Sifón y Espejo — Baño Piso 4',
    week: 3,
    zone: 'Edificio Norte · Baño Piso 4',
    plannedDate: '2027-01-04',
    ganttCode: 'G-18',
    assignedContactId: 'contact-miguel',
    executionMode: 'subcontrato',
  },
];

export function UploadPlanModal({
  open,
  contacts,
  onClose,
  onSubmit,
  busy,
}: UploadPlanModalProps) {
  const defaultObrero = contacts.find((c) => c.category === 'obrero')?.id || contacts[0]?.id || '';
  const [rows, setRows] = useState<DraftRow[]>([
    {
      title: 'Instalación de Cerámica — Baño Piso 5',
      week: 1,
      zone: 'Edificio Norte · Baño Piso 5',
      plannedDate: '2026-12-22',
      ganttCode: 'G-14',
      assignedContactId: defaultObrero,
      executionMode: 'casa',
    },
  ]);
  const [replaceExisting, setReplaceExisting] = useState(false);

  if (!open) return null;

  function handleCsvFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return;

      const parsed: DraftRow[] = [];
      for (let i = 0; i < lines.length; i++) {
        const cols = lines[i].split(/[;,]/).map((c) => c.trim());
        // Skip header row if detected
        if (i === 0 && cols[0].toLowerCase().includes('tarea')) continue;
        const weekNum = Number(cols[1]);
        parsed.push({
          title: cols[0] || `Actividad ${i + 1}`,
          week: weekNum === 2 ? 2 : weekNum === 3 ? 3 : 1,
          zone: cols[2] || 'Edificio Norte · Baño Piso 4',
          plannedDate: cols[3] || '2026-12-21',
          ganttCode: cols[4] || '',
          assignedContactId: defaultObrero,
          executionMode:
            cols[5]?.toLowerCase().includes('sub') ? 'subcontrato' : 'casa',
        });
      }
      if (parsed.length > 0) setRows(parsed);
    };
    reader.readAsText(file);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#132347]/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-[12px] bg-white border border-[#E2E0D8] shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E0D8] flex items-center justify-between">
          <div>
            <h2 className="text-[16px] font-semibold text-[#17191C]">
              Subir Planificación Semanal (3 Semanas)
            </h2>
            <p className="text-[12.5px] text-[#4B525E]">
              Cada partida se cruzará contra la Carta Gantt y el agente generará su checklist contra
              Cordillera ERP.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[6px] hover:bg-[#FAF9F6] text-[#4B525E] cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-[9px] bg-[#FAF9F6] border border-[#E2E0D8]">
            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[#1C3D8C] cursor-pointer hover:underline">
              <FileUp className="w-4 h-4" />
              Cargar archivo CSV (tarea, semana, zona, fecha, codigo_gantt)
              <input
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleCsvFile(file);
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => setRows(SAMPLE_ROWS)}
              className="text-[12px] font-medium px-2.5 py-1 rounded-[6px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[#17191C] cursor-pointer"
            >
              Cargar ejemplo 3 semanas
            </button>
          </div>

          <div className="space-y-2.5">
            {rows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-[9px] border border-[#E2E0D8] bg-white"
              >
                <input
                  type="text"
                  placeholder="Nombre de actividad (ej. Instalación de Cerámica)"
                  value={row.title}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, title: e.target.value } : r)),
                    )
                  }
                  className="sm:col-span-4 h-8 px-2.5 rounded-[6px] border border-[#E2E0D8] text-[12.5px]"
                />
                <select
                  value={row.week}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) =>
                        i === idx ? { ...r, week: Number(e.target.value) as 1 | 2 | 3 } : r,
                      ),
                    )
                  }
                  className="sm:col-span-2 h-8 px-2 rounded-[6px] border border-[#E2E0D8] text-[12.5px]"
                >
                  <option value={1}>Semana 1</option>
                  <option value={2}>Semana 2</option>
                  <option value={3}>Semana 3</option>
                </select>
                <input
                  type="date"
                  value={row.plannedDate}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, plannedDate: e.target.value } : r)),
                    )
                  }
                  className="sm:col-span-2 h-8 px-2 rounded-[6px] border border-[#E2E0D8] text-[12px]"
                />
                <select
                  value={row.executionMode}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, executionMode: e.target.value as 'casa' | 'subcontrato' }
                          : r,
                      ),
                    )
                  }
                  className="sm:col-span-2 h-8 px-1.5 rounded-[6px] border border-[#E2E0D8] text-[12px]"
                >
                  <option value="casa">Por la casa</option>
                  <option value="subcontrato">Subcontrato</option>
                </select>
                <div className="sm:col-span-2 flex items-center gap-1">
                  <input
                    type="text"
                    placeholder="Gantt (G-14)"
                    value={row.ganttCode}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, ganttCode: e.target.value } : r)),
                      )
                    }
                    className="flex-1 min-w-0 h-8 px-2 rounded-[6px] border border-[#E2E0D8] text-[12px]"
                  />
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-[#B42318] hover:bg-[#FEF3F2] rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() =>
                setRows((prev) => [
                  ...prev,
                  {
                    title: '',
                    week: 1,
                    zone: 'Edificio Norte · Piso 4',
                    plannedDate: '2026-12-22',
                    ganttCode: '',
                    assignedContactId: defaultObrero,
                    executionMode: 'casa',
                  },
                ])
              }
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#1C3D8C] hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar fila
            </button>

            <label className="inline-flex items-center gap-2 text-[12.5px] text-[#4B525E] cursor-pointer">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="accent-[#132347]"
              />
              Reemplazar planificación actual
            </label>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#FAF9F6] border-t border-[#E2E0D8] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-[7px] bg-white border border-[#C8C5BA] text-[13px] font-medium text-[#17191C] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy || rows.every((r) => !r.title.trim())}
            onClick={() => onSubmit(rows, replaceExisting)}
            className="h-9 px-4 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Validando Gantt y ERP...' : 'Subir y generar checklists'}
          </button>
        </div>
      </div>
    </div>
  );
}
