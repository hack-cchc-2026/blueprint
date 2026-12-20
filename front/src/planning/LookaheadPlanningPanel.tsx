import { FilterField, matchesQuery } from '../industrial/FilterField';
import { LoadingDots } from '../industrial/LoadingDots';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { canReportHse, canSignHse, openHseReport } from '../lib/hse';
import type { AuthUser, LookaheadTask } from '../lib/api';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { reveal } from '../industrial/motion';
import { Jump, jumpTo } from './PlanNavigation';
import { LookaheadTemplatesPanel } from './LookaheadTemplatesPanel';
import {
  AlertTriangle,
  Bot,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChartGantt,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Database,
  HardHat,
  Layers,
  List,
  MessageSquare,
  Package,
  PhoneCall,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  formatClp,
  type LookaheadChecklistTemplate,
  type LookaheadConstraintCategory,
  type LookaheadConstraintItem,
  type LookaheadExecutionMode,
  type LookaheadPlanRecord,
  type LookaheadReleaseStatus,
  type LookaheadUnblockAction,
  type ProjectItem,
} from '../lib/api';

interface LookaheadPlanningPanelProps {
  projects: ProjectItem[];
  user: AuthUser;
}

const CATEGORY_META: Record<
  LookaheadConstraintCategory,
  { label: string; Icon: typeof Package; pillClass: string }
> = {
  MATERIALES: {
    label: 'Materiales · ERP',
    Icon: Package,
    pillClass: 'bg-[#EEF2FF] text-[#1E3A8A] border-[#C7D2FE]',
  },
  MANO_DE_OBRA: {
    label: 'Mano de obra',
    Icon: Users,
    pillClass: 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]',
  },
  SEGURIDAD: {
    label: 'Seguridad (HSE)',
    Icon: HardHat,
    pillClass: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
  },
  TERRENO: {
    label: 'Condiciones terreno',
    Icon: Wrench,
    pillClass: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  },
  ARQUITECTURA: {
    label: 'Arquitectura / Método',
    Icon: Compass,
    pillClass: 'bg-[#F5F3FF] text-[#5B21B6] border-[#DDD6FE]',
  },
};

const STATUS_META: Record<
  LookaheadReleaseStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  LIBERADA: {
    label: 'Liberada',
    badgeClass: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
    dotClass: 'bg-[#10B981]',
  },
  EN_GESTION: {
    label: 'En gestión agéntica',
    badgeClass: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    dotClass: 'bg-[#3B82F6]',
  },
  BLOQUEADA: {
    label: 'Bloqueada',
    badgeClass: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
    dotClass: 'bg-[#EF4444]',
  },
  PENDIENTE: {
    label: 'Pendiente',
    badgeClass: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
    dotClass: 'bg-[#F59E0B]',
  },
};

const ACTION_LABELS: Record<LookaheadUnblockAction, string> = {
  VERIFY_ERP: 'Consultar ERP',
  CALL_SUPPLIER: 'Llamar proveedor / bodega',
  WHATSAPP_SUBCONTRACTOR: 'WhatsApp subcontratista',
  CALL_SUBCONTRACTOR: 'Llamar subcontratista',
  CALL_FIELD_CHIEF: 'Llamar Jefe de Obra',
  WHATSAPP_FIELD_CHIEF: 'WhatsApp Jefe de Obra',
  MARK_RELEASED: 'Marcar liberada',
};

function getQuickActions(
  item: LookaheadConstraintItem,
  executionMode: LookaheadExecutionMode,
): LookaheadUnblockAction[] {
  if (item.category === 'MATERIALES') {
    return ['VERIFY_ERP', 'CALL_SUPPLIER', 'MARK_RELEASED'];
  }
  if (item.category === 'MANO_DE_OBRA') {
    return executionMode === 'SUBCONTRATISTA'
      ? ['WHATSAPP_SUBCONTRACTOR', 'CALL_SUBCONTRACTOR', 'CALL_FIELD_CHIEF', 'MARK_RELEASED']
      : ['CALL_FIELD_CHIEF', 'WHATSAPP_FIELD_CHIEF', 'MARK_RELEASED'];
  }
  return ['CALL_FIELD_CHIEF', 'WHATSAPP_FIELD_CHIEF', 'MARK_RELEASED'];
}

function state(task: LookaheadTask) {
  if (task.hseBlocks?.length) return 'Bloqueada';
  const active = task.constraints.filter(c => c.approvalStatus === 'APPROVED');
  if (active.some(c => c.releaseStatus === 'BLOQUEADA')) return 'Bloqueada';
  return active.length && active.every(c => c.releaseStatus === 'LIBERADA') ? 'Lista' : 'Pendiente';
}
const responsible = (task: LookaheadTask) => task.owner || (task.executionMode === 'SUBCONTRATISTA' ? 'Subcontratista' : 'Jefatura de obra');

interface ConstraintDraft {
  open: boolean;
  category: LookaheadConstraintCategory;
  title: string;
  detail: string;
  saveToTemplate: boolean;
}
const emptyDraft: ConstraintDraft = { open: false, category: 'ARQUITECTURA', title: '', detail: '', saveToTemplate: false };

export function LookaheadPlanningPanel({ projects, user }: LookaheadPlanningPanelProps) {
  const { search, hash, key } = useLocation();
  const params = new URLSearchParams(search);
  const requestedProject = projects.find(p => p.id === params.get('projectId'))?.id;
  const requestedTask = params.get('task');
  const [projectId, setProjectId] = useState(requestedProject || projects[0]?.id || '');
  const [buildingId, setBuildingId] = useState('');
  const [history, setHistory] = useState<LookaheadPlanRecord[]>([]);
  const [revisionId, setRevisionId] = useState('');
  const [week, setWeek] = useState('');
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [query, setQuery] = useState('');
  const generation = useRef(0);
  const [plan, setPlan] = useState<LookaheadPlanRecord | null>(null);
  const [templates, setTemplates] = useState<LookaheadChecklistTemplate[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string>(requestedTask || '');
  const [loading, setLoading] = useState(Boolean(projectId));
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busy = loading || busyKey !== null;
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, ConstraintDraft>>({});

  const selectedProject = projects.find((p) => p.id === projectId) ?? projects[0];
  const buildings = selectedProject?.buildings ?? [];

  function clearFilters() {
    setQuery('');
    setWeek('');
    setStatus('');
    setOwner('');
  }

  function switchProject(id: string) {
    // Only a changed ID starts a new read. Preserve the current plan and drafts otherwise.
    if (id === projectId) return;
    setLoading(true);
    setPlan(null);
    setProjectId(id);
    setBuildingId('');
    setRevisionId('');
    setHistory([]);
    setDrafts({});
    clearFilters();
    setBanner(null);
  }

  // Opening a previous chat result can revisit the same URL after filtering
  // or changing projects. Apply it once per visit, preserving same-site drafts.
  const lastVisit = useRef(key);
  useLayoutEffect(() => {
    if (lastVisit.current === key) return;
    lastVisit.current = key;
    if (requestedProject && requestedProject !== projectId) switchProject(requestedProject);
    if (requestedTask) {
      clearFilters();
      setSelectedTaskId(requestedTask);
    }
  }, [key, requestedProject, requestedTask, projectId]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!projectId && projects[0]?.id) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  useEffect(() => {
    const nextBuildings = projects.find((p) => p.id === projectId)?.buildings ?? [];
    if (!nextBuildings.some((b) => b.id === buildingId)) {
      setBuildingId('');
    }
  }, [projectId, projects, buildingId]);

  const loadData = useCallback(async (targetProjectId: string) => {
    if (!targetProjectId) {
      setPlan(null);
      setLoading(false);
      return;
    }
    const ticket = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const [plans, tpls] = await Promise.all([
        api.listLookaheadPlans(targetProjectId, buildingId || undefined),
        api.listLookaheadTemplates(),
      ]);
      if (ticket !== generation.current) return;
      setTemplates(tpls);
      setHistory(plans);
      const current = plans.find(p => p.id === revisionId) ?? plans[0] ?? null;
      setPlan(current);
      if (current?.tasks.length) {
        setSelectedTaskId((prev) =>
          current.tasks.some((t) => t.id === prev) ? prev : current.tasks[0].id,
        );
      } else {
        setSelectedTaskId('');
      }
    } catch (err) {
      if (ticket === generation.current) setError(err instanceof Error ? err.message : 'No se pudo cargar la planificación.');
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }, [buildingId, revisionId]);

  useEffect(() => {
    void loadData(projectId);
    const refresh = () => { void loadData(projectId); };
    const onSse = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.type === 'hse_alert' && detail.projectId === projectId) refresh();
    };
    window.addEventListener('destraba:sse-event', onSse);
    window.addEventListener('destraba:stream-open', refresh);
    return () => {
      generation.current++;
      window.removeEventListener('destraba:sse-event', onSse);
      window.removeEventListener('destraba:stream-open', refresh);
    };
  }, [projectId, buildingId, loadData]);

  const weeks = Array.from({ length: plan?.horizonWeeks ?? 0 }, (_, i) => (plan?.startWeekNumber ?? 1) + i);
  const visibleTasks = (plan?.tasks ?? []).filter(t =>
    (!week || t.weekNumber === Number(week)) && (!status || state(t) === status) && (!owner || responsible(t) === owner)
    && matchesQuery(query, [t.wbsCode, t.name, t.zone, responsible(t)]))
    .sort((a, b) => a.weekNumber - b.weekNumber);
  const selectedTask = visibleTasks.find(t => t.id === selectedTaskId) || visibleTasks[0] || null;
  const taskIndex = selectedTask ? visibleTasks.indexOf(selectedTask) : -1;

  // Search, filtering and stepping between tasks must never carry a draft to a different task.
  const draft = selectedTask ? drafts[selectedTask.id] ?? emptyDraft : emptyDraft;
  function updateDraft(changes: Partial<ConstraintDraft>) {
    if (!selectedTask) return;
    setDrafts(previous => ({
      ...previous,
      [selectedTask.id]: { ...(previous[selectedTask.id] ?? emptyDraft), ...changes },
    }));
  }

  const checklist = useRef<HTMLDivElement>(null);
  const currentRow = useRef<HTMLButtonElement>(null);
  const taskNavigation = useRef<'row' | 'step' | null>(null);
  function openChecklist(task: LookaheadTask, source: 'row' | 'step') {
    if (task.id === selectedTask?.id) {
      jumpTo(checklist.current);
      return;
    }
    taskNavigation.current = source;
    setSelectedTaskId(task.id);
  }
  useLayoutEffect(() => {
    if (!taskNavigation.current) return;
    if (taskNavigation.current === 'row') jumpTo(checklist.current);
    taskNavigation.current = null;
    return reveal(checklist.current);
  }, [selectedTask?.id]);
  useEffect(() => {
    if (loading || hash !== '#checklist') return;
    const frame = requestAnimationFrame(() => checklist.current?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [loading, hash, key]);

  const stats = useMemo(() => {
    if (!plan) {
      return { total: 0, released: 0, inProgress: 0, blocked: 0, pendingReview: 0, pct: 0 };
    }
    let total = 0;
    let released = 0;
    let inProgress = 0;
    let blocked = 0;
    let pendingReview = 0;

    for (const task of plan.tasks) {
      for (const c of task.constraints) {
        if (c.approvalStatus === 'REJECTED') continue;
        if (c.approvalStatus === 'PENDING_REVIEW') {
          pendingReview += 1;
          continue;
        }
        total += 1;
        if (c.releaseStatus === 'LIBERADA') released += 1;
        else if (c.releaseStatus === 'EN_GESTION') inProgress += 1;
        else if (c.releaseStatus === 'BLOQUEADA') blocked += 1;
      }
    }
    return {
      total,
      released,
      inProgress,
      blocked,
      pendingReview,
      pct: total > 0 ? Math.round((released / total) * 100) : 0,
    };
  }, [plan]);

  const learnedTotal = useMemo(
    () => templates.reduce((acc, t) => acc + t.learnedCount, 0),
    [templates],
  );

  async function handleLoadBathroomDemo() {
    if (!projectId) return;
    setBusyKey('demo');
    setError(null);
    setBanner(null);
    try {
      const created = await api.createBathroomDemoPlan(projectId, buildingId || undefined);
      clearFilters();
      setDrafts({});
      setHistory(previous => buildingId ? [created, ...previous] : [created]);
      setRevisionId('');
      setPlan(created);
      setSelectedTaskId(created.tasks[0]?.id || '');
      const tpls = await api.listLookaheadTemplates();
      setTemplates(tpls);
      setBanner(
        'Planificación de 3 semanas (Terminación Baño) cargada, cruzada con ERP y enriquecida con sugerencias IA.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar la demo.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleFileUpload(file: File | null) {
    if (!file || !projectId) return;
    setBusyKey('upload');
    setError(null);
    setBanner(null);
    try {
      const created = await api.uploadLookaheadPlan(projectId, file, buildingId || undefined);
      clearFilters();
      setDrafts({});
      setHistory(previous => buildingId ? [created, ...previous] : [created]);
      setRevisionId('');
      setPlan(created);
      setSelectedTaskId(created.tasks[0]?.id || '');
      const tpls = await api.listLookaheadTemplates();
      setTemplates(tpls);
      setBanner(
        `Planificación "${file.name}" procesada: ${created.tasks.length} tareas con checklist de restricciones y cruce ERP.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el archivo.');
    } finally {
      setBusyKey(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleModeChange(mode: LookaheadExecutionMode) {
    if (!plan || !selectedTask || selectedTask.executionMode === mode) return;
    setBusyKey(`mode:${selectedTask.id}`);
    setError(null);
    try {
      const updated = await api.updateLookaheadTaskMode(plan.id, selectedTask.id, mode);
      setPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar la modalidad.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleReview(
    constraintId: string,
    decision: 'APPROVE' | 'REJECT',
  ) {
    if (!plan || !selectedTask) return;
    setBusyKey(`review:${constraintId}`);
    setError(null);
    try {
      const updated = await api.reviewLookaheadConstraint(
        plan.id,
        selectedTask.id,
        constraintId,
        decision,
        true,
      );
      setPlan(updated);
      const tpls = await api.listLookaheadTemplates();
      setTemplates(tpls);
      if (decision === 'APPROVE') {
        setBanner('Restricción aprobada y guardada en la plantilla base para futuras obras.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la sugerencia.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUnblock(
    constraintId: string,
    action: LookaheadUnblockAction,
  ) {
    if (!plan || !selectedTask) return;
    setBusyKey(`unblock:${constraintId}:${action}`);
    setError(null);
    try {
      const updated = await api.triggerLookaheadUnblock(
        plan.id,
        selectedTask.id,
        constraintId,
        action,
      );
      setPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la automatización.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddConstraint(e: React.FormEvent) {
    e.preventDefault();
    if (!plan || !selectedTask || !draft.title.trim()) return;
    setBusyKey('add-manual');
    setError(null);
    try {
      const updated = await api.addLookaheadConstraint(plan.id, selectedTask.id, {
        category: draft.category,
        title: draft.title.trim(),
        detail: draft.detail.trim() || undefined,
        saveToTemplate: draft.saveToTemplate,
      });
      setPlan(updated);
      const tpls = await api.listLookaheadTemplates();
      setTemplates(tpls);
      updateDraft({ title: '', detail: '', open: false });
      setBanner(
        draft.saveToTemplate
          ? 'Restricción agregada al checklist y aprendida en la plantilla base.'
          : 'Restricción agregada al checklist.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar la restricción.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMoreAiSuggestions() {
    if (!plan || !selectedTask) return;
    setBusyKey(`suggest:${selectedTask.id}`);
    setError(null);
    try {
      const updated = await api.suggestLookaheadConstraints(plan.id, selectedTask.id);
      setPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron generar sugerencias.');
    } finally {
      setBusyKey(null);
    }
  }

  const pendingReviewItems = useMemo(
    () =>
      (selectedTask?.constraints || []).filter(
        (c) => c.approvalStatus === 'PENDING_REVIEW',
      ),
    [selectedTask],
  );

  const activeChecklistItems = useMemo(
    () =>
      (selectedTask?.constraints || []).filter(
        (c) => c.approvalStatus === 'APPROVED',
      ),
    [selectedTask],
  );

  return (
    <div id="plan-tres-semanas" tabIndex={-1} className="space-y-6 min-w-0 [overflow-wrap:break-word]">
      <div className="dx-jumps md:w-fit" role="group" aria-label="Ir a una sección de planificación">
        {plan && <Jump id="partidas"><List size={17} /> Partidas ({plan.tasks.length})</Jump>}
        <Jump id="portafolio-obras"><ChartGantt size={17} /> Gantt y presupuesto</Jump>
      </div>
      {/* Header & Controls Bar */}
      <div className="dx-lookahead bg-white border border-[#E2E0D8] rounded-[10px] p-4 lg:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-[#1C3D8C]">
              <ClipboardCheck className="w-4 h-4" />
              <span>Last Planner System · {plan ? `${plan.horizonWeeks} ${plan.horizonWeeks === 1 ? 'semana' : 'semanas'}` : 'Lookahead'}</span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#132347] mt-1">
              Planificación a corto plazo y chequeo de restricciones
            </h2>
            <p className="text-[13.5px] text-[#4B525E] mt-0.5 max-w-[740px]">
              Al subir el plan, dextraba genera el checklist y compara los materiales con bodega.
              Las restricciones afectan el cálculo CPM al vincularlas con partidas de la Gantt.
            </p>
          </div>

          {plan?.erpSummary ? (
            <div className="px-3.5 py-2.5 rounded-[8px] bg-[#F8FAFC] border border-[#CBD5E1] text-[12px] min-w-0 max-w-full">
              <div className="flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <Database className="w-3.5 h-3.5 text-[#059669]" />
                <span>{plan.erpSummary.systemName}</span>
                <span className="ml-auto inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10.5px] font-semibold">
                  {plan.erpSummary.connected ? 'Conectado' : 'Local'}
                </span>
              </div>
              <div className="mt-1.5 text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
                <span>
                  Presupuesto Mat.:{' '}
                  <strong className="text-[#0F172A]">
                    {formatClp(plan.erpSummary.materialsAvailableClp)}
                  </strong>
                </span>
                <span>
                  Bodega: <strong className="text-[#0F172A]">{plan.erpSummary.skuCount} SKUs</strong>
                </span>
                <span>
                  OC abiertas:{' '}
                  <strong className="text-[#0F172A]">{plan.erpSummary.openPoCount}</strong>
                </span>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-end gap-2.5 pt-3 border-t border-[#ECEAE2]">
          <label className="flex flex-col gap-1 min-w-0 max-w-full">
            <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6B7280]">Obra</span>
            <div className="flex items-center gap-2 min-w-0 max-w-full">
              <Building2 className="w-4 h-4 text-[#6B7280] shrink-0" />
              <select
                aria-label="Seleccionar obra"
                value={projectId}
                disabled={!!busyKey}
                onChange={(e) => switchProject(e.target.value)}
                className="min-h-11 px-3 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px] font-medium text-[#17191C] min-w-0 max-w-full"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="flex flex-col gap-1 min-w-0 max-w-full">
            <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#6B7280]">Edificio</span>
            <select
              aria-label="Seleccionar edificio"
              value={buildingId}
              disabled={!!busyKey || buildings.length === 0}
              onChange={e => {
                setPlan(null); setHistory([]); setRevisionId(''); clearFilters();
                setDrafts({}); setBanner(null); setBuildingId(e.target.value);
              }}
              className="min-h-11 px-3 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px] font-medium text-[#17191C] min-w-[220px] max-w-full"
            >
              <option value="">Último plan de la obra</option>
              {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </option>
              ))}
            </select>
          </label>

          {buildingId && history.length > 1 && (
            <label className="flex flex-col gap-1 min-w-0 max-w-full">
              <span className="text-[11px] font-semibold uppercase text-[#6B7280]">Historial del edificio</span>
              <select className="min-h-11 rounded-md border border-[#D4D2C9] px-3 text-[13px] max-w-full"
                value={plan?.id ?? ''} disabled={busy} onChange={event => {
                  clearFilters(); setDrafts({}); setBanner(null); setRevisionId(event.target.value);
                }}>
                {history.map((p, i) => <option key={p.id} value={p.id}>
                  Rev. {history.length - i} · {new Date(p.uploadedAt).toLocaleDateString('es-CL')} · {p.sourceFilename}
                </option>)}
              </select>
            </label>
          )}
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Archivo Lookahead" accept=".xlsx,.csv"
            disabled={!!plan?.hseBlocks?.length}
            className="hidden"
            onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            disabled={busy || !projectId || !!plan?.hseBlocks?.length}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-11 px-3.5 rounded-[6px] border border-[#132347] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-2 disabled:opacity-50 transition-colors"
          >
            {busyKey === 'upload' ? (
              <LoadingDots />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>Subir Excel / CSV</span>
          </button>

          <button
            type="button"
            disabled={busy || !projectId || !!plan?.hseBlocks?.length}
            onClick={() => void handleLoadBathroomDemo()}
            className="min-h-11 px-3.5 rounded-[6px] border border-[#1C3D8C] bg-[#EEF2FF] hover:bg-[#E0E7FF] text-[#132347] text-[13px] font-semibold inline-flex items-center gap-2 disabled:opacity-50 transition-colors"
          >
            {busyKey === 'demo' ? (
              <LoadingDots />
            ) : (
              <Sparkles className="w-4 h-4 text-[#1C3D8C]" />
            )}
            <span>Cargar demo: Baño (3 semanas)</span>
          </button>

          <div className={`ml-auto text-[12px] text-[#6B7280] flex items-center gap-2 ${loading && !plan && !templates.length ? 'invisible' : ''}`}>
            <Layers className="w-3.5 h-3.5" />
            <span>
              {templates.length} plantillas base ·{' '}
              <strong className="text-[#132347]">{learnedTotal}</strong>{' '}
              {learnedTotal === 1 ? 'aprendizaje guardado' : 'aprendizajes guardados'}
            </span>
            {(user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER') && (
              <button
                type="button"
                className="ml-2 min-h-9 px-3 rounded-[6px] border border-[#D4D2C9] bg-white hover:bg-[#FAF9F6] text-[#132347] text-[12px] font-medium"
                onClick={() => setShowTemplates((v) => !v)}
              >
                {showTemplates ? 'Ocultar plantillas' : 'Administrar plantillas'}
              </button>
            )}
          </div>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="px-4 py-3 rounded-[8px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[13px] flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" aria-label="Cerrar error" className="dx-icon" onClick={() => setError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {banner ? (
        <div role="status" className="px-4 py-2.5 rounded-[8px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[13px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{banner}</span>
          </div>
          <button type="button" aria-label="Cerrar aviso" className="dx-icon" onClick={() => setBanner(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {showTemplates ? (
        <LookaheadTemplatesPanel
          user={user}
          onChanged={() => {
            void api.listLookaheadTemplates().then(setTemplates).catch(() => undefined);
          }}
        />
      ) : null}

      {loading && !plan ? (
        <ViewSkeleton view="lookahead" label="Cargando planificación y conexión ERP…" />
      ) : !plan ? (
        <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-[#EEF2FF] text-[#1C3D8C] flex items-center justify-center mx-auto">
            <CalendarDays className="w-6 h-6" />
          </div>
          <div className="max-w-[520px] mx-auto">
            <h3 className="text-[17px] font-semibold text-[#132347]">
              Aún no se ha cargado una planificación para esta selección
            </h3>
            <p className="text-[13.5px] text-[#4B525E] mt-1">
              Sube tu Excel/CSV con las tareas de las próximas semanas o carga el caso de ejemplo
              de <strong>Terminación de Baño</strong> (Semana 1 Cerámica · Semana 2 WC y Vanitorio ·
              Semana 3 Grifería, Sifón y Espejo) para la selección actual.
            </p>
          </div>
        </div>
      ) : (
        <>
          {!!plan.hseBlocks?.length && <p role="status" className="p-3 rounded-md bg-red-50 text-red-800">
            No puedes reemplazar el plan mientras haya urgencias de seguridad vinculadas · {plan.hseBlocks.join(', ')}
          </p>}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <span>{plan.projectName}{plan.buildingName && ' · ' + plan.buildingName} · {plan.version ? 'v' + plan.version : 'Historial'} · {plan.updatedBy || plan.uploadedBy} · {new Date(plan.updatedAt || plan.uploadedAt).toLocaleString('es-CL', {timeZone:'America/Santiago'})}</span>
            <button type="button" className="dx-plan-jump" disabled={busy} onClick={() => void loadData(projectId)}>
              {loading ? <LoadingDots /> : <RefreshCw size={16} />}
              {loading ? 'Actualizando Lookahead…' : 'Actualizar Lookahead'}
            </button>
          </div>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
              <div className="text-[12px] text-[#6B7280] font-medium">
                Restricciones liberadas
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-[24px] font-bold text-[#065F46]">{stats.pct}%</span>
                <span className="text-[13px] text-[#4B525E]">
                  ({stats.released} de {stats.total})
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-[#ECEAE2] overflow-hidden">
                <div
                  className="h-full bg-[#10B981] transition-all"
                  style={{ width: `${stats.pct}%` }}
                />
              </div>
            </div>

            <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
              <div className="text-[12px] text-[#6B7280] font-medium">
                Bloqueadas (ERP / Terreno)
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-[24px] font-bold text-[#991B1B]">{stats.blocked}</span>
                <span className="text-[12.5px] text-[#6B7280]">requieren destrabe</span>
              </div>
            </div>

            <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
              <div className="text-[12px] text-[#6B7280] font-medium">
                En gestión agéntica
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-[24px] font-bold text-[#1D4ED8]">{stats.inProgress}</span>
                <span className="text-[12.5px] text-[#6B7280]">WhatsApp / Llamadas</span>
              </div>
            </div>

            <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4">
              <div className="text-[12px] text-[#6B7280] font-medium">
                Sugerencias IA por aprobar
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-[24px] font-bold text-[#5B21B6]">
                  {stats.pendingReview}
                </span>
                <span className="text-[12.5px] text-[#6B7280]">validación humana</span>
              </div>
            </div>
          </div>

          <div id="partidas" tabIndex={-1} className="space-y-2">
            <div className="flex min-h-11 flex-wrap justify-between items-center gap-2">
              <h2 aria-live="polite">Partidas ({visibleTasks.length} de {plan.tasks.length})</h2>
              {(week || status || owner || query) && (
                <button type="button" className="dx-plan-jump" onClick={clearFilters}>
                  <X size={16} /> Limpiar filtros
                </button>
              )}
            </div>
            <div className="dx-plan-filters">
              <FilterField label="Buscar partida, zona o código" value={query} onChange={setQuery} />
              <select aria-label="Semana" className="max-w-full min-h-11 rounded border bg-white px-2" value={week} onChange={e => setWeek(e.target.value)}>
                <option value="">Todas las semanas</option>
                {weeks.map(n => <option key={n} value={n}>Semana {n}</option>)}
              </select>
              <select aria-label="Estado de partida" className="max-w-full min-h-11 rounded border bg-white px-2" value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">Todos los estados</option>
                {['Lista','Pendiente','Bloqueada'].map(v => <option key={v}>{v}</option>)}
              </select>
              <select aria-label="Responsable de partida" className="max-w-full min-h-11 rounded border bg-white px-2" value={owner} onChange={e => setOwner(e.target.value)}>
                <option value="">Todos los responsables</option>
                {[...new Set(plan.tasks.map(responsible))].map(v => <option key={v}>{v}</option>)}
              </select>
            </div>
            {!visibleTasks.length && <p>Sin partidas para estos filtros.</p>}
          </div>

          {/* Main 2-column workspace */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left column: 3-Week Lookahead Tasks */}
            <div className="lg:col-span-4 min-w-0 space-y-4">
              {weeks.map((weekNum) => {
                const weekTasks = visibleTasks.filter((t) => t.weekNumber === weekNum);
                if (weekTasks.length === 0) return null;
                return (
                  <div
                    key={weekNum}
                    className="bg-white border border-[#E2E0D8] rounded-[10px] overflow-hidden"
                  >
                    <div className="dx-week px-4 py-2.5 border-b flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold uppercase tracking-wide text-[#132347]">
                        Semana {weekNum}
                      </span>
                      <span className="text-[11.5px] text-[#6B7280]">
                        {weekTasks.length} {weekTasks.length === 1 ? 'partida' : 'partidas'}
                      </span>
                    </div>

                    <div className="divide-y divide-[#ECEAE2]">
                      {weekTasks.map((task) => {
                        const approved = task.constraints.filter(
                          (c) => c.approvalStatus === 'APPROVED',
                        );
                        const released = approved.filter(
                          (c) => c.releaseStatus === 'LIBERADA',
                        ).length;
                        const blocked = approved.filter(
                          (c) => c.releaseStatus === 'BLOQUEADA',
                        ).length;
                        const pendingAi = task.constraints.filter(
                          (c) => c.approvalStatus === 'PENDING_REVIEW',
                        ).length;
                        const pct =
                          approved.length > 0
                            ? Math.round((released / approved.length) * 100)
                            : 0;
                        const isSelected = selectedTask?.id === task.id;

                        return (
                          <button
                            key={task.id}
                            type="button"
                            ref={isSelected ? currentRow : null}
                            aria-pressed={isSelected}
                            aria-controls="checklist"
                            onClick={() => openChecklist(task, 'row')}
                            className={`w-full text-left p-4 transition-colors ${
                              isSelected
                                ? 'bg-[#EEF2FF]/70 border-l-4 border-l-[#132347]'
                                : 'hover:bg-[#FAF9F6] border-l-4 border-l-transparent'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="text-[11px] font-semibold text-[#6B7280]">
                                  {task.wbsCode} · {task.zone}
                                  {drafts[task.id]?.title && <span className="ml-2 text-amber-800">Borrador</span>}
                                </div>
                                <div className="text-[14px] font-semibold text-[#132347] mt-0.5">
                                  {task.name}
                                  <div className="text-xs mt-1">{state(task)} · {responsible(task)}</div>
                                </div>
                              </div>
                              <span
                                className={`shrink-0 px-2 py-0.5 rounded text-[11px] font-medium border ${
                                  task.executionMode === 'SUBCONTRATISTA'
                                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                                    : 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]'
                                }`}
                              >
                                {task.executionMode === 'SUBCONTRATISTA'
                                  ? 'Subcontratista'
                                  : 'Por la casa'}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[12px] text-[#4B525E]">
                              <span>
                                {task.plannedStart} → {task.plannedEnd}
                              </span>
                              <span className="font-semibold text-[#132347]">
                                {released}/{approved.length} liberadas
                              </span>
                            </div>

                            <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#E5E7EB] overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  pct === 100 ? 'bg-[#10B981]' : 'bg-[#1C3D8C]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>

                            <div className="mt-2 flex flex-wrap gap-1.5 items-center">
                              {blocked > 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] text-[11px] font-medium">
                                  {blocked} bloqueada{blocked > 1 ? 's' : ''}
                                </span>
                              ) : null}
                              {pendingAi > 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-[#F5F3FF] text-[#5B21B6] text-[11px] font-medium inline-flex items-center gap-1">
                                  <Sparkles className="w-3 h-3" />
                                  {pendingAi} sugerencia{pendingAi > 1 ? 's' : ''} IA
                                </span>
                              ) : null}
                              <span className="inline-flex items-center ml-auto text-xs font-semibold text-[#255776]">
                                Ver checklist <ChevronRight size={15} />
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right column: Selected Task Restrictions Checklist */}
            {selectedTask ? (
              <div id="checklist" ref={checklist} tabIndex={-1} className="lg:col-span-8 min-w-0 space-y-4">
                <div className="dx-task-stepper" role="group" aria-label="Recorrer partidas">
                  <button type="button" className="dx-plan-jump" onClick={() => jumpTo(currentRow.current)}>
                    <List size={16} /> Volver a partidas
                  </button>
                  <button type="button" className="dx-icon" aria-label="Partida anterior" disabled={taskIndex === 0}
                    onClick={() => openChecklist(visibleTasks[taskIndex - 1], 'step')}>
                    <ChevronLeft />
                  </button>
                  <span>{taskIndex + 1} / {visibleTasks.length}</span>
                  <button type="button" className="dx-icon" aria-label="Partida siguiente" disabled={taskIndex === visibleTasks.length - 1}
                    onClick={() => openChecklist(visibleTasks[taskIndex + 1], 'step')}>
                    <ChevronRight />
                  </button>
                </div>
                <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 space-y-4">
                  {/* Task header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#ECEAE2]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#6B7280]">
                        <span className="whitespace-nowrap px-2 py-0.5 rounded bg-[#132347] text-white font-semibold">
                          Semana {selectedTask.weekNumber}
                        </span>
                        <span>{selectedTask.wbsCode}</span>
                        <span>·</span>
                        <span>{selectedTask.zone}</span>
                        <span>·</span>
                        <span>
                          {selectedTask.plannedStart} al {selectedTask.plannedEnd}
                        </span>
                      </div>
                      <h3 aria-live="polite" className="text-[19px] font-semibold text-[#132347] mt-1.5">
                        {selectedTask.name}
                      </h3>
                      {!!selectedTask.hseBlocks?.length && <p role="status" className="font-semibold text-[#991B1B]">
                        Partida bloqueada por seguridad · {selectedTask.hseBlocks.join(', ')}
                      </p>}
                    </div>

                    {/* Execution mode toggle: Por la casa vs Subcontratista */}
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[11px] uppercase tracking-wider text-[#6B7280] font-semibold">
                        Modalidad de ejecución
                      </span>
                      <div className="inline-flex rounded-[6px] border border-[#D4D2C9] p-0.5 bg-[#FAF9F6]">
                        <button
                          type="button"
                          aria-pressed={selectedTask.executionMode === 'POR_LA_CASA'}
                          disabled={busy}
                          onClick={() => void handleModeChange('POR_LA_CASA')}
                          className={`px-3 py-1 rounded-[5px] text-[12.5px] font-medium transition-colors ${
                            selectedTask.executionMode === 'POR_LA_CASA'
                              ? 'bg-[#132347] text-white'
                              : 'text-[#4B525E] hover:text-[#132347]'
                          }`}
                        >
                          Por la casa
                        </button>
                        <button
                          type="button"
                          aria-pressed={selectedTask.executionMode === 'SUBCONTRATISTA'}
                          disabled={busy}
                          onClick={() => void handleModeChange('SUBCONTRATISTA')}
                          className={`px-3 py-1 rounded-[5px] text-[12.5px] font-medium transition-colors ${
                            selectedTask.executionMode === 'SUBCONTRATISTA'
                              ? 'bg-[#132347] text-white'
                              : 'text-[#4B525E] hover:text-[#132347]'
                          }`}
                        >
                          Subcontratista
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Toolbar inside task */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[12.5px] text-[#4B525E] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-[#1C3D8C]" />
                      <span>
                        {selectedTask.templateMatched
                          ? 'Checklist generado desde plantilla base + cruce ERP + recomendaciones IA'
                          : 'Sin plantilla previa: checklist generado por IA + cruce ERP'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleMoreAiSuggestions()}
                        className="h-8 px-3 rounded-[6px] border border-[#DDD6FE] bg-[#F5F3FF] hover:bg-[#EDE9FE] text-[#5B21B6] text-[12.5px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {busyKey === `suggest:${selectedTask.id}` ? (
                          <LoadingDots />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>Sugerir más con IA</span>
                      </button>

                      <button
                        type="button"
                        aria-expanded={draft.open}
                        onClick={() => updateDraft({ open: !draft.open })}
                        className="h-8 px-3 rounded-[6px] border border-[#D4D2C9] bg-white hover:bg-[#FAF9F6] text-[#132347] text-[12.5px] font-medium inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar restricción</span>
                      </button>
                    </div>
                  </div>

                  {/* Add Manual Constraint Form */}
                  {draft.open ? (
                    <form
                      onSubmit={handleAddConstraint}
                      className="p-4 rounded-[8px] bg-[#FAF9F6] border border-[#D4D2C9] space-y-3"
                    >
                      <div className="text-[13px] font-semibold text-[#132347]">
                        Nueva restricción manual (se puede guardar en la plantilla base)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          aria-label="Categoría de la restricción"
                          value={draft.category}
                          onChange={(e) =>
                            updateDraft({ category: e.target.value as LookaheadConstraintCategory })
                          }
                          className="min-h-11 px-2.5 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px]"
                        >
                          <option value="MATERIALES">Materiales · ERP</option>
                          <option value="MANO_DE_OBRA">Mano de obra</option>
                          <option value="SEGURIDAD">Seguridad (HSE)</option>
                          <option value="TERRENO">Condiciones terreno</option>
                          <option value="ARQUITECTURA">Arquitectura / Método</option>
                        </select>
                        <input
                          type="text"
                          required
                          placeholder="Ej: Confirmar color de fragüe con arquitecto"
                          aria-label="Título de la restricción"
                          value={draft.title}
                          onChange={(e) => updateDraft({ title: e.target.value })}
                          className="min-h-11 px-3 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px] sm:col-span-2"
                        />
                      </div>
                      <input
                        type="text"
                        placeholder="Detalle o criterio de verificación (opcional)"
                        aria-label="Detalle de la restricción"
                        value={draft.detail}
                        onChange={(e) => updateDraft({ detail: e.target.value })}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-[12.5px] text-[#374151] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.saveToTemplate}
                            onChange={(e) => updateDraft({ saveToTemplate: e.target.checked })}
                            className="rounded border-[#D4D2C9]"
                          />
                          <span>
                            Guardar en plantilla base (aprendizaje para futuras planificaciones)
                          </span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateDraft({ open: false })}
                            className="h-8 px-3 rounded-[6px] text-[12.5px] text-[#4B525E] hover:bg-[#ECEAE2]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={busy}
                            className="h-8 px-3.5 rounded-[6px] bg-[#132347] text-white text-[12.5px] font-medium"
                          >
                            Guardar restricción
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : null}

                  {/* Section 1: AI Suggestions awaiting Human Approval */}
                  {pendingReviewItems.length > 0 ? (
                    <div className="rounded-[8px] border border-[#DDD6FE] bg-[#FAF8FF] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#5B21B6]">
                          <Bot className="w-4 h-4" />
                          <span>
                            Recomendaciones IA por aprobar ({pendingReviewItems.length})
                          </span>
                        </div>
                        <span className="text-[11.5px] text-[#6D28D9]">
                          Al aprobar, se incorpora al checklist y se aprende en la plantilla
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {pendingReviewItems.map((item) => {
                          const cat = CATEGORY_META[item.category];
                          const CatIcon = cat.Icon;
                          return (
                            <div
                              key={item.id}
                              className="bg-white border border-[#E9D5FF] rounded-[8px] p-3.5 flex flex-wrap items-start justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${cat.pillClass}`}
                                  >
                                    <CatIcon className="w-3 h-3" />
                                    {cat.label}
                                  </span>
                                  <span className="px-2 py-0.5 rounded bg-[#F5F3FF] text-[#6D28D9] text-[11px] font-medium">
                                    Sugerencia IA
                                  </span>
                                </div>
                                <div className="text-[14px] font-semibold text-[#17191C] mt-1.5">
                                  {item.title}
                                </div>
                                <p className="text-[12.5px] text-[#4B525E] mt-0.5">
                                  {item.detail}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleReview(item.id, 'APPROVE')}
                                  className="min-h-11 px-3 rounded-[6px] bg-[#065F46] hover:bg-[#047857] text-white text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Aprobar y aprender</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleReview(item.id, 'REJECT')}
                                  className="min-h-11 px-2.5 rounded-[6px] border border-[#D4D2C9] bg-white hover:bg-[#FEF2F2] hover:text-[#991B1B] text-[#4B525E] text-[12px] inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>Descartar</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Section 2: Active Approved Checklist */}
                  <div className="space-y-3">
                    <div className="text-[13px] font-semibold text-[#132347]">
                      Checklist de restricciones activas ({activeChecklistItems.length})
                    </div>

                    {activeChecklistItems.map((item) => {
                      const cat = CATEGORY_META[item.category];
                      const CatIcon = cat.Icon;
                      const st = STATUS_META[item.releaseStatus];
                      const actions = getQuickActions(item, selectedTask.executionMode);

                      return (
                        <div
                          key={item.id}
                          className="border border-[#E2E0D8] rounded-[8px] p-4 space-y-3 bg-white"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${cat.pillClass}`}
                                >
                                  <CatIcon className="w-3 h-3" />
                                  {cat.label}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold ${st.badgeClass}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} />
                                  {st.label}
                                </span>
                                {item.learnedIntoTemplate ? (
                                  <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10.5px] font-medium">
                                    Aprendido en plantilla
                                  </span>
                                ) : null}
                              </div>

                              <div className="text-[14.5px] font-semibold text-[#132347] mt-1.5">
                                {item.title}
                              </div>
                              <p className="text-[12.5px] text-[#4B525E] mt-0.5">{item.detail}</p>
                            </div>
                          </div>

                          {/* ERP Snapshot Box */}
                          {item.erp ? (
                            <div
                              className={`rounded-[6px] px-3 py-2 text-[12px] border flex flex-wrap items-center justify-between gap-2 ${
                                item.erp.matched && (item.erp.shortageQty ?? 0) <= 0
                                  ? 'bg-[#ECFDF5]/70 border-[#A7F3D0] text-[#065F46]'
                                  : 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412]'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Database className="w-3.5 h-3.5 shrink-0" />
                                <span>{item.erp.summary}</span>
                              </div>
                              {item.erp.sku ? (
                                <span className="font-mono text-[11px] font-semibold shrink-0">
                                  SKU {item.erp.sku}
                                  {item.erp.poNumber ? ` · ${item.erp.poNumber}` : ''}
                                </span>
                              ) : null}
                            </div>
                          ) : null}

                          {item.category === 'SEGURIDAD' && canReportHse(user, projectId) &&
                            <button type="button" className="min-h-11 bg-red-800 text-white px-3 rounded"
                              onClick={() => openHseReport({ projectId, lookaheadConstraintId: item.id, front: (selectedTask.wbsCode + ' · ' + selectedTask.zone).slice(0,160),
                                description: (item.title + ' · ' + item.detail).slice(0,2000) })}>
                              Reportar urgencia HSE
                            </button>}
                          {/* Unblock Automation Actions */}
                          {item.category === 'SEGURIDAD' && item.releaseStatus !== 'LIBERADA' && !canSignHse(user, projectId) &&
                            <p className="text-[13px] text-[#92400E]">Requiere la firma de Prevención o Administración de la obra.</p>}
                          {item.releaseStatus !== 'LIBERADA' ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {actions.map((act) => {
                                const isPrimary = act === item.recommendedAction;
                                const isBusy = busyKey === `unblock:${item.id}:${act}`;
                                const Icon =
                                  act === 'VERIFY_ERP'
                                    ? RefreshCw
                                    : act === 'MARK_RELEASED'
                                      ? CheckCircle2
                                      : act.startsWith('WHATSAPP')
                                        ? MessageSquare
                                        : PhoneCall;

                                return (
                                  <button
                                    key={act}
                                    type="button"
                                    disabled={busy || (act === 'MARK_RELEASED' && (!!selectedTask.hseBlocks?.length ||
                                      (item.category === 'SEGURIDAD' && !canSignHse(user, projectId))))}
                                    onClick={() => void handleUnblock(item.id, act)}
                                    className={`h-8 px-3 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors ${
                                      act === 'MARK_RELEASED'
                                        ? 'border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46]'
                                        : isPrimary
                                          ? 'bg-[#132347] hover:bg-[#1C3263] text-white'
                                          : 'border border-[#D4D2C9] bg-white hover:bg-[#FAF9F6] text-[#17191C]'
                                    }`}
                                  >
                                    {isBusy ? (
                                      <LoadingDots />
                                    ) : (
                                      <Icon className="w-3.5 h-3.5" />
                                    )}
                                    <span>{ACTION_LABELS[act]}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}

                          {/* Automation execution trace */}
                          {item.automationLogs.length > 0 ? (
                            <div className="pt-2 border-t border-[#ECEAE2] space-y-1.5">
                              {item.automationLogs.slice(0, 3).map((log) => (
                                <div
                                  key={log.id}
                                  className="text-[12px] bg-[#F8FAFC] border border-[#E2E8F0] rounded-[6px] px-3 py-2 flex flex-wrap items-start justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <span className="font-semibold text-[#132347]">
                                      [{log.channel}] {log.targetName}
                                    </span>{' '}
                                    <span className="text-[#475569]">— {log.detail}</span>
                                    {log.replyText ? (
                                      <div className="mt-1 text-[#065F46] font-medium">
                                        Respuesta: {log.replyText}
                                      </div>
                                    ) : null}
                                  </div>
                                  <span className="text-[11px] text-[#64748B] shrink-0">
                                    {new Date(log.timestamp).toLocaleTimeString('es-CL', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
