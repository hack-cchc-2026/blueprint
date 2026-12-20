import { FilterField, matchesQuery } from '../industrial/FilterField';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { canReportHse, openHseReport } from '../lib/hse';
import { PublishedPlan } from './PublishedPlan';
import { Estimate, FollowUp, supplyLabel } from './FollowUp';
import { SupplyTracking, useSupplyCases } from '../components/SupplyTracking';
import { proposalFor } from '../lib/supply';
import { Jump, jumpTo } from './PlanNavigation';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useMatch, useParams } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  ChartGantt,
  Check,
  CheckCircle2,
  ClipboardList,
  Minus,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Wallet,
  X,
} from 'lucide-react';
import {
  api,
  type AuthUser,
  type ProjectItem,
  type RealPlanningConstraint,
  type RealPlanningProject,
  type RealScenario,
} from '../lib/api';
import { WeeklyPlanPanel } from '../components/WeeklyPlanPanel';

interface Props {
  user: AuthUser;
  projects: ProjectItem[];
  navigate: (next: string, section?: 'projects' | 'planning' | 'decisions' | 'whatsapp' | 'calls' | 'users' | 'assistant') => void;
}

function formatClpString(val: string | null | undefined): string {
  if (!val) return 'Sin datos';
  const [whole, fraction] = val.split('.');
  const n = BigInt(whole);
  return (n < 0n ? '-$' : '$') + (n < 0n ? -n : n).toLocaleString('es-CL') + (fraction ? ',' + fraction : '');
}

function formatUf(val: string | null | undefined): string {
  return val ? `${val.replace('.', ',')} UF` : 'UF pendiente';
}

// Reuse the same formatter across rows.
const SHORT_DATE_FMT = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short', year: 'numeric',
  timeZone: 'UTC',
});
const COST_CLP_RE = /^(0|[1-9]\d{0,14})$/;

function humanizeAuditAction(action: string): string {
  const map: Record<string, string> = {
    AGENT_MISSION_GOAL_ACHIEVED: 'Gestión agéntica: objetivo logrado',
    AGENT_MISSION_ESCALATED_INTERNAL: 'Gestión agéntica: escalado al jefe de obra',
    AGENT_MISSION_CREATED: 'Gestión agéntica iniciada',
    WEEKLY_PLAN_UPLOADED: 'Plan semanal validado',
    WEEKLY_ALERT_APPROVED: 'Despacho autorizado',
    WEEKLY_ALERT_DISMISSED: 'Alerta descartada',
    PLANNING_DECISION_APPROVED: 'Decisión aprobada con visto bueno',
    PLANNING_DECISION_REJECTED: 'Alternativa rechazada',
    HSE_ALERT_CREATED: 'Alerta de seguridad (HSE) registrada',
    PROJECT_CREATED: 'Obra creada',
  };
  return map[action] || action.replace(/_/g, ' ').toLowerCase();
}

function humanizeFolio(folio: string | null | undefined): string {
  if (!folio) return 'Registro';
  if (folio.startsWith('MIS-')) return `Gestión #${folio.slice(4)}`;
  return folio;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Sin fecha';
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return SHORT_DATE_FMT.format(d);
}

function daysText(n: number): string {
  return n === 1 ? '1 día' : `${n} días`;
}

function dayIndex(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

const RealGantt = memo(function RealGantt({
  scenario,
  taskNames,
}: {
  scenario: RealScenario;
  taskNames: Record<string, string>;
}) {
  const [selected, setSelected] = useState<string>();
  const { baseMap, minDay, span } = useMemo(() => {
    const map = new Map<string, RealScenario['baseline']['tasks'][number]>();
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;

    for (const t of scenario.baseline.tasks) {
      map.set(t.wbs, t);
      const s = dayIndex(t.earlyStart);
      const e = dayIndex(t.earlyEndExclusive);
      if (s < min) min = s;
      if (e > max) max = e;
    }
    for (const t of scenario.forecast.tasks) {
      const s = dayIndex(t.earlyStart);
      const e = dayIndex(t.earlyEndExclusive);
      if (s < min) min = s;
      if (e > max) max = e;
    }

    if (!Number.isFinite(min)) min = 0;
    const safeMax = Math.max(Number.isFinite(max) ? max : min + 1, min + 1);
    return { baseMap: map, minDay: min, span: Math.max(1, safeMax - min) };
  }, [scenario]);

  return (
    <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#4B525E]">
        <span className="font-semibold text-[#17191C] text-[14px]">Carta Gantt (Motor CPM) · Días corridos</span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#CBD5E1]" />
            Base
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#132347]" />
            Previsto
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#B42318]" />
            Ruta crítica con atraso
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        {scenario.forecast.tasks.map((task) => {
          const base = baseMap.get(task.wbs);
          const fStart = dayIndex(task.earlyStart);
          const fEnd = dayIndex(task.earlyEndExclusive);
          const fLeft = ((fStart - minDay) / span) * 100;
          const fWidth = Math.max(4, ((fEnd - fStart) / span) * 100);

          const bStart = base ? dayIndex(base.earlyStart) : fStart;
          const bEnd = base ? dayIndex(base.earlyEndExclusive) : fEnd;
          const bLeft = ((bStart - minDay) / span) * 100;
          const bWidth = Math.max(4, ((bEnd - bStart) / span) * 100);
          const delayed = fEnd > bEnd;

          return (
            <button type="button" key={task.wbs} onClick={() => setSelected(selected === task.wbs ? undefined : task.wbs)}
              aria-pressed={selected === task.wbs} aria-label={task.wbs + ' · ' + taskNames[task.wbs]}
              className="grid w-full min-h-11 text-left grid-cols-1 md:grid-cols-[260px_1fr] gap-2 items-center rounded hover:bg-[#F6F5F1] aria-pressed:bg-[#EBF0FA]">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-[#17191C] truncate">
                  <span className="font-mono text-[12px] text-[#1C3D8C] mr-1.5">{task.wbs}</span>
                  {taskNames[task.wbs] || task.wbs}
                </div>
                <div className="text-[11px] text-[#6B7280] flex items-center gap-2">
                  <span>
                    {formatShortDate(task.earlyStart)} {fEnd === fStart ? '· Hito' : '→ ' + formatShortDate(new Date((fEnd - 1) * 86_400_000).toISOString().slice(0, 10))}
                  </span>
                  {task.critical ? (
                    <span className="text-[#B42318] font-medium">Crítica</span>
                  ) : (
                    <span>Holgura: {daysText(task.floatDays)}</span>
                  )}
                </div>
              </div>

              <div className="relative h-8 bg-[#F6F5F1] rounded-[5px] border border-[#ECEAE3] overflow-hidden">
                {base && <div
                  style={{ left: `${bLeft}%`, width: `${bWidth}%` }}
                  className="absolute top-1 h-2 rounded-xs bg-[#CBD5E1]"
                  title="Línea base"
                />}
                <div
                  style={{ left: `min(${fLeft}%, calc(100% - 5px))`, width: `${fWidth}%` }}
                  className={`absolute bottom-1 h-3.5 rounded-xs ${
                    delayed && task.critical
                      ? 'bg-[#B42318]'
                      : task.critical
                        ? 'bg-[#132347]'
                        : 'bg-[#3B82F6]'
                  }`}
                  title={`Previsto ${task.earlyStart}`}
                />
              </div>
              {selected === task.wbs && (
                <div role="status" className="col-span-full text-[13px] p-2">
                  <strong>{taskNames[task.wbs] || task.wbs}</strong>
                   · <span>{base ? 'Inicio base ' + formatShortDate(base.earlyStart) : 'Nueva partida'}</span>
                  <span> · Inicio previsto {formatShortDate(task.earlyStart)}</span>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
});

function DecisionEvaluator({
  project,
  constraint,
  onBack,
  onResolved,
}: {
  project: RealPlanningProject;
  constraint: RealPlanningConstraint;
  onBack: (message?: string) => void;
  onResolved: () => Promise<void>;
}) {
  const [costClp, setCostClp] = useState('180000');
  const [recoverDays, setRecoverDays] = useState(Math.max(1, Math.min(2, constraint.slipDays || 1)));
  const [title, setTitle] = useState(
    constraint.erpPoNumber
      ? `Despacho urgente ${constraint.erpPoNumber} (${constraint.materialName || constraint.taskName})`
      : `Medida de recuperación para ${constraint.taskName}`,
  );
  const [preview, setPreview] = useState<{
    costClp: string; recoverDays: number; scenario: RealScenario; revision: string;
  } | null>(null);
  const submission = useRef<{ payload: string; key: string } | null>(null);
  const simScenario = preview?.costClp === costClp && preview.recoverDays === recoverDays ? preview.scenario : null;
  const [retry, setRetry] = useState(0);
  const [simulating, setSimulating] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validCost = COST_CLP_RE.test(costClp);

  useEffect(() => {
    setPreview(null);
    if (!validCost) {
      setSimulating(false);
      setError(null);
      return;
    }
    let active = true;
    setSimulating(true);
    setError(null);
    api
      .planningSimulate(project.id, {
        constraintId: constraint.id,
        costClp,
        recoverDays,
      })
      .then((res) => {
        if (active) setPreview({ ...res, costClp, recoverDays });
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Error al simular.');
      })
      .finally(() => {
        if (active) setSimulating(false);
      });
    return () => {
      active = false;
    };
  }, [project.id, project.revision, constraint.id, costClp, recoverDays, validCost, retry]);

  async function submitDecision(status: 'APPROVED' | 'REJECTED') {
    if (saving || simulating || !preview || !simScenario || !validCost || !project.canDecide) return;
    const payload = JSON.stringify([preview.revision, costClp, recoverDays, title, status]);
    if (submission.current?.payload !== payload) submission.current = { payload, key: crypto.randomUUID() };
    setSaving(true);
    setError(null);
    try {
      const updated = await api.planningDecide(project.id, {
        constraintId: constraint.id,
        costClp,
        recoverDays,
        title,
        status,
        expectedRevision: preview.revision,
        idempotencyKey: submission.current.key,
      });
      const latestFolio = updated.receipt.folio;
      await onResolved();
      onBack(
        status === 'APPROVED'
          ? `Decisión aprobada y registrada en bitácora${latestFolio ? ` (${latestFolio})` : ''}.`
          : `Alternativa rechazada y registrada en bitácora${latestFolio ? ` (${latestFolio})` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la decisión.');
    } finally {
      setSaving(false);
    }
  }

  const maxRecover = Math.max(1, constraint.slipDays);
  const benefitPositive = simScenario ? BigInt(simScenario.projectedBenefitClp) >= 0n : true;

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => onBack()}
        className="dx-plan-jump"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Volver a Trabas y Decisiones</span>
      </button>

      <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-semibold text-[#17191C]">
              Evaluar destrabe · {project.name}
            </h2>
            <p className="text-[13px] text-[#4B525E] mt-0.5">
              {constraint.wbsCode} · {constraint.taskName} — {constraint.cause}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded bg-[#FEF2F2] text-[#B42318] text-[12px] font-semibold">
            Atraso inicial: {daysText(constraint.slipDays)}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
          <div className="space-y-3 bg-[#FAF9F6] border border-[#E2E0D8] rounded-[8px] p-4">
            <div>
              <label htmlFor="decision-medida" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                Medida de mitigación
              </label>
              <input
                id="decision-medida"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              />
            </div>

            <div>
              <label htmlFor="decision-costo" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                Costo extraordinario de la medida (CLP)
              </label>
              <input
                id="decision-costo"
                type="text"
                inputMode="numeric"
                value={costClp}
                aria-invalid={!validCost}
                onChange={(e) => setCostClp(e.target.value)}
                className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[14px] font-mono"
              />
              {!validCost && <p role="alert" className="text-xs text-red-700 mt-1">
                Ingresa un monto entero no negativo de hasta 15 cifras, sin signos ni separadores.
              </p>}
            </div>

            <div>
              <label htmlFor="decision-dias" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                Días por recuperar: <strong>{daysText(recoverDays)}</strong> (máx {daysText(maxRecover)})
              </label>
              <div className="flex items-center gap-2">
                <button className="dx-icon" type="button" aria-label="Restar un día" disabled={!recoverDays}
                  onClick={() => setRecoverDays(recoverDays - 1)}>
                  <Minus />
                </button>
                <input
                  id="decision-dias"
                  type="range"
                  min={0}
                  max={maxRecover}
                  value={recoverDays}
                  aria-valuetext={daysText(recoverDays)}
                  onChange={(e) => setRecoverDays(Number(e.target.value))}
                  className="flex-1 min-w-0 h-11 accent-[#255776]"
                />
                <button className="dx-icon" type="button" aria-label="Sumar un día" disabled={recoverDays >= maxRecover}
                  onClick={() => setRecoverDays(recoverDays + 1)}>
                  <Plus />
                </button>
              </div>
            </div>

            <div className="text-[11.5px] text-[#6B7280] pt-1">
              Gasto fijo diario de obra: <strong>{formatClpString(project.siteFixedDailyClp)} CLP/día</strong>
              {project.ufRate ? ` · UF ${formatClpString(project.ufRate.clpPerUf)}` : ''}
            </div>
          </div>

          <div className="space-y-3">
            {simulating && (
              <ViewSkeleton view="table" count={4} label="Calculando el impacto de la medida…" />
            )}
            {simScenario && (
              <>
                <div className="border border-[#E2E0D8] rounded-[8px] overflow-x-auto text-[13px]">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-[#F6F5F1] text-[#4B525E] text-[12px]">
                      <tr>
                        <th className="py-2 px-3 font-medium">Concepto</th>
                        <th className="py-2 px-3 font-medium">Sin mitigar</th>
                        <th className="py-2 px-3 font-medium">Con medida</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#ECEAE3]">
                      <tr>
                        <td className="py-2 px-3 text-[#4B525E]">Atraso final</td>
                        <td className="py-2 px-3">{daysText(simScenario.withoutAction.delayDays)}</td>
                        <td className="py-2 px-3 font-semibold">{daysText(simScenario.delayDays)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-3 text-[#4B525E]">Gasto fijo adicional</td>
                        <td className="py-2 px-3">{formatClpString(simScenario.withoutAction.riskClp)}</td>
                        <td className="py-2 px-3">{formatClpString(simScenario.riskClp)}</td>
                      </tr>
                      <tr>
                        <td className="py-2 px-3 text-[#4B525E]">Costo medida</td>
                        <td className="py-2 px-3">$0</td>
                        <td className="py-2 px-3">{formatClpString(simScenario.interventionClp)}</td>
                      </tr>
                      <tr className="bg-[#FAF9F6] font-semibold">
                        <td className="py-2.5 px-3">Sobrecosto total</td>
                        <td className="py-2.5 px-3">{formatClpString(simScenario.withoutAction.totalClp)}</td>
                        <td className="py-2.5 px-3">
                          {formatClpString(simScenario.totalClp)}{' '}
                          <span className="text-[11px] font-normal text-[#6B7280]">
                            ({formatUf(simScenario.totalUf)})
                          </span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div
                  role="status"
                  className={`p-3.5 rounded-[8px] border flex items-center justify-between ${
                    benefitPositive
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  <div>
                    <div className="text-[12px] font-semibold">Beneficio neto proyectado</div>
                    <div className="text-[11.5px] opacity-80">
                      {simScenario.recoveredDays > 0
                        ? `Recupera ${daysText(simScenario.recoveredDays)} en la entrega`
                        : 'La fecha de entrega no cambia'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[16px] font-bold">
                      {formatClpString(simScenario.projectedBenefitClp)}
                    </div>
                    <div className="text-[11px]">{formatUf(simScenario.projectedBenefitUf)}</div>
                  </div>
                </div>
              </>
            )}

            {error && (
              <div role="alert" className="p-2.5 rounded bg-[#FEF2F2] text-[#991B1B] text-[12.5px]">
                <span>{error}</span>{' '}
                <button type="button" className="underline" onClick={() => {
                  setPreview(null);
                  setRetry(n => n + 1);
                  void onResolved();
                }}>Actualizar simulación</button>
              </div>
            )}

            {project.canDecide && <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving || simulating || !simScenario || !validCost}
                onClick={() => void submitDecision('REJECTED')}
                className="h-9 px-3.5 rounded-[6px] border border-[#D4D2C9] hover:bg-[#F3F4F6] text-[#374151] text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                <X className="w-4 h-4" />
                <span>Rechazar</span>
              </button>
              <button
                type="button"
                disabled={saving || simulating || !simScenario || !validCost}
                onClick={() => void submitDecision('APPROVED')}
                className="h-9 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'Registrando folio...' : 'Aprobar y registrar folio'}</span>
              </button>
            </div>}
          </div>
        </div>
      </div>

      {simScenario && <RealGantt scenario={simScenario} taskNames={project.taskNames} />}
    </div>
  );
}

export function RealPlanningView({ user, projects, navigate }: Props) {
  const { hash, key, pathname } = useLocation();
  const { projectId, constraintId } = useParams();
  const isTrabas = !!useMatch('/trabas');
  const isPortfolio = !!useMatch('/portafolio');
  const [portfolio, setPortfolio] = useState<RealPlanningProject[]>([]);
  // Route changes can reuse this component. Avoid mounting the new detail with
  // the previous portfolio before the navigation effect starts its request.
  const [requestedPath, setRequestedPath] = useState(pathname);
  const [pending, setPending] = useState(true);
  const loading = pending || requestedPath !== pathname;
  const [weeklyReady, setWeeklyReady] = useState(false);
  const markWeeklyReady = useCallback(() => setWeeklyReady(true), []);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  // A new visit from a citation must reveal the blocker even if the previous
  // search hid it. Scope the filter to the current history entry.
  const [blockFilter, setBlockFilter] = useState({ key, query: '' });
  const blockQuery = blockFilter.key === key ? blockFilter.query : '';
  const setBlockQuery = (query: string) => setBlockFilter({ key, query });

  const generation = useRef(0);
  const loadPortfolio = useCallback(async () => {
    const request = ++generation.current;
    try {
      const data = await api.planningPortfolio();
      if (request !== generation.current) return;
      setPortfolio(data);
      setError(null);
    } catch (err) {
      if (request === generation.current) setError(err instanceof Error ? err.message : 'No se pudo cargar la planificación.');
    } finally {
      if (request === generation.current) setPending(false);
    }
  }, []);

  useEffect(() => {
    setRequestedPath(pathname);
    setPending(true);
    setWeeklyReady(false);
    void loadPortfolio();
    const onSse = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === 'constraint_created' || detail?.type === 'hse_alert' || detail?.type === 'mission_updated') {
        void loadPortfolio();
      }
    };
    window.addEventListener('destraba:sse-event', onSse);
    window.addEventListener('destraba:stream-open', loadPortfolio);
    return () => {
      window.removeEventListener('destraba:sse-event', onSse);
      window.removeEventListener('destraba:stream-open', loadPortfolio);
    };
  }, [loadPortfolio, pathname]);

  const projectById = useMemo(
    () => new Map(portfolio.map((p) => [p.id, p])),
    [portfolio],
  );
  const supply = useSupplyCases(!constraintId && projectId && projectById.has(projectId) ? projectId : undefined, true);

  // Weekly alerts expand above the linked blocker after the portfolio loads.
  // Wait for that first layout, including on a direct visit from the assistant.
  useLayoutEffect(() => {
    if (!loading && hash === '#seguimiento') jumpTo(document.getElementById('seguimiento'));
    if (loading || !isTrabas || (projects.length && !weeklyReady)) return;
    if (/^#(bloqueos|traba-[a-z0-9_-]+)$/i.test(hash)) {
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
    }
  }, [hash, key, isTrabas, loading, projects.length, weeklyReady]);

  if (loading) {
    const view = isPortfolio ? 'portfolio' : isTrabas ? 'decisions' : constraintId ? 'decision' : 'project-plan';
    return (
      <div id={isPortfolio ? 'portafolio-obras' : undefined} tabIndex={-1}>
        <ViewSkeleton view={view} label="Cargando planificación…" />
      </div>
    );
  }

  if (error) {
    return (
      <div id={isPortfolio ? 'portafolio-obras' : undefined} tabIndex={-1} role="alert"
        className="p-4 rounded-[8px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[14px]">
        {error} <button className="underline" onClick={() => {
          setPending(true);
          setWeeklyReady(false);
          void loadPortfolio();
        }}>Reintentar</button>
      </div>
    );
  }

  // 1. Decision Simulator Page (/obras/:projectId/decisiones/:constraintId)
  if (projectId && constraintId) {
    const proj = projectById.get(projectId);
    const constraint = proj?.constraints.find((c) => c.id === constraintId);
    if (!proj || !constraint || constraint.isHardGate || !['OPEN','CONFIRMED'].includes(constraint.status) ||
        constraint.supplyState === 'RECEIVED' || !proj.scenario || proj.scenario.unmodeledConstraintIds.includes(constraint.id)) {
      return (
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-3">
          <div className="font-semibold text-[#17191C]">
            {constraint?.isHardGate ? 'Partida bloqueada por seguridad. Resuelve la urgencia antes de simular la recuperación.'
              : constraint ? 'La traba debe estar vigente, con partida y atraso informados.' : 'Traba no encontrada'}
          </div>
          <button
            type="button"
            onClick={() => navigate('/trabas', 'decisions')}
            className="text-[13px] text-[#1C3D8C] hover:underline"
          >
            Volver a Trabas y Decisiones
          </button>
        </div>
      );
    }
    return (
      <DecisionEvaluator
        key={constraint.id}
        project={proj}
        constraint={constraint}
        onBack={(msg) => {
          if (msg) setBanner(msg);
          navigate('/trabas', 'decisions');
        }}
        onResolved={loadPortfolio}
      />
    );
  }

  // 2. Trabas y Decisiones (/trabas)
  if (isTrabas) {
    const openConstraints = portfolio.flatMap((p) =>
      p.constraints
        .filter((c) => c.status === 'OPEN' || c.status === 'CONFIRMED')
        .map((c) => ({ project: p, constraint: c, impact: p.scenario?.constraintImpacts?.find(i => i.constraintId === c.id) })),
    );
    const matches = openConstraints.filter(({ project, constraint }) =>
      matchesQuery(blockQuery, [project.code, project.name, constraint.wbsCode, constraint.taskName,
        constraint.materialName, constraint.erpPoNumber, constraint.cause]));

    return (
      <div className="space-y-6">
        {banner && (
          <div role="status" className="px-4 py-3 rounded-[8px] bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534] text-[13px] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {banner}
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[12px] text-[#157347] hover:underline"
            >
              Cerrar
            </button>
          </div>
        )}
        <div className="dx-jumps md:w-fit" role="group" aria-label="Ir a una sección de trabas">
          {projects.length > 0 && <Jump id="plan-semanal"><CalendarDays size={17} /> Plan semanal</Jump>}
          <Jump id="bloqueos"><TriangleAlert size={17} /> Bloqueos ({openConstraints.length})</Jump>
        </div>
        <div id="plan-semanal" tabIndex={-1}>
          <WeeklyPlanPanel projects={projects} decisionProjects={portfolio.filter(p => p.canDecide).map(p => p.id)}
            onReady={markWeeklyReady} onChanged={() => void loadPortfolio()} />
        </div>

        <section id="bloqueos" tabIndex={-1} className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-3">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <h2 className="text-[15px] font-semibold text-[#17191C]">
              Restricciones activas en Planificación ({openConstraints.length})
            </h2>
            <button
              type="button"
              onClick={() => void loadPortfolio()}
              className="text-[12px] text-[#1C3D8C] hover:underline shrink-0 whitespace-nowrap min-h-11"
            >
              Actualizar
            </button>
          </div>

          {(openConstraints.length > 0 || blockQuery) && (
            <div className="flex flex-wrap items-center gap-3">
              <FilterField label="Buscar obra, partida u OC" value={blockQuery} onChange={setBlockQuery} />
              {blockQuery && <>
                <span role="status" className="text-[13px]">{matches.length} de {openConstraints.length}</span>
                <button type="button" className="dx-plan-jump" onClick={() => setBlockQuery('')}>
                  <X size={16} /> Limpiar búsqueda
                </button>
              </>}
            </div>
          )}
          {openConstraints.length === 0 ? (
            <p className="text-[13px] text-[#6B7280]">
              Sin restricciones abiertas impactando el Gantt. Al subir una planificación semanal con quiebres, aparecerán aquí automáticamente.
            </p>
          ) : matches.length === 0 ? (
            <p className="text-[13px]">No hay bloqueos para esta búsqueda.</p>
          ) : (
            <div className="divide-y divide-[#ECEAE3]">
              {matches.map(({ project, constraint, impact }) => (
                <div
                  key={constraint.id} id={'traba-' + constraint.id}
                  aria-current={hash === '#traba-' + constraint.id ? 'location' : undefined}
                  className="aria-[current=location]:bg-amber-50 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[14px] font-semibold text-[#17191C]">
                      <TriangleAlert className="w-4 h-4 text-[#B42318]" />
                      <span>
                        {project.name} · {constraint.wbsCode} ({constraint.taskName})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#4B525E]">
                      <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B42318] font-medium">
                        {constraint.slipKnown === false ? 'Atraso sin informar' : '+' + daysText(constraint.slipDays)}
                      </span>
                      {supplyLabel(constraint.supplyState)}
                      {impact?.amountClp != null && (
                        <span className="font-semibold text-[#17191C]">
                          Impacto marginal {formatClpString(impact.amountClp)} · {daysText(impact.delayDays ?? 0)} en la entrega
                        </span>
                      )}
                      {constraint.erpPoNumber && (
                        <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E]">
                          {constraint.erpPoNumber}
                        </span>
                      )}
                    </div>
                  </div>

                  {constraint.materialName && (
                    <p className="basis-full text-[13px] text-[#4B525E]">
                      {constraint.cause} {constraint.erpSummary}
                    </p>
                  )}
                  {canReportHse(user, project.id) && (
                    <button type="button"
                      className="min-h-11 rounded-md border border-[#E4B9B9] px-3 text-[13px] font-medium text-[#991B1B]"
                      onClick={() => openHseReport({
                        projectId: project.id, constraintId: constraint.id,
                        front: (constraint.wbsCode + ' · ' + constraint.taskName).slice(0, 160),
                        description: constraint.cause.slice(0, 2000),
                      })}>
                      Reportar urgencia HSE
                    </button>
                  )}
                  {constraint.estimateEvidence && <p className="basis-full text-sm">Fundamento · {constraint.estimateEvidence}</p>}
                  <Estimate key={constraint.updatedAt} project={project} constraint={constraint} reload={loadPortfolio} />
                  {project.actionItems.some(t => t.constraintId === constraint.id) &&
                    <button className="dx-plan-jump" onClick={() => navigate('/obras/' + project.id + '#seguimiento', 'planning')}>
                      Ver seguimiento
                    </button>}
                  {constraint.isHardGate ? (
                    <span className="text-[13px] font-semibold text-[#991B1B]">Partida bloqueada por seguridad</span>
                  ) : constraint.supplyState === 'RECEIVED' ? (
                    <span className="text-[13px]">Pendiente de verificación</span>
                  ) : !project.scenario || project.scenario.unmodeledConstraintIds.includes(constraint.id) ? (
                    <span className="text-[13px] text-[#92400E]" >Impacto pendiente · revisa la partida y el atraso</span>
                  ) : <button
                    type="button"
                    onClick={() =>
                      navigate(`/obras/${project.id}/decisiones/${constraint.id}`, 'decisions')
                    }
                    className="h-9 px-3.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Evaluar destrabe</span>
                  </button>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  // 3. Project Detail (/obras/:id)
  if (projectId) {
    const proj = projectById.get(projectId);
    if (!proj) {
      return (
        <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 space-y-3">
          <div className="font-semibold text-[#17191C]">Obra no disponible</div>
          <button
            type="button"
            onClick={() => navigate('/portafolio', 'planning')}
            className="text-[13px] text-[#1C3D8C] hover:underline"
          >
            Volver a Planificación
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => navigate('/portafolio', 'planning')}
          className="dx-plan-jump"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Portafolio de obras</span>
        </button>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[19px] font-semibold text-[#17191C]">
              {proj.code} · {proj.name}
            </h2>
            <p className="text-[13px] text-[#6B7280]">
              {proj.location || 'Chile'} · Gasto fijo diario: {formatClpString(proj.siteFixedDailyClp)}
            </p>
          </div>
          {proj.ufRate && (
            <span className="px-2.5 py-1 rounded bg-white border border-[#E2E0D8] text-[12px] text-[#4B525E]">
              UF {formatClpString(proj.ufRate.clpPerUf)} ({formatShortDate(proj.ufRate.date)}) · {proj.ufRate.source}
            </span>
          )}
        </div>

        <div className="dx-jumps md:w-fit" role="group" aria-label="Ir a una sección de la obra">
          {proj.scenario && <Jump id="gantt"><ChartGantt size={17} /> Gantt</Jump>}
          <Jump id="presupuesto"><Wallet size={17} /> Presupuesto</Jump>
          <Jump id="seguimiento"><ClipboardList size={17} /> Seguimiento</Jump>
        </div>
        <PublishedPlan key={proj.id} view={proj} reload={loadPortfolio} />
        {!proj.scenario ? (
          <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-5 text-[14px] text-[#4B525E]">
            {proj.planError ?? 'Esta obra aún no tiene una planificación base publicada.'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-3.5">
                <div className="text-[11.5px] text-[#6B7280]">Fin línea base</div>
                <div className="text-[16px] font-semibold text-[#17191C] mt-0.5">
                  {formatShortDate(proj.scenario.baseline.lastWorkDay)}
                </div>
              </div>
              <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-3.5">
                <div className="text-[11.5px] text-[#6B7280]">Fin previsto</div>
                <div className="text-[16px] font-semibold text-[#17191C] mt-0.5">
                  {formatShortDate(proj.scenario.forecast.lastWorkDay)}
                </div>
              </div>
              <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-3.5">
                <div className="text-[11.5px] text-[#6B7280]">Días extra</div>
                <div
                  className={`text-[16px] font-semibold mt-0.5 ${
                    proj.scenario.delayDays > 0 ? 'text-[#B42318]' : 'text-[#157347]'
                  }`}
                >
                  {daysText(proj.scenario.delayDays)}
                </div>
              </div>
              <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-3.5">
                <div className="text-[11.5px] text-[#6B7280]">Sobrecosto proyectado</div>
                <div className="text-[16px] font-semibold text-[#17191C] mt-0.5">
                  {formatClpString(proj.scenario.totalClp)}
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  {formatUf(proj.scenario.totalUf)}
                  {proj.scenario.delayDays > 0 && (
                    <>
                      {' · '}
                      {proj.scenario.delayDays}d × {formatClpString(proj.siteFixedDailyClp)}
                    </>
                  )}
                  {BigInt(proj.scenario.interventionClp || '0') > 0n && (
                    <> + {formatClpString(proj.scenario.interventionClp)} medidas</>
                  )}
                </div>
              </div>
            </div>

            <div id="gantt" tabIndex={-1}>
              <RealGantt scenario={proj.scenario} taskNames={proj.taskNames} />
            </div>
          </>
        )}

        {/* 7 Budget Accounts */}
        <section id="presupuesto" tabIndex={-1} className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-3">
          <h3 className="text-[14px] font-semibold text-[#17191C]">
            Presupuesto de obra (7 cuentas · CLP)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead className="bg-[#F6F5F1] text-[#4B525E] text-[12px]">
                <tr>
                  <th className="py-2 px-3 font-medium">Cuenta</th>
                  <th className="py-2 px-3 font-medium">Presupuesto</th>
                  <th className="py-2 px-3 font-medium">Comprometido abierto</th>
                  <th className="py-2 px-3 font-medium">Devengado</th>
                  <th className="py-2 px-3 font-medium">Saldo disponible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE3]">
                {proj.accounts.map((acc) => (
                  <tr key={acc.code}>
                    <td className="py-2 px-3 font-medium text-[#17191C]">
                      {acc.code} · {acc.name}
                    </td>
                    <td className="py-2 px-3">{formatClpString(acc.budgetClp)}</td>
                    <td className="py-2 px-3">{formatClpString(acc.committedClp)}</td>
                    <td className="py-2 px-3">{formatClpString(acc.spentClp)}</td>
                    <td className="py-2 px-3 font-semibold">{formatClpString(acc.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Action Items & Chained AuditLog */}
        <div id="seguimiento" tabIndex={-1} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(supply.cases.length > 0 || supply.error) && <SupplyTracking key={projectId} data={supply} user={user}/>}
          <section className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-2.5">
            <h3 className="text-[14px] font-semibold text-[#17191C] inline-flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-[#1C3D8C]" />
              Tareas de seguimiento ({proj.actionItems.length})
            </h3>
            {proj.actionItems.length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280]">Sin tareas pendientes generadas.</p>
            ) : (
              <div className="space-y-2">
                {proj.actionItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded bg-[#FAF9F6] border border-[#ECEAE3] text-[12.5px]"
                  >
                    <div className="font-medium text-[#17191C]">{item.title}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5">
                      {item.ownerRole} · Vence {formatShortDate(item.dueDate)} ·{' '}
                      {item.status === 'PENDING'
                        ? 'Pendiente'
                        : item.status === 'DONE'
                          ? 'Completada'
                          : item.status === 'VERIFIED' ? 'Verificada' : item.status}
                    </div>
                    <FollowUp key={item.status + item.commitment} user={user} task={item} project={proj}
                      proposal={proposalFor(supply.cases, projectId, item.constraintId)} reload={loadPortfolio} />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-2.5">
            <h3 className="text-[14px] font-semibold text-[#17191C] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#157347]" />
              Bitácora auditable (SHA-256)
            </h3>
            {proj.auditLogs.length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280]">Sin eventos registrados aún.</p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {proj.auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-2 rounded bg-[#FAF9F6] border border-[#ECEAE3] text-[11.5px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#132347] mr-1.5">
                        {humanizeFolio(log.folio)}
                      </span>
                      <span className="text-[#17191C]">{humanizeAuditAction(log.action)}</span>
                      {log.entryHash && (
                        <div className="font-mono text-[10px] text-[#6B7280] truncate">
                          hash: {log.entryHash.slice(0, 16)}…
                        </div>
                      )}
                    </div>
                    <span className="text-[10.5px] text-[#9CA3AF] shrink-0">
                      {new Date(log.createdAt).toLocaleTimeString('es-CL', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    );
  }

  // 4. Portfolio View (/portafolio)
  return (
    <div id="portafolio-obras" tabIndex={-1} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Gantt y presupuesto por obra</h2>
        <Jump id="plan-tres-semanas"><ArrowUp size={16} /> Volver al plan de 3 semanas</Jump>
      </div>
      <section className="bg-white border border-[#E2E0D8] rounded-[8px] overflow-hidden">
        <div className="hidden sm:grid px-4 py-3 bg-[#F6F5F1] border-b border-[#E2E0D8] grid-cols-12 text-[12px] font-medium text-[#4B525E]">
          <span className="col-span-5">Obra</span>
          <span className="col-span-2">Fin previsto</span>
          <span className="col-span-2">Atraso</span>
          <span className="col-span-3 text-right">Sobrecosto</span>
        </div>
        <div className="divide-y divide-[#ECEAE3]">
          {portfolio.map((p) => (
            <button
              key={p.id}
              aria-label={p.name}
              type="button"
              onClick={() => navigate(`/obras/${p.id}`, 'planning')}
              className="w-full px-4 py-3.5 grid grid-cols-3 sm:grid-cols-12 gap-y-3 sm:items-center text-left hover:bg-[#FAF9F6] transition-colors"
            >
              <div className="col-span-full sm:col-span-5 min-w-0 sm:pr-2">
                <div className="font-semibold text-[14px] text-[#17191C] flex items-center justify-between gap-2">
                  <span>{p.code} · {p.name}</span>
                  <ArrowRight size={16} className="shrink-0 text-[#255776]" />
                </div>
                <div className="text-[12px] text-[#6B7280]">
                  {p.location || 'Chile'} · Fijo diario {formatClpString(p.siteFixedDailyClp)}
                </div>
                {!!p.hseBlocks?.length && <div className="text-[13px] font-semibold text-[#991B1B]">
                  Bloqueo HSE · {p.hseBlocks.join(', ')}{p.scenario && ' · Pronóstico provisional'}
                </div>}
              </div>
              {p.scenario ? (
                <>
                  <div className="sm:col-span-2 text-[13px] text-[#17191C]">
                    <div className="text-[12px] text-[#6B7280] sm:hidden">Fin previsto</div>
                    {formatShortDate(p.scenario.forecast.lastWorkDay)}
                  </div>
                  <div className="sm:col-span-2">
                    <div className="text-[12px] text-[#6B7280] sm:hidden">Atraso</div>
                    <span
                      className={`inline-flex items-center gap-1 text-[12.5px] font-medium ${
                        p.scenario.delayDays > 0 ? 'text-[#B42318]' : 'text-[#157347]'
                      }`}
                    >
                      {p.scenario.delayDays > 0 ? (
                        <TriangleAlert className="w-3.5 h-3.5" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      {daysText(p.scenario.delayDays)}
                    </span>
                  </div>
                  <div className="sm:col-span-3 text-right">
                    <div className="text-[12px] text-[#6B7280] sm:hidden">Sobrecosto</div>
                    <div className="font-semibold text-[13.5px] text-[#17191C]">
                      {formatClpString(p.scenario.totalClp)}
                    </div>
                    <div className="text-[11px] text-[#6B7280]">{formatUf(p.scenario.totalUf)}</div>
                  </div>
                </>
              ) : (
                <div className="col-span-full sm:col-span-7 text-[13px] text-[#6B7280]">
                  {p.planError ?? 'Sin planificación base cargada'}
                </div>
              )}
            </button>
          ))}
        </div>
      </section>

      {portfolio
        .filter((p) => p.scenario)
        .map((p) => (
          <div key={p.id} className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#17191C]">
                {p.code} · {p.name}
              </h3>
              <button
                type="button"
                onClick={() => navigate(`/obras/${p.id}`, 'planning')}
                className="text-[13px] font-medium text-[#1C3D8C] hover:underline inline-flex items-center gap-1"
              >
                <span>Ver detalle y presupuesto</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {!!p.hseBlocks?.length && <p className="text-[13px] font-semibold text-[#991B1B]">
              Pronóstico provisional hasta el cierre de seguridad · {p.hseBlocks.join(', ')}
            </p>}
            <RealGantt scenario={p.scenario!} taskNames={p.taskNames} />
          </div>
        ))}
    </div>
  );
}
