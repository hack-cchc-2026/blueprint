import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  Building2,
  CalendarCheck2,
  Check,
  CheckCircle2,
  Clock,
  DollarSign,
  Loader2,
  Mail,
  MessageSquare,
  PhoneCall,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  SkipForward,
  X,
} from 'lucide-react';
import {
  api,
  formatClp,
  type LookaheadControlRestrictionRow,
  type LookaheadControlSummary,
  type LookaheadTaskCompletionStatus,
  type ProjectItem,
} from '../lib/api';
import { DropdownSelect } from '../components/DropdownSelect';

interface ControlFollowupPanelProps {
  projects: ProjectItem[];
  onOpenPlan?: (planId: string) => void;
  onOpenCopilot?: () => void;
  onOpenCpmSimulator?: (projectId: string) => void;
}

function formatDateEs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const clean = iso.length > 10 ? iso.slice(0, 10) : iso;
  const d = new Date(`${clean}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-CL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function ChannelIcon({ channel }: { channel: string }) {
  if (channel === 'CALL') return <PhoneCall className="w-3.5 h-3.5" />;
  if (channel === 'EMAIL') return <Mail className="w-3.5 h-3.5" />;
  return <MessageSquare className="w-3.5 h-3.5" />;
}

const CHANNEL_LABEL_ES: Record<string, string> = {
  WHATSAPP: 'WhatsApp',
  CALL: 'Llamada',
  EMAIL: 'Correo',
};

const MISSION_BADGE: Record<string, { label: string; cls: string }> = {
  ACHIEVED: {
    label: 'Objetivo logrado',
    cls: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]',
  },
  WAITING_REPLY: {
    label: 'Esperando respuesta',
    cls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  IN_PROGRESS: {
    label: 'En gestión',
    cls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]',
  },
  ESCALATED: {
    label: 'Escalado a Jefatura',
    cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
};

export function ControlFollowupPanel({
  projects,
  onOpenPlan,
  onOpenCopilot,
  onOpenCpmSimulator,
}: ControlFollowupPanelProps) {
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [buildingId, setBuildingId] = useState<string>('');
  const [planId, setPlanId] = useState<string>('');

  const [summary, setSummary] = useState<LookaheadControlSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Slide-over Evidence Drawer (homologated with /automatizaciones)
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [customReplyDraft, setCustomReplyDraft] = useState<string>('');

  // Delay modal / inline state for task completion with HITL reprogramming
  const [delayDraft, setDelayDraft] = useState<{
    taskId: string;
    taskName: string;
    reason: string;
    moveToNextWeek: boolean;
  } | null>(null);

  // Read URL query params (?projectId=...&buildingId=...&planId=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qpProject = params.get('projectId');
    const qpBuilding = params.get('buildingId');
    const qpPlan = params.get('planId');
    if (qpProject) setProjectId(qpProject);
    if (qpBuilding) setBuildingId(qpBuilding);
    if (qpPlan) setPlanId(qpPlan);
  }, []);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) || projects[0] || null,
    [projects, projectId],
  );

  useEffect(() => {
    if (!projectId && projects[0]?.id) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  useEffect(() => {
    if (selectedProject && !buildingId && selectedProject.buildings.length > 0) {
      setBuildingId(selectedProject.buildings[0].id);
    }
  }, [selectedProject, buildingId]);

  const loadControl = useCallback(
    async (targetProjectId: string, targetBuildingId?: string, targetPlanId?: string) => {
      if (!targetProjectId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.getLookaheadControlSummary({
          projectId: targetProjectId,
          buildingId: targetBuildingId || undefined,
          planId: targetPlanId || undefined,
        });
        setSummary(res);
        if (res.activePlan && !targetPlanId) {
          setPlanId(res.activePlan.id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar seguimiento y control.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (projectId) {
      void loadControl(projectId, buildingId || undefined, planId || undefined);
    }
  }, [projectId, buildingId, planId, loadControl]);

  // Listen to SSE mission_updated events to refresh automatically
  useEffect(() => {
    const onSse = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === 'mission_updated' && projectId) {
        void loadControl(projectId, buildingId || undefined, planId || undefined);
      }
    };
    window.addEventListener('destraba:sse-event', onSse);
    return () => window.removeEventListener('destraba:sse-event', onSse);
  }, [projectId, buildingId, planId, loadControl]);

  async function handleRunAutomationNow(row: LookaheadControlRestrictionRow) {
    if (!row.automation) return;
    setBusyKey(`run:${row.automation.id}`);
    setError(null);
    try {
      await api.runLookaheadTaskAutomation(row.planId, row.taskId, row.automation.id);
      await loadControl(projectId, buildingId || undefined, row.planId);
      setBanner(`Gestión enviada a ${row.automation.targetName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo despachar la automatización.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAdvanceAutomation(
    row: LookaheadControlRestrictionRow,
    action: 'SIMULATE_CONTACT_REPLY' | 'NO_ANSWER_NEXT_CHANNEL',
    replyText?: string,
  ) {
    if (!row.automation) return;
    setBusyKey(`auto:${row.automation.id}:${action}`);
    setError(null);
    try {
      await api.advanceLookaheadTaskAutomation(row.planId, row.taskId, row.automation.id, {
        action,
        replyText: replyText?.trim() || undefined,
      });
      setCustomReplyDraft('');
      await loadControl(projectId, buildingId || undefined, row.planId);
      setBanner(
        action === 'SIMULATE_CONTACT_REPLY'
          ? 'Respuesta del destinatario recibida y procesada por el agente.'
          : 'Escalado al siguiente canal de la escalera omnicanal.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo avanzar la gestión.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleApproveRelease(row: LookaheadControlRestrictionRow) {
    setBusyKey(`release:${row.constraint.id}`);
    setError(null);
    try {
      await api.resolveLookaheadConstraint(row.planId, row.taskId, row.constraint.id, true);
      await loadControl(projectId, buildingId || undefined, row.planId);
      setBanner(`Restricción "${row.constraint.title}" marcada como subsanada.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo liberar la restricción.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTaskStatusChange(
    targetPlanId: string,
    taskId: string,
    completionStatus: LookaheadTaskCompletionStatus,
    delayReason?: string,
    moveToNextWeek?: boolean,
  ) {
    setBusyKey(`task-status:${taskId}`);
    setError(null);
    try {
      await api.updateLookaheadTaskCompletion(targetPlanId, taskId, {
        completionStatus,
        delayReason,
        moveToNextWeek,
      });
      setDelayDraft(null);
      await loadControl(projectId, buildingId || undefined, targetPlanId);
      setBanner(
        moveToNextWeek
          ? 'Tarea marcada con atraso y reprogramada a la semana siguiente con tu aprobación.'
          : completionStatus === 'COMPLETED'
            ? 'Tarea registrada como ejecutada en terreno.'
            : 'Estado de tarea actualizado.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la tarea.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTriggerWeeklyCheckin(weekNumber?: number) {
    if (!summary?.activePlan) return;
    setBusyKey('weekly-checkin');
    setError(null);
    try {
      const res = await api.triggerLookaheadWeeklyCheckin(summary.activePlan.id, weekNumber);
      await loadControl(projectId, buildingId || undefined, summary.activePlan.id);
      setBanner(
        `Check-in de cierre semanal enviado por WhatsApp a ${res.targetName} para confirmar cumplimiento.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el check-in semanal.');
    } finally {
      setBusyKey(null);
    }
  }

  const maxWeeklyTasks = useMemo(() => {
    if (!summary?.weeklyProgress.length) return 1;
    return Math.max(1, ...summary.weeklyProgress.map((w) => w.plannedTasks));
  }, [summary]);

  const activePlan = summary?.activePlan || null;
  const selectedRow = useMemo(() => {
    if (!selectedRowId || !summary) return null;
    const all = [
      ...summary.openRestrictions.agentManaged,
      ...summary.openRestrictions.humanManaged,
      ...summary.openRestrictions.unassigned,
    ];
    return all.find((r) => r.constraint.id === selectedRowId) || null;
  }, [selectedRowId, summary]);

  return (
    <div className="space-y-5 wrap-normal">
      {/* Top Filter & Actions Bar */}
      <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-4 lg:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[#1C3D8C] flex items-center gap-1.5">
              <Activity className="w-4 h-4" />
              <span>Seguimiento y Control Operativo</span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#132347] mt-0.5">
              Gestiones del Agente, Impacto Económico y Avance Semanal
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activePlan ? (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handleTriggerWeeklyCheckin()}
                className="h-9 px-3.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {busyKey === 'weekly-checkin' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CalendarCheck2 className="w-4 h-4" />
                )}
                <span>Enviar Check-in Cierre Semanal (WA)</span>
              </button>
            ) : null}

            {onOpenCopilot ? (
              <button
                type="button"
                onClick={onOpenCopilot}
                className="h-9 px-3.5 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#FAF9F6] text-[#132347] text-[12.5px] font-medium inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#1C3D8C]" />
                <span>Consultar Copiloto</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Selectors: Project -> Building -> Plan (using DropdownSelect for clean single-line layout) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#EFEDE7]">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1">
              Proyecto / Obra
            </label>
            <DropdownSelect
              fullWidth
              ariaLabel="Proyecto / Obra"
              value={projectId}
              options={projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
              onChange={(val) => {
                setProjectId(val);
                setBuildingId('');
                setPlanId('');
              }}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1">
              Edificio
            </label>
            <DropdownSelect
              fullWidth
              ariaLabel="Edificio"
              value={buildingId}
              options={
                selectedProject && selectedProject.buildings.length > 0
                  ? selectedProject.buildings.map((b) => ({
                      value: b.id,
                      label: `${b.code} · ${b.name}`,
                    }))
                  : [{ value: '', label: 'Obra general' }]
              }
              onChange={(val) => {
                setBuildingId(val);
                setPlanId('');
              }}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1">
              Planificación seleccionada
            </label>
            <DropdownSelect
              fullWidth
              ariaLabel="Planificación seleccionada"
              disabled={!summary?.plansHistory.length}
              value={activePlan?.id || ''}
              options={
                summary?.plansHistory.length
                  ? summary.plansHistory.map((p) => ({
                      value: p.id,
                      label: `${p.title} (Sem. ${p.startWeekNumber}–${p.endWeekNumber})`,
                    }))
                  : [{ value: '', label: 'Sin planificaciones cargadas' }]
              }
              onChange={(val) => setPlanId(val)}
            />
          </div>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="px-4 py-3 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] text-[#B42318] text-[13px] flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {banner ? (
        <div className="px-4 py-2.5 rounded-[6px] bg-[#EDF7F1] border border-[#B7E1C8] text-[#157347] text-[13px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-10 text-center text-[13.5px] text-[#4B525E]">
          Cargando estado de agentes, restricciones e impacto económico…
        </div>
      ) : !summary || !activePlan ? (
        <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-10 text-center space-y-3">
          <Building2 className="w-6 h-6 text-[#132347] mx-auto" />
          <h3 className="text-[16px] font-semibold text-[#132347]">
            No hay una planificación activa en este edificio para monitorear
          </h3>
          <p className="text-[13px] text-[#4B525E] max-w-[460px] mx-auto">
            Ve al módulo de Planificación, carga el Excel de semanas del edificio y activa las
            automatizaciones de sus tareas para iniciar el seguimiento.
          </p>
        </div>
      ) : (
        <>
          {/* ==================== PILLAR B: FINANCIAL IMPACT (CLP) & WEEKLY CHART ==================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Financial Quantification Ledger (5 cols) */}
            <div className="lg:col-span-5 bg-white border border-[#E2E0D8] rounded-[10px] p-5 flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[#B42318] flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5" />
                    <span>Cuantificación Económica y Plazo</span>
                  </div>
                  <span className="text-[11.5px] font-numeric text-[#6B7280]">
                    Costo diario obra: {formatClp(summary.financialImpact.siteFixedDailyClp)}
                  </span>
                </div>

                <div className="mt-3 p-3.5 rounded-[8px] bg-[#FEF3F2] border border-[#FECDCA]">
                  <div className="text-[12px] font-medium text-[#B42318]">
                    Exposición actual en riesgo por restricciones abiertas
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[22px] font-bold font-numeric whitespace-nowrap text-[#B42318]">
                      {formatClp(summary.financialImpact.preventiveRiskClp)}
                    </span>
                    <span className="font-numeric text-[12.5px] font-semibold whitespace-nowrap text-[#B42318]">
                      {summary.financialImpact.preventiveRiskDays} días en riesgo
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 mt-2.5">
                  <div className="p-3 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                    <div className="text-[11.5px] text-[#4B525E]">Impacto atraso confirmado</div>
                    <div className="text-[16px] font-bold font-numeric whitespace-nowrap text-[#17191C] mt-0.5">
                      {formatClp(summary.financialImpact.actualDelayClp)}
                    </div>
                    <div className="text-[11px] font-numeric text-[#6B7280]">
                      {summary.financialImpact.actualDelayDays} días ·{' '}
                      {summary.financialImpact.delayedTasksCount} tarea(s)
                    </div>
                  </div>

                  <div className="p-3 rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8]">
                    <div className="text-[11.5px] text-[#157347]">Costo protegido (liberado)</div>
                    <div className="text-[16px] font-bold font-numeric whitespace-nowrap text-[#157347] mt-0.5">
                      {formatClp(summary.financialImpact.protectedClp)}
                    </div>
                    <div className="text-[11px] font-numeric text-[#087661]">
                      {summary.openRestrictions.releasedCount} de{' '}
                      {summary.openRestrictions.totalCount} subsanadas
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#EFEDE7] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                {onOpenPlan ? (
                  <button
                    type="button"
                    onClick={() => onOpenPlan(activePlan.id)}
                    className="font-medium text-[#1C3D8C] hover:underline inline-flex items-center gap-1"
                  >
                    <span>Editar automatizaciones del plan</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                ) : null}

                {onOpenCpmSimulator ? (
                  <button
                    type="button"
                    onClick={() => onOpenCpmSimulator(summary.projectId)}
                    className="font-medium text-[#4B525E] hover:text-[#132347] inline-flex items-center gap-1"
                  >
                    <span>Ver Carta Gantt CPM</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Weekly Bar Chart: Tareas Planificadas vs Ejecutadas (7 cols) */}
            <div className="lg:col-span-7 bg-white border border-[#E2E0D8] rounded-[10px] p-5 flex flex-col justify-between space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[#1C3D8C] flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Control de Avance por Semana</span>
                  </div>
                  <h3 className="text-[15.5px] font-semibold text-[#132347] mt-0.5">
                    Tareas Planificadas vs. Tareas Ejecutadas
                  </h3>
                </div>

                <div className="flex items-center gap-3 text-[11.5px] text-[#4B525E]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#132347]" />
                    Planificadas
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#157347]" />
                    Ejecutadas
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#B42318]" />
                    Atrasadas
                  </span>
                </div>
              </div>

              {/* Crisp Architectural Column Chart (X = Weeks, Y = Tasks Qty) */}
              <div className="pt-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 items-end">
                  {summary.weeklyProgress.map((w) => {
                    const plannedHeightPct = Math.round((w.plannedTasks / maxWeeklyTasks) * 100);
                    const completedHeightPct = Math.round(
                      (w.completedTasks / maxWeeklyTasks) * 100,
                    );
                    const delayedHeightPct = Math.round((w.delayedTasks / maxWeeklyTasks) * 100);

                    return (
                      <div
                        key={w.weekNumber}
                        className="p-3 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] space-y-2"
                      >
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="font-numeric font-semibold text-[#132347]">
                            {w.calendarWeekLabel} (S{w.weekNumber})
                          </span>
                          <span className="font-numeric text-[11.5px] text-[#4B525E]">
                            {w.completedTasks}/{w.plannedTasks}
                          </span>
                        </div>

                        {/* Vertical Bar Pair */}
                        <div className="h-[104px] bg-white border border-[#E2E0D8] rounded-[6px] px-3 pt-4 pb-2 flex items-end justify-center gap-2.5">
                          <div className="flex flex-col items-center justify-end h-full w-6">
                            <span className="text-[10.5px] font-numeric font-semibold text-[#132347] mb-0.5">
                              {w.plannedTasks}
                            </span>
                            <div
                              style={{ height: `${Math.max(12, plannedHeightPct)}%` }}
                              className="w-full rounded-t-[3px] bg-[#132347]"
                              title={`Planificadas: ${w.plannedTasks}`}
                            />
                          </div>

                          <div className="flex flex-col items-center justify-end h-full w-6">
                            <span className="text-[10.5px] font-numeric font-semibold text-[#157347] mb-0.5">
                              {w.completedTasks}
                            </span>
                            <div
                              style={{
                                height: `${w.completedTasks > 0 ? Math.max(12, completedHeightPct) : 4}%`,
                              }}
                              className={`w-full rounded-t-[3px] ${
                                w.completedTasks > 0 ? 'bg-[#157347]' : 'bg-[#E2E0D8]'
                              }`}
                              title={`Ejecutadas: ${w.completedTasks}`}
                            />
                          </div>

                          {w.delayedTasks > 0 ? (
                            <div className="flex flex-col items-center justify-end h-full w-6">
                              <span className="text-[10.5px] font-numeric font-semibold text-[#B42318] mb-0.5">
                                {w.delayedTasks}
                              </span>
                              <div
                                style={{ height: `${Math.max(12, delayedHeightPct)}%` }}
                                className="w-full rounded-t-[3px] bg-[#B42318]"
                                title={`Atrasadas: ${w.delayedTasks}`}
                              />
                            </div>
                          ) : null}
                        </div>

                        <div className="text-[11px] text-[#6B7280] flex items-center justify-between">
                          <span>{formatDateEs(w.startDate)}</span>
                          <span className="font-numeric">
                            {w.restrictionsReleased}/{w.restrictionsTotal} lib.
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* ==================== PILLAR A: UNRESOLVED RESTRICTIONS & AGENT TASKS ==================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Agent-Managed Restrictions (7 cols) */}
            <div className="lg:col-span-7 bg-white border border-[#E2E0D8] rounded-[10px] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E2E0D8] flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-[15.5px] font-semibold text-[#132347]">
                    Tareas del Agente IA para Subsanar Restricciones
                  </h3>
                  <p className="text-[12px] text-[#6B7280]">
                    Seguimiento omnicanal (WhatsApp, llamadas y correo) vinculado a{' '}
                    {activePlan.title}
                  </p>
                </div>
                <span className="shrink-0 whitespace-nowrap px-2.5 py-0.5 rounded-[4px] bg-[#EBF0FA] text-[#1C3D8C] font-numeric text-[12px] font-semibold">
                  {summary.openRestrictions.agentManaged.length} activas
                </span>
              </div>

              {summary.openRestrictions.agentManaged.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[#4B525E]">
                  No quedan restricciones delegadas al agente pendientes de liberación.
                </div>
              ) : (
                <div className="divide-y divide-[#E2E0D8]">
                  {summary.openRestrictions.agentManaged.map((row) => {
                    const m = row.mission;
                    const badge = m
                      ? MISSION_BADGE[m.status] || MISSION_BADGE.IN_PROGRESS
                      : {
                          label: 'Pendiente de disparo',
                          cls: 'bg-[#FAF9F6] text-[#4B525E] border-[#C8C5BA]',
                        };

                    return (
                      <div key={row.constraint.id} className="p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#6B7280]">
                              <span className="font-numeric font-semibold text-[#132347]">
                                Sem. {row.calendarWeekNumber} (S{row.weekNumber})
                              </span>
                              <span>·</span>
                              <span className="font-mono text-[#1C3D8C]">{row.taskWbs}</span>
                              <span>{row.taskName}</span>
                            </div>
                            <div className="text-[14px] font-semibold text-[#132347] mt-0.5">
                              {row.constraint.title}
                            </div>
                            {row.automation ? (
                              <div className="text-[12.5px] text-[#4B525E] mt-0.5">
                                <strong>Gestión:</strong> {row.automation.name} →{' '}
                                <span className="text-[#132347] font-medium">
                                  {row.automation.targetName} ({row.automation.targetRoleLabel})
                                </span>
                              </div>
                            ) : null}
                          </div>

                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-semibold ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                            {row.constraint.riskClp > 0 ? (
                              <span className="text-[11px] font-numeric font-semibold text-[#B42318]">
                                +{row.constraint.riskDays}d · {formatClp(row.constraint.riskClp)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {/* Visual Channel Ladder (homologated with /automatizaciones) */}
                        {row.automation && row.automation.channels.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {row.automation.channels.map((ch, chIdx) => {
                              const isCurrent = m
                                ? m.currentChannel === ch && m.status !== 'ACHIEVED'
                                : chIdx === 0;
                              const isAchieved =
                                m?.status === 'ACHIEVED' &&
                                (m.currentChannel === ch || chIdx === 0);
                              return (
                                <div key={`${ch}-${chIdx}`} className="inline-flex items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                                      isAchieved
                                        ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347] font-semibold'
                                        : isCurrent
                                          ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C] font-semibold'
                                          : 'bg-white border-[#E2E0D8] text-[#6B7280]'
                                    }`}
                                  >
                                    <ChannelIcon channel={ch} />
                                    <span>
                                      {chIdx + 1}. {CHANNEL_LABEL_ES[ch] || ch}
                                    </span>
                                  </span>
                                  {chIdx < row.automation!.channels.length - 1 ? (
                                    <ArrowRight className="w-3 h-3 text-[#C8C5BA]" />
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Latest omnichannel attempt / reply */}
                        {m && m.attempts.length > 0 ? (
                          <div className="rounded-[6px] bg-[#FAF9F6] border border-[#E2E0D8] p-3 space-y-1.5 text-[12px]">
                            <div className="flex items-center justify-between gap-2 text-[#132347] font-semibold">
                              <span className="inline-flex items-center gap-1.5">
                                <ChannelIcon channel={m.attempts[0].channel} />
                                <span>
                                  Canal {m.attempts[0].channel} → {m.attempts[0].recipient}
                                </span>
                              </span>
                              <span className="text-[11px] font-normal text-[#6B7280]">
                                {new Date(m.attempts[0].createdAt).toLocaleTimeString('es-CL', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <div className="text-[#4B525E] line-clamp-2">
                              {m.outcomeSummary || m.attempts[0].outboundPayload}
                            </div>
                            {m.attempts[0].responseSummary ? (
                              <div className="text-[#157347] font-medium bg-[#EDF7F1] border border-[#B7E1C8] rounded-[4px] px-2.5 py-1.5">
                                Respuesta capturada: {m.attempts[0].responseSummary}
                              </div>
                            ) : null}
                          </div>
                        ) : row.automation ? (
                          <div className="text-[12px] text-[#4B525E] bg-[#FAF9F6] border border-[#E2E0D8] rounded-[6px] px-3 py-2">
                            Instrucción lista: {row.automation.objectivePrompt}
                          </div>
                        ) : null}

                        {/* Action controls */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {!m && row.automation ? (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() => void handleRunAutomationNow(row)}
                                className="h-7 px-2.5 rounded-[5px] bg-[#132347] text-white text-[11.5px] font-medium inline-flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" />
                                <span>Disparar agente ahora</span>
                              </button>
                            ) : null}

                            {m && m.status !== 'ACHIEVED' && row.automation ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void handleAdvanceAutomation(row, 'SIMULATE_CONTACT_REPLY')
                                  }
                                  className="h-7 px-2.5 whitespace-nowrap rounded-[5px] border border-[#C8C5BA] bg-white hover:bg-[#FAF9F6] text-[#132347] text-[11.5px] font-medium inline-flex items-center gap-1"
                                >
                                  <RefreshCw className="w-3 h-3 shrink-0" />
                                  <span>Simular respuesta</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void handleAdvanceAutomation(row, 'NO_ANSWER_NEXT_CHANNEL')
                                  }
                                  className="h-7 px-2.5 whitespace-nowrap rounded-[5px] border border-[#C8C5BA] bg-white hover:bg-[#FAF9F6] text-[#4B525E] text-[11.5px] font-medium inline-flex items-center gap-1"
                                >
                                  <SkipForward className="w-3 h-3 shrink-0" />
                                  <span>Escalar canal</span>
                                </button>
                              </>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => {
                                setCustomReplyDraft('');
                                setSelectedRowId(row.constraint.id);
                              }}
                              className="h-7 px-2.5 whitespace-nowrap rounded-[5px] border border-[#C8C5BA] bg-white hover:border-[#1C3D8C] text-[#17191C] text-[11.5px] font-medium"
                            >
                              Ver detalle ({m?.attempts.length || 0})
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleApproveRelease(row)}
                            className="h-7 px-3 whitespace-nowrap rounded-[5px] bg-[#157347] hover:bg-[#087661] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>Aprobar liberación</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Human-Managed Restrictions with AI Reminders + Weekly Field Task Closure (5 cols) */}
            <div className="lg:col-span-5 space-y-5">
              {/* Chief's own pending restrictions with active reminders */}
              <div className="bg-white border border-[#E2E0D8] rounded-[10px] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E0D8] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-[#B84A0E]" />
                    <h3 className="text-[14.5px] font-semibold text-[#132347]">
                      Mis Gestiones con Recordatorio IA
                    </h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#FDF3EC] text-[#B84A0E] font-numeric text-[11.5px] font-semibold">
                    {summary.openRestrictions.humanManaged.length +
                      summary.openRestrictions.unassigned.length}
                  </span>
                </div>

                {summary.openRestrictions.humanManaged.length +
                  summary.openRestrictions.unassigned.length ===
                0 ? (
                  <div className="p-6 text-center text-[12.5px] text-[#6B7280]">
                    Sin restricciones propias pendientes para el Jefe de Obra.
                  </div>
                ) : (
                  <div className="divide-y divide-[#E2E0D8]">
                    {[
                      ...summary.openRestrictions.humanManaged,
                      ...summary.openRestrictions.unassigned,
                    ].map((row) => (
                      <div key={row.constraint.id} className="p-4 space-y-2">
                        <div className="text-[11.5px] text-[#6B7280]">
                          Sem. {row.calendarWeekNumber} · {row.taskName}
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#132347]">
                          {row.constraint.title}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          {row.automation ? (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleRunAutomationNow(row)}
                              className="h-7 px-2.5 rounded-[5px] border border-[#F5CBB0] bg-[#FDF3EC] text-[#B84A0E] text-[11.5px] font-medium inline-flex items-center gap-1"
                            >
                              <Send className="w-3 h-3" />
                              <span>Recordarme por WhatsApp</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#6B7280]">Gestión manual</span>
                          )}

                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleApproveRelease(row)}
                            className="h-7 px-2.5 rounded-[5px] bg-[#157347] text-white text-[11.5px] font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3 h-3" />
                            <span>Subsanada</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Pillar C: Weekly Execution Closure & HITL Reprogramming */}
              <div className="bg-white border border-[#E2E0D8] rounded-[10px] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E0D8] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#1C3D8C]" />
                    <h3 className="text-[14.5px] font-semibold text-[#132347]">
                      Cierre Semanal de Tareas (Terreno)
                    </h3>
                  </div>
                  <span className="text-[11px] text-[#6B7280]">Aprobación humana</span>
                </div>

                <div className="divide-y divide-[#E2E0D8]">
                  {activePlan.tasks.map((t) => (
                    <div key={t.id} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-numeric font-semibold text-[#6B7280]">
                            Sem. {t.calendarWeekNumber} (S{t.weekNumber}) · {t.wbsCode}
                          </div>
                          <div className="text-[13px] font-semibold text-[#132347] truncate">
                            {t.name}
                          </div>
                          {t.delayReason ? (
                            <div className="text-[11.5px] text-[#B42318] mt-0.5">
                              Motivo: {t.delayReason}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              void handleTaskStatusChange(activePlan.id, t.id, 'COMPLETED')
                            }
                            className={`h-7 px-2.5 rounded-[5px] text-[11px] font-semibold border ${
                              t.completionStatus === 'COMPLETED'
                                ? 'bg-[#157347] text-white border-[#157347]'
                                : 'bg-white text-[#4B525E] border-[#C8C5BA] hover:bg-[#EDF7F1]'
                            }`}
                          >
                            Cumplida
                          </button>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              setDelayDraft({
                                taskId: t.id,
                                taskName: t.name,
                                reason: t.delayReason || '',
                                moveToNextWeek: false,
                              })
                            }
                            className={`h-7 px-2.5 rounded-[5px] text-[11px] font-semibold border ${
                              t.completionStatus === 'DELAYED'
                                ? 'bg-[#B42318] text-white border-[#B42318]'
                                : 'bg-white text-[#4B525E] border-[#C8C5BA] hover:bg-[#FEF3F2]'
                            }`}
                          >
                            No cumplida
                          </button>
                        </div>
                      </div>

                      {delayDraft?.taskId === t.id ? (
                        <div className="p-3 rounded-[6px] bg-[#FEF3F2] border border-[#FECDCA] space-y-2 text-[12px]">
                          <input
                            type="text"
                            placeholder="¿Por qué no se cumplió esta tarea?"
                            value={delayDraft.reason}
                            onChange={(e) =>
                              setDelayDraft({ ...delayDraft, reason: e.target.value })
                            }
                            className="w-full h-8 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[#17191C]"
                          />
                          <label className="flex items-center gap-1.5 text-[11.5px] text-[#132347] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={delayDraft.moveToNextWeek}
                              onChange={(e) =>
                                setDelayDraft({
                                  ...delayDraft,
                                  moveToNextWeek: e.target.checked,
                                })
                              }
                            />
                            <span>
                              Autorizo mover esta tarea a la próxima semana (reprogramación humana)
                            </span>
                          </label>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDelayDraft(null)}
                              className="h-7 px-2.5 rounded-[5px] text-[#4B525E]"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleTaskStatusChange(
                                  activePlan.id,
                                  t.id,
                                  'DELAYED',
                                  delayDraft.reason,
                                  delayDraft.moveToNextWeek,
                                )
                              }
                              className="h-7 px-3 rounded-[5px] bg-[#B42318] text-white font-semibold"
                            >
                              Confirmar
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>

                {summary.weeklyCheckins.length > 0 ? (
                  <div className="px-4 py-3 bg-[#FAF9F6] border-t border-[#E2E0D8] space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Último Check-in Jueves/Viernes enviado</span>
                    </div>
                    <div className="text-[12px] text-[#132347]">
                      {summary.weeklyCheckins[0].title} → {summary.weeklyCheckins[0].targetName}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </>
      )}

      {/* ==================== SLIDE-OVER EVIDENCE DRAWER (HOMOLOGATED WITH /automatizaciones) ==================== */}
      {selectedRow ? (
        <div
          className="fixed inset-0 z-40 flex justify-end"
          style={{ backgroundColor: 'rgba(19, 35, 71, 0.28)' }}
        >
          <div className="w-full max-w-[540px] bg-white h-full overflow-y-auto border-l border-[#E2E0D8] shadow-[-8px_0_24px_rgba(19,35,71,0.12)] flex flex-col">
            <div className="px-6 py-4 border-b border-[#E2E0D8] flex items-center justify-between sticky top-0 bg-white z-10">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#6B7280]">
                  Sem. {selectedRow.calendarWeekNumber} · {selectedRow.taskWbs} ·{' '}
                  {selectedRow.taskName}
                </div>
                <h3 className="text-[16.5px] font-semibold text-[#17191C] truncate">
                  {selectedRow.constraint.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRowId(null)}
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#F6F5F1]"
                aria-label="Cerrar detalle"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 flex-1">
              {selectedRow.automation ? (
                <div className="rounded-[8px] bg-[#F6F5F1] border border-[#E2E0D8] p-4 space-y-2 text-[13px]">
                  <div>
                    <span className="text-[#6B7280]">Automatización:</span>{' '}
                    <strong className="text-[#132347]">{selectedRow.automation.name}</strong>
                  </div>
                  <div>
                    <span className="text-[#6B7280]">Destinatario:</span>{' '}
                    <strong className="text-[#17191C]">{selectedRow.automation.targetName}</strong>{' '}
                    ({selectedRow.automation.targetRoleLabel})
                  </div>
                  <div className="pt-1 border-t border-[#E2E0D8] text-[#17191C]">
                    <strong>Objetivo encargado:</strong> {selectedRow.automation.objectivePrompt}
                  </div>
                </div>
              ) : null}

              {selectedRow.automation ? (
                <div className="rounded-[8px] border border-[#C5D4F2] bg-[#EBF0FA]/45 p-4 space-y-3">
                  <div className="text-[13px] font-semibold text-[#1C3D8C]">
                    Control de gestión y respuesta
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void handleAdvanceAutomation(selectedRow, 'NO_ANSWER_NEXT_CHANNEL')
                      }
                      className="h-9 px-3 rounded-[6px] bg-[#FDF3EC] hover:bg-[#FCE6D6] border border-[#F5CBB0] text-[#B84A0E] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      <span>No contesta → Siguiente canal</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void handleAdvanceAutomation(selectedRow, 'SIMULATE_CONTACT_REPLY')
                      }
                      className="h-9 px-3 rounded-[6px] bg-[#157347] hover:bg-[#115E3A] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Simular respuesta automática</span>
                    </button>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <label className="block text-[12px] font-medium text-[#4B525E]">
                      O escribe qué responde el contacto en este canal:
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={customReplyDraft}
                        onChange={(e) => setCustomReplyDraft(e.target.value)}
                        placeholder="Ej. Confirmado el despacho para mañana a las 08:30..."
                        className="flex-1 h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                      />
                      <button
                        type="button"
                        disabled={busyKey !== null || !customReplyDraft.trim()}
                        onClick={() =>
                          void handleAdvanceAutomation(
                            selectedRow,
                            'SIMULATE_CONTACT_REPLY',
                            customReplyDraft,
                          )
                        }
                        className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] text-white text-[12.5px] font-medium disabled:opacity-45 whitespace-nowrap"
                      >
                        Evaluar
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="space-y-2.5">
                <div className="text-[13px] font-semibold text-[#17191C]">
                  Historial paso a paso por canal ({selectedRow.mission?.attempts.length || 0})
                </div>
                {(selectedRow.mission?.attempts || []).length === 0 ? (
                  <div className="text-[12.5px] text-[#6B7280] bg-[#FAF9F6] border border-[#E2E0D8] rounded-[8px] p-4">
                    Aún no se registran envíos para esta gestión.
                  </div>
                ) : (
                  (selectedRow.mission?.attempts || []).map((att, idx) => (
                    <div
                      key={att.id}
                      className="rounded-[8px] border border-[#E2E0D8] bg-white p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#17191C]">
                          <ChannelIcon channel={att.channel} />
                          <span>
                            Intento {idx + 1}: {CHANNEL_LABEL_ES[att.channel] || att.channel} ·{' '}
                            {att.status}
                          </span>
                        </span>
                        <span className="font-numeric text-[11.5px] text-[#6B7280]">
                          {new Date(att.createdAt).toLocaleTimeString('es-CL', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#6B7280] font-numeric">
                        Destinatario: {att.recipient}
                      </div>
                      <div className="text-[12.5px] text-[#4B525E] whitespace-pre-wrap">
                        {att.outboundPayload}
                      </div>
                      {att.responseSummary ? (
                        <div className="text-[12.5px] text-[#157347] bg-[#EDF7F1] border border-[#B7E1C8] rounded-[5px] px-2.5 py-1.5 font-medium">
                          {att.responseSummary}
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>

              <div className="pt-3 border-t border-[#E2E0D8] flex justify-end">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={async () => {
                    await handleApproveRelease(selectedRow);
                    setSelectedRowId(null);
                  }}
                  className="h-9 px-4 rounded-[6px] bg-[#157347] hover:bg-[#087661] text-white text-[13px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Aprobar liberación de restricción</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
