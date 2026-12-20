'use client';

import { useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Flame,
  Loader2,
  MessageSquare,
  PhoneCall,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { ErpSnapshot, ProjectState } from '@/lib/types';
import type { IntegrationStatus } from '@/lib/comms';

interface OnboardingWizardProps {
  state: ProjectState;
  erp: ErpSnapshot;
  integrations: IntegrationStatus;
  onStateUpdated: (nextState: ProjectState, nextErp?: ErpSnapshot) => void;
  onFinishToBoard: () => void;
  onOpenQrConfig: () => void;
}

export function OnboardingWizard({
  state,
  erp,
  integrations,
  onStateUpdated,
  onFinishToBoard,
  onOpenQrConfig,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1 form
  const [projectName, setProjectName] = useState(state.project.name);
  const [projectCode, setProjectCode] = useState(state.project.code);
  const [location, setLocation] = useState(state.project.location);
  const [warehouseCode, setWarehouseCode] = useState(state.project.warehouseCode);

  // Step 2 & 3 status
  const [ganttFileName, setGanttFileName] = useState<string | null>(null);
  const [ganttNormNote, setGanttNormNote] = useState<string | null>(null);
  const [lookaheadFileName, setLookaheadFileName] = useState<string | null>(null);
  const [lookaheadNormNote, setLookaheadNormNote] = useState<string | null>(null);

  async function handleSaveStep1() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: projectName,
          code: projectCode,
          location,
          businessCenterId: projectCode,
          warehouseCode,
        }),
      });
      const data = (await res.json()) as { ok: boolean; state: ProjectState; erp: ErpSnapshot };
      if (res.ok) {
        onStateUpdated(data.state, data.erp);
        setStep(2);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error guardando obra');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadGantt(file?: File) {
    setBusy(true);
    setError(null);
    try {
      let res: Response;
      if (file) {
        const form = new FormData();
        form.append('file', file);
        res = await fetch('/api/onboarding/gantt', { method: 'POST', body: form });
      } else {
        res = await fetch('/api/onboarding/gantt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ useSample: true }),
        });
      }
      const data = (await res.json()) as {
        ok?: boolean;
        fileName?: string;
        normalizationNote?: string;
        state?: ProjectState;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || 'No se pudo leer el Excel de Carta Gantt');
      }
      setGanttFileName(data.fileName || '01-carta-gantt-cordillera.xlsx');
      setGanttNormNote(data.normalizationNote || null);
      onStateUpdated(data.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando Carta Gantt');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadLookahead(file?: File) {
    setBusy(true);
    setError(null);
    try {
      let res: Response;
      if (file) {
        const form = new FormData();
        form.append('file', file);
        res = await fetch('/api/onboarding/lookahead', { method: 'POST', body: form });
      } else {
        res = await fetch('/api/onboarding/lookahead', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ useSample: true }),
        });
      }
      const data = (await res.json()) as {
        ok?: boolean;
        fileName?: string;
        normalizationNote?: string;
        state?: ProjectState;
        erp?: ErpSnapshot;
        error?: string;
      };
      if (!res.ok || !data.state) {
        throw new Error(data.error || 'No se pudo leer el Excel de Planificación Semanal');
      }
      setLookaheadFileName(data.fileName || '02-planificacion-3-semanas-bano.xlsx');
      setLookaheadNormNote(data.normalizationNote || null);
      onStateUpdated(data.state, data.erp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando Planificación');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      {/* Header + Skip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#1C3D8C]">
            Onboarding de Obra · Desde Excel al Tablero Autónomo
          </span>
          <h1 className="text-[22px] font-bold text-[#17191C] mt-0.5">
            Configura tu obra y sube tus planillas Excel
          </h1>
        </div>
        <button
          type="button"
          onClick={onFinishToBoard}
          className="h-9 px-3.5 rounded-[7px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[13px] font-medium text-[#17191C] cursor-pointer"
        >
          Ir directo al tablero →
        </button>
      </div>

      {/* 3-Step Indicator */}
      <div className="grid grid-cols-3 gap-3">
        {(
          [
            { n: 1 as const, title: '1. Obra y Conexiones', sub: 'ERP, WhatsApp y Twilio' },
            { n: 2 as const, title: '2. Excel Carta Gantt', sub: 'Planificación maestra' },
            { n: 3 as const, title: '3. Excel Planificación', sub: 'N semanas · Gantt + IA + ERP' },
          ] as const
        ).map((s) => {
          const active = step === s.n;
          const done = step > s.n;
          return (
            <button
              key={s.n}
              type="button"
              onClick={() => setStep(s.n)}
              className={`text-left p-3.5 rounded-[10px] border transition-all cursor-pointer ${
                active
                  ? 'bg-white border-[#1C3D8C] ring-2 ring-[#1C3D8C]/15'
                  : done
                    ? 'bg-[#EDF7F1]/60 border-[#B7E1C8]'
                    : 'bg-white border-[#E2E0D8] opacity-75'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[13.5px] font-semibold text-[#17191C]">{s.title}</span>
                {done && <CheckCircle2 className="w-4 h-4 text-[#157347]" />}
              </div>
              <div className="text-[12px] text-[#4B525E] mt-0.5">{s.sub}</div>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3.5 rounded-[9px] bg-[#FEF3F2] border border-[#FECDCA] text-[13px] text-[#B42318]">
          {error}
        </div>
      )}

      {/* STEP 1: Obra y Conexiones */}
      {step === 1 && (
        <div className="p-6 rounded-[12px] bg-white border border-[#E2E0D8] space-y-5">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#132347]" />
            <h2 className="text-[16px] font-semibold text-[#17191C]">
              Paso 1: Datos de la Obra y Fuentes Conectadas
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
                Nombre de la obra
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
                Centro de negocio ERP
              </label>
              <input
                type="text"
                value={projectCode}
                onChange={(e) => setProjectCode(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px] font-mono"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
                Ubicación / Sector
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#4B525E] mb-1">
                Bodega ERP
              </label>
              <input
                type="text"
                value={warehouseCode}
                onChange={(e) => setWarehouseCode(e.target.value)}
                className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] text-[13px] font-mono"
              />
            </div>
          </div>

          {/* Live Connections Check */}
          <div className="pt-3 border-t border-[#E2E0D8]">
            <h3 className="text-[13px] font-semibold text-[#17191C] mb-2.5">
              Conexiones verificadas en vivo
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12.5px]">
              <div
                className={`p-3 rounded-[9px] border ${
                  erp.online
                    ? 'bg-[#EDF7F1]/60 border-[#B7E1C8]'
                    : 'bg-[#FEF3F2]/60 border-[#FECDCA]'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold text-[#17191C]">
                  <Database className="w-4 h-4 text-[#1C3D8C]" />
                  Cordillera ERP
                </div>
                <div className="text-[12px] text-[#4B525E] mt-1">
                  {erp.online
                    ? `Conectado (${erp.products.length} productos · ${erp.purchaseOrders.length} OC)`
                    : 'Sin conexión en :3910'}
                </div>
              </div>

              <div
                className={`p-3 rounded-[9px] border ${
                  integrations.whatsappConnected
                    ? 'bg-[#EDF7F1]/60 border-[#B7E1C8]'
                    : 'bg-[#FDF3EC]/60 border-[#F5CBB0]'
                }`}
              >
                <div className="flex items-center justify-between font-semibold text-[#17191C]">
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-[#157347]" />
                    WhatsApp Web
                  </span>
                  {!integrations.whatsappConnected && (
                    <button
                      type="button"
                      onClick={onOpenQrConfig}
                      className="text-[11px] text-[#1C3D8C] underline cursor-pointer"
                    >
                      Escanear QR
                    </button>
                  )}
                </div>
                <div className="text-[12px] text-[#4B525E] mt-1">
                  {integrations.whatsappConnected
                    ? `Conectado (${integrations.whatsappPhone})`
                    : 'Pendiente escaneo QR'}
                </div>
              </div>

              <div className="p-3 rounded-[9px] border bg-[#EBF0FA]/50 border-[#C5D4F2]">
                <div className="flex items-center gap-1.5 font-semibold text-[#17191C]">
                  <PhoneCall className="w-4 h-4 text-[#1C3D8C]" />
                  Twilio Voz + OpenAI
                </div>
                <div className="text-[12px] text-[#4B525E] mt-1">
                  {integrations.twilioConfigured
                    ? `${integrations.twilioPhoneNumber} · ${integrations.openaiModel}`
                    : 'Configurar en .env'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveStep1}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-[8px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-medium cursor-pointer"
            >
              Guardar y pasar a Carta Gantt
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Excel Carta Gantt Maestra */}
      {step === 2 && (
        <div className="p-6 rounded-[12px] bg-white border border-[#E2E0D8] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-[#157347]" />
              <div>
                <h2 className="text-[16px] font-semibold text-[#17191C]">
                  Paso 2: Subir Excel de Carta Gantt Maestra
                </h2>
                <p className="text-[12.5px] text-[#4B525E]">
                  Planificación macro de inicio a fin contra la que se validará el Lookahead.
                </p>
              </div>
            </div>
            <a
              href="/api/ejemplos/01-carta-gantt-cordillera.xlsx"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#1C3D8C] hover:underline"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar Excel ejemplo
            </a>
          </div>

          <div className="p-6 rounded-[10px] border-2 border-dashed border-[#C8C5BA] bg-[#FAF9F6] text-center space-y-3">
            {busy ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 className="w-7 h-7 text-[#1C3D8C] animate-spin" />
                <span className="text-[13px] font-medium text-[#17191C]">
                  Leyendo Excel de Carta Gantt...
                </span>
              </div>
            ) : (
              <>
                <Upload className="w-8 h-8 text-[#4B525E] mx-auto" />
                <div className="text-[14px] font-medium text-[#17191C]">
                  Arrastra o selecciona tu archivo <span className="font-mono">.xlsx</span> de Carta
                  Gantt
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <label className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium cursor-pointer">
                    <FileSpreadsheet className="w-4 h-4" />
                    Seleccionar Excel (.xlsx)
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadGantt(f);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleUploadGantt()}
                    className="h-9 px-4 rounded-[7px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[13px] font-medium text-[#17191C] cursor-pointer"
                  >
                    Cargar 01-carta-gantt-cordillera.xlsx
                  </button>
                </div>
              </>
            )}
          </div>

          {state.gantt.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-col gap-1 text-[12.5px]">
                <span className="font-semibold text-[#157347] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {ganttFileName ? `Cargado: ${ganttFileName}` : 'Carta Gantt activa'} (
                  {state.gantt.length} partidas)
                </span>
                {ganttNormNote && (
                  <span className="text-[12px] text-[#1C3D8C] bg-[#EBF0FA] border border-[#C5D4F2] px-2.5 py-1 rounded-[6px] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    Normalizador IA: {ganttNormNote}
                  </span>
                )}
              </div>
              <div className="max-h-52 overflow-y-auto rounded-[8px] border border-[#E2E0D8]">
                <table className="w-full text-left text-[12.5px] border-collapse">
                  <thead className="bg-[#FAF9F6] text-[#6B7280] border-b border-[#E2E0D8]">
                    <tr>
                      <th className="py-2 px-3">Código</th>
                      <th className="py-2 px-3">Partida</th>
                      <th className="py-2 px-3">Fechas</th>
                      <th className="py-2 px-3">Prioridad</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EFE9]">
                    {state.gantt.map((g) => (
                      <tr key={g.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-[#1C3D8C]">
                          {g.code}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#17191C]">{g.name}</td>
                        <td className="py-2 px-3 text-[#4B525E]">
                          {g.startDate} → {g.endDate}
                        </td>
                        <td className="py-2 px-3">
                          {g.isCriticalPath ? (
                            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] font-semibold bg-[#FEF3F2] text-[#B42318]">
                              <Flame className="w-3 h-3" />
                              Ruta Crítica
                            </span>
                          ) : (
                            <span className="text-[#6B7280] text-[11.5px]">Normal</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="h-9 px-4 rounded-[7px] bg-white border border-[#E2E0D8] text-[13px] cursor-pointer"
            >
              ← Volver
            </button>
            <button
              type="button"
              disabled={busy || state.gantt.length === 0}
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-[8px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-medium cursor-pointer disabled:opacity-50"
            >
              Continuar a Planificación Semanal
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Excel Planificación 3 Semanas */}
      {step === 3 && (
        <div className="p-6 rounded-[12px] bg-white border border-[#E2E0D8] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#1C3D8C]" />
              <div>
                <h2 className="text-[16px] font-semibold text-[#17191C]">
                  Paso 3: Subir Excel de Planificación Semanal (Lookahead)
                </h2>
                <p className="text-[12.5px] text-[#4B525E]">
                  El agente cruza cada fila contra la Gantt, consulta Cordillera ERP y genera las
                  restricciones y automatizaciones.
                </p>
              </div>
            </div>
            <a
              href="/api/ejemplos/02-planificacion-3-semanas-bano.xlsx"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#1C3D8C] hover:underline"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar Excel ejemplo
            </a>
          </div>

          <div className="p-6 rounded-[10px] border-2 border-dashed border-[#C5D4F2] bg-[#EBF0FA]/30 text-center space-y-3">
            {busy ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 className="w-7 h-7 text-[#1C3D8C] animate-spin" />
                <span className="text-[13px] font-medium text-[#17191C]">
                  Cruzando Excel contra Gantt, consultando Cordillera ERP y sugiriendo restricciones
                  con IA...
                </span>
              </div>
            ) : (
              <>
                <Upload className="w-8 h-8 text-[#1C3D8C] mx-auto" />
                <div className="text-[14px] font-medium text-[#17191C]">
                  Sube tu archivo <span className="font-mono">.xlsx</span> de Planificación a 3
                  Semanas
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <label className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[7px] bg-[#1C3D8C] hover:bg-[#132347] text-white text-[13px] font-medium cursor-pointer">
                    <FileSpreadsheet className="w-4 h-4" />
                    Seleccionar Excel (.xlsx)
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadLookahead(f);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleUploadLookahead()}
                    className="h-9 px-4 rounded-[7px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[13px] font-medium text-[#17191C] cursor-pointer"
                  >
                    Cargar 02-planificacion-3-semanas-bano.xlsx
                  </button>
                </div>
              </>
            )}
          </div>

          {state.lookahead.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-col gap-1">
                <div className="text-[12.5px] font-semibold text-[#157347] inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {lookaheadFileName
                    ? `Procesado: ${lookaheadFileName}`
                    : 'Planificación semanal lista'}{' '}
                  — {state.lookahead.length} partidas validadas contra Gantt y ERP
                </div>
                {lookaheadNormNote && (
                  <div className="text-[12px] text-[#1C3D8C] bg-[#EBF0FA] border border-[#C5D4F2] px-2.5 py-1 rounded-[6px] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    Normalizador IA: {lookaheadNormNote}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                {state.lookahead.map((t) => {
                  const openCount = t.checklist.filter((c) => c.status !== 'ok').length;
                  return (
                    <div
                      key={t.id}
                      className="p-3 rounded-[9px] bg-[#FAF9F6] border border-[#E2E0D8] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                    >
                      <div>
                        <span className="font-semibold text-[#17191C]">
                          Semana {t.week} · {t.title}
                        </span>
                        <div className="text-[11.5px] text-[#4B525E] mt-0.5">
                          {t.ganttMatchNote} ·{' '}
                          {t.executionMode === 'subcontrato' ? 'Subcontratista' : 'Por la casa'}
                        </div>
                      </div>
                      <span
                        className={`text-[11.5px] font-semibold px-2.5 py-0.5 rounded-full border ${
                          openCount > 0
                            ? 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]'
                            : 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                        }`}
                      >
                        {openCount} restricciones detectadas
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="h-9 px-4 rounded-[7px] bg-white border border-[#E2E0D8] text-[13px] cursor-pointer"
            >
              ← Volver
            </button>
            <button
              type="button"
              disabled={busy || state.lookahead.length === 0}
              onClick={onFinishToBoard}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-[8px] bg-[#157347] hover:bg-[#115E3A] text-white text-[13.5px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Abrir Tablero y Liberar Restricciones
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
