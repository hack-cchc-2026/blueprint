import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Database,
  Download,
  FileSpreadsheet,
  HardHat,
  History,
  Loader2,
  Mail,
  MessageSquare,
  Package,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  formatClp,
  type LookaheadConstraintCategory,
  type LookaheadConstraintItem,
  type LookaheadDirectoryResponse,
  type LookaheadExecutionMode,
  type LookaheadPlanRecord,
  type LookaheadTask,
  type LookaheadTaskAutomation,
  type LookaheadTaskAutomationChannel,
  type LookaheadTaskAutomationOwner,
  type LookaheadTaskAutomationSchedule,
  type ProjectItem,
} from '../lib/api';
import { TaskAutomationFlowEditor } from './TaskAutomationFlowEditor';

interface LookaheadPlanningPanelProps {
  projects: ProjectItem[];
  onOpenControl?: (params: { projectId: string; buildingId?: string | null; planId: string }) => void;
}

type PanelView = 'history' | 'wizard';
type WizardStep = 1 | 2 | 3 | 4;

const CATEGORY_META: Record<
  LookaheadConstraintCategory,
  { label: string; Icon: typeof Package; badgeClass: string }
> = {
  MATERIALES: {
    label: 'Materiales · ERP',
    Icon: Package,
    badgeClass: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]',
  },
  MANO_DE_OBRA: {
    label: 'Personal',
    Icon: Users,
    badgeClass: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]',
  },
  SEGURIDAD: {
    label: 'Seguridad (HSE)',
    Icon: HardHat,
    badgeClass: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
  TERRENO: {
    label: 'Cancha / Terreno',
    Icon: Wrench,
    badgeClass: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  ARQUITECTURA: {
    label: 'Definición Técnica',
    Icon: Compass,
    badgeClass: 'bg-[#EFEDE7] text-[#132347] border-[#C8C5BA]',
  },
};

const CHANNEL_LABELS: Record<LookaheadTaskAutomationChannel, string> = {
  WHATSAPP: 'WhatsApp',
  CALL: 'Llamada',
  EMAIL: 'Correo',
};

function nextMondayLocalIso(): string {
  const now = new Date();
  const day = now.getDay();
  const delta = day === 1 ? 0 : day === 0 ? 1 : 8 - day;
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
  return target.toISOString().slice(0, 10);
}

function addDaysLocalIso(iso: string, days: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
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

function ChannelBadgeIcon({ channel }: { channel: LookaheadTaskAutomationChannel }) {
  if (channel === 'CALL') return <PhoneCall className="w-3 h-3" />;
  if (channel === 'EMAIL') return <Mail className="w-3 h-3" />;
  return <MessageSquare className="w-3 h-3" />;
}

export function LookaheadPlanningPanel({
  projects,
  onOpenControl,
}: LookaheadPlanningPanelProps) {
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [buildingId, setBuildingId] = useState<string>('');
  const [view, setView] = useState<PanelView>('history');
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);

  const [plans, setPlans] = useState<LookaheadPlanRecord[]>([]);
  const [activePlan, setActivePlan] = useState<LookaheadPlanRecord | null>(null);
  const [directory, setDirectory] = useState<LookaheadDirectoryResponse | null>(null);

  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');

  // Step 1 upload form state
  const [uploadStartDate, setUploadStartDate] = useState<string>(nextMondayLocalIso);
  const [uploadEndDate, setUploadEndDate] = useState<string>(() =>
    addDaysLocalIso(nextMondayLocalIso(), 20),
  );
  const [uploadTitle, setUploadTitle] = useState<string>('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  // Add manual constraint state
  const [showAddConstraint, setShowAddConstraint] = useState(false);
  const [newCategory, setNewCategory] = useState<LookaheadConstraintCategory>('ARQUITECTURA');
  const [newTitle, setNewTitle] = useState('');
  const [newDetail, setNewDetail] = useState('');
  const [newSaveToTemplate, setNewSaveToTemplate] = useState(true);
  const [newAutoWithAi, setNewAutoWithAi] = useState(true);

  // Add standalone task automation modal
  const [showCreateAutoModal, setShowCreateAutoModal] = useState(false);
  const [createAutoName, setCreateAutoName] = useState('');
  const [createAutoPrompt, setCreateAutoPrompt] = useState('');
  const [createAutoUseAi, setCreateAutoUseAi] = useState(true);

  // Dedicated visual flow editor target (homologated with /automatizaciones)
  const [editingAuto, setEditingAuto] = useState<{
    taskId: string;
    autoId: string;
  } | null>(null);

  const [loadingHistory, setLoadingHistory] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === projectId) || null,
    [projects, projectId],
  );

  const projectBuildings = useMemo(
    () => selectedProject?.buildings || [],
    [selectedProject],
  );

  // Projects without buildings allow a synthetic '__general__' selection so the empty-until-selected UX still works cleanly
  const hasExplicitBuildings = projectBuildings.length > 0;
  const effectiveBuildingId = buildingId === '__general__' ? undefined : buildingId || undefined;
  const isBuildingSelected = Boolean(buildingId);

  useEffect(() => {
    if (!projectId && projects[0]?.id) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  // Support deep-link ?planId=... from Copilot or Control
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const targetPlanId = params.get('planId');
    if (!targetPlanId) return;
    api
      .getLookaheadPlan(targetPlanId)
      .then((loaded) => {
        setProjectId(loaded.projectId);
        setBuildingId(loaded.buildingId || '__general__');
        setActivePlan(loaded);
        setSelectedWeek(loaded.tasks[0]?.weekNumber || 1);
        setSelectedTaskId(loaded.tasks[0]?.id || '');
        setView('wizard');
        setWizardStep(3);
      })
      .catch(() => undefined);
  }, []);

  const loadBuildingHistory = useCallback(
    async (targetProjectId: string, targetBuildingSelection: string) => {
      if (!targetProjectId || !targetBuildingSelection) {
        setPlans([]);
        return;
      }
      setLoadingHistory(true);
      setError(null);
      try {
        const bId = targetBuildingSelection === '__general__' ? undefined : targetBuildingSelection;
        const [planList, dir] = await Promise.all([
          api.listLookaheadPlans(targetProjectId, bId),
          api.getLookaheadDirectory(targetProjectId).catch(() => null),
        ]);
        setPlans(planList);
        if (dir) setDirectory(dir);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el historial del edificio.');
      } finally {
        setLoadingHistory(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (projectId && buildingId) {
      void loadBuildingHistory(projectId, buildingId);
    } else {
      setPlans([]);
    }
  }, [projectId, buildingId, loadBuildingHistory]);

  function handleSelectProject(nextProjectId: string) {
    setProjectId(nextProjectId);
    setBuildingId('');
    setActivePlan(null);
    setView('history');
    setError(null);
    setBanner(null);
  }

  function handleSelectBuilding(nextBuildingId: string) {
    setBuildingId(nextBuildingId);
    setActivePlan(null);
    setView('history');
    setError(null);
    setBanner(null);
  }

  function startNewPlanWizard() {
    const start = nextMondayLocalIso();
    setUploadStartDate(start);
    setUploadEndDate(addDaysLocalIso(start, 20));
    setUploadTitle('');
    setPendingFile(null);
    setActivePlan(null);
    setWizardStep(1);
    setView('wizard');
    setError(null);
    setBanner(null);
  }

  function openExistingPlan(planRecord: LookaheadPlanRecord, step: WizardStep = 2) {
    setActivePlan(planRecord);
    const firstWeek = planRecord.tasks[0]?.weekNumber || 1;
    setSelectedWeek(firstWeek);
    setSelectedTaskId(planRecord.tasks[0]?.id || '');
    setWizardStep(step);
    setView('wizard');
    setError(null);
  }

  function syncUpdatedPlan(updated: LookaheadPlanRecord) {
    setActivePlan(updated);
    setPlans((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      return exists ? prev.map((p) => (p.id === updated.id ? updated : p)) : [updated, ...prev];
    });
  }

  async function handleDownloadSample() {
    setBusyKey('sample');
    setError(null);
    try {
      const sample = await api.getLookaheadSampleCsv(uploadStartDate);
      const blob = new Blob([sample.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = sample.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar la plantilla.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId || !pendingFile) return;
    if (!uploadStartDate) {
      setError('Selecciona la fecha de la semana de inicio antes de procesar.');
      return;
    }
    setBusyKey('upload');
    setError(null);
    setBanner(null);
    try {
      const created = await api.uploadLookaheadPlan(projectId, pendingFile, {
        buildingId: effectiveBuildingId,
        startDate: uploadStartDate,
        endDate: uploadEndDate || undefined,
        title: uploadTitle.trim() || undefined,
      });
      syncUpdatedPlan(created);
      const firstWeek = created.tasks[0]?.weekNumber || 1;
      setSelectedWeek(firstWeek);
      setSelectedTaskId(created.tasks[0]?.id || '');
      setWizardStep(2);
      setBanner(
        `Planificación cargada (${created.horizonWeeks} semanas · Sem. ${created.startWeekNumber} a ${created.endWeekNumber}). Stock cruzado automáticamente con ERP.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el archivo Excel/CSV.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleLoadDemoExample() {
    if (!projectId) return;
    if (!uploadStartDate) {
      setError('Selecciona la fecha de la semana de inicio.');
      return;
    }
    setBusyKey('demo');
    setError(null);
    setBanner(null);
    try {
      const created = await api.createBathroomDemoPlan(projectId, {
        buildingId: effectiveBuildingId,
        startDate: uploadStartDate,
        endDate: uploadEndDate || undefined,
        title: uploadTitle.trim() || undefined,
      });
      syncUpdatedPlan(created);
      setSelectedWeek(created.tasks[0]?.weekNumber || 1);
      setSelectedTaskId(created.tasks[0]?.id || '');
      setWizardStep(2);
      setBanner(
        `Planificación de ejemplo cargada para ${created.buildingName || created.projectName} (Sem. ${created.startWeekNumber}–${created.endWeekNumber}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar la planificación de ejemplo.');
    } finally {
      setBusyKey(null);
    }
  }

  const weeksSummary = useMemo(() => {
    if (!activePlan) return [];
    const maxW = Math.max(
      activePlan.horizonWeeks || 1,
      ...activePlan.tasks.map((t) => t.weekNumber),
    );
    const list = [];
    for (let w = 1; w <= maxW; w++) {
      const tasks = activePlan.tasks.filter((t) => t.weekNumber === w);
      if (tasks.length === 0) continue;
      const calWeek = activePlan.startWeekNumber + (w - 1);
      const wStart = addDaysLocalIso(activePlan.startDate, (w - 1) * 7);
      const wEnd = addDaysLocalIso(wStart, 4);
      const constraints = tasks.flatMap((t) =>
        t.constraints.filter((c) => c.approvalStatus !== 'REJECTED'),
      );
      const satisfied = constraints.filter((c) => c.releaseStatus === 'LIBERADA').length;
      const blocked = constraints.length - satisfied;
      const activeAutos = tasks.reduce(
        (acc, t) => acc + t.automations.filter((a) => a.enabled).length,
        0,
      );
      const riskClp = tasks.reduce((acc, t) => acc + (t.riskClp || 0), 0);
      list.push({
        weekNumber: w,
        calendarWeekNumber: calWeek,
        startDate: wStart,
        endDate: wEnd,
        tasks,
        constraintsTotal: constraints.length,
        satisfied,
        blocked,
        activeAutos,
        riskClp,
      });
    }
    return list;
  }, [activePlan]);

  const currentWeekTasks = useMemo(
    () => (activePlan?.tasks || []).filter((t) => t.weekNumber === selectedWeek),
    [activePlan, selectedWeek],
  );

  const selectedTask: LookaheadTask | null = useMemo(() => {
    if (!activePlan) return null;
    const inWeek = currentWeekTasks.find((t) => t.id === selectedTaskId);
    if (inWeek) return inWeek;
    return currentWeekTasks[0] || activePlan.tasks[0] || null;
  }, [activePlan, currentWeekTasks, selectedTaskId]);

  const planTotals = useMemo(() => {
    if (!activePlan) {
      return {
        tasksCount: 0,
        inHouseCount: 0,
        subCount: 0,
        satisfiedCount: 0,
        unsatisfiedCount: 0,
        enabledAutos: 0,
        totalRiskDays: 0,
        totalRiskClp: 0,
      };
    }
    let satisfiedCount = 0;
    let unsatisfiedCount = 0;
    let enabledAutos = 0;
    let totalRiskDays = 0;
    let totalRiskClp = 0;
    for (const t of activePlan.tasks) {
      totalRiskDays += t.riskDays || 0;
      totalRiskClp += t.riskClp || 0;
      enabledAutos += t.automations.filter((a) => a.enabled).length;
      for (const c of t.constraints) {
        if (c.approvalStatus === 'REJECTED') continue;
        if (c.releaseStatus === 'LIBERADA') satisfiedCount += 1;
        else unsatisfiedCount += 1;
      }
    }
    return {
      tasksCount: activePlan.tasks.length,
      inHouseCount: activePlan.tasks.filter((t) => t.executionMode === 'POR_LA_CASA').length,
      subCount: activePlan.tasks.filter((t) => t.executionMode === 'SUBCONTRATISTA').length,
      satisfiedCount,
      unsatisfiedCount,
      enabledAutos,
      totalRiskDays,
      totalRiskClp,
    };
  }, [activePlan]);

  function openAutomationEditor(task: LookaheadTask, auto: LookaheadTaskAutomation) {
    setEditingAuto({ taskId: task.id, autoId: auto.id });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSaveFlowEditor(patch: {
    name: string;
    enabled: boolean;
    executionOwner: LookaheadTaskAutomationOwner;
    channels: LookaheadTaskAutomationChannel[];
    targetType: 'ROLE' | 'CONTACT';
    targetRole?: string;
    targetContactId?: string;
    targetName: string;
    targetRoleLabel: string;
    targetPhone?: string;
    targetEmail?: string;
    objectivePrompt: string;
    expectedFields: string[];
    schedulePolicy: LookaheadTaskAutomationSchedule;
  }) {
    if (!activePlan || !editingAuto) return;
    setBusyKey(`edit-auto:${editingAuto.autoId}`);
    setError(null);
    try {
      const updated = await api.updateLookaheadTaskAutomation(
        activePlan.id,
        editingAuto.taskId,
        editingAuto.autoId,
        patch,
      );
      syncUpdatedPlan(updated);
      setEditingAuto(null);
      setBanner('Flujo de automatización actualizado para esta planificación.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la automatización.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRunFlowEditorNow() {
    if (!activePlan || !editingAuto) return;
    setBusyKey(`run-auto:${editingAuto.autoId}`);
    setError(null);
    try {
      const updated = await api.runLookaheadTaskAutomation(
        activePlan.id,
        editingAuto.taskId,
        editingAuto.autoId,
      );
      syncUpdatedPlan(updated);
      setBanner('Automatización despachada en vivo por el agente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar la automatización.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQuickAutomationDecision(
    task: LookaheadTask,
    auto: LookaheadTaskAutomation,
    mode: 'APPROVE_AGENT' | 'SELF_REMINDER' | 'DISABLE',
  ) {
    if (!activePlan) return;
    setBusyKey(`auto-toggle:${auto.id}`);
    setError(null);
    try {
      const payload =
        mode === 'APPROVE_AGENT'
          ? { enabled: true, executionOwner: 'AGENT' as const }
          : mode === 'SELF_REMINDER'
            ? { enabled: true, executionOwner: 'FIELD_CHIEF_REMINDER' as const }
            : { enabled: false };
      const updated = await api.updateLookaheadTaskAutomation(
        activePlan.id,
        task.id,
        auto.id,
        payload,
      );
      syncUpdatedPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la acción.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleConstraintSatisfied(
    task: LookaheadTask,
    cst: LookaheadConstraintItem,
    released: boolean,
  ) {
    if (!activePlan) return;
    setBusyKey(`resolve:${cst.id}`);
    setError(null);
    try {
      const updated = await api.resolveLookaheadConstraint(
        activePlan.id,
        task.id,
        cst.id,
        released,
      );
      syncUpdatedPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el estado de la restricción.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleModeChange(mode: LookaheadExecutionMode) {
    if (!activePlan || !selectedTask || selectedTask.executionMode === mode) return;
    setBusyKey(`mode:${selectedTask.id}`);
    setError(null);
    try {
      const updated = await api.updateLookaheadTaskMode(activePlan.id, selectedTask.id, mode);
      syncUpdatedPlan(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la modalidad.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddConstraintSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activePlan || !selectedTask || !newTitle.trim()) return;
    setBusyKey('add-constraint');
    setError(null);
    try {
      const updated = await api.addLookaheadConstraint(activePlan.id, selectedTask.id, {
        category: newCategory,
        title: newTitle.trim(),
        detail: newDetail.trim() || undefined,
        saveToTemplate: newSaveToTemplate,
        createAutomation: true,
        generateAutomationWithAi: newAutoWithAi,
      });
      syncUpdatedPlan(updated);
      setNewTitle('');
      setNewDetail('');
      setShowAddConstraint(false);
      setBanner(
        newSaveToTemplate
          ? 'Restricción y su automatización agregadas a la tarea y aprendidas para futuras obras.'
          : 'Restricción y automatización agregadas a esta planificación.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo agregar la restricción.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateStandaloneAutomation(e: React.FormEvent) {
    e.preventDefault();
    if (!activePlan || !selectedTask || !createAutoName.trim()) return;
    setBusyKey('create-auto');
    setError(null);
    try {
      const updated = await api.createLookaheadTaskAutomation(activePlan.id, selectedTask.id, {
        name: createAutoName.trim(),
        objectivePrompt: createAutoPrompt.trim() || undefined,
        generateWithAi: createAutoUseAi,
      });
      syncUpdatedPlan(updated);
      setCreateAutoName('');
      setCreateAutoPrompt('');
      setShowCreateAutoModal(false);
      setBanner('Nueva automatización creada en la tarea.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la automatización.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMoreAiSuggestions() {
    if (!activePlan || !selectedTask) return;
    setBusyKey(`ai-more:${selectedTask.id}`);
    setError(null);
    try {
      const updated = await api.suggestLookaheadConstraints(activePlan.id, selectedTask.id);
      syncUpdatedPlan(updated);
      setBanner('La IA incorporó verificaciones y propuestas adicionales para esta partida.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron generar sugerencias IA.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleActivatePlan() {
    if (!activePlan) return;
    setBusyKey('activate');
    setError(null);
    try {
      const res = await api.activateLookaheadPlan(activePlan.id);
      syncUpdatedPlan(res.plan);
      setBanner(
        res.launchedCount > 0
          ? `Planificación activada: ${res.launchedCount} automatización(es) iniciadas por el agente en segundo plano.`
          : 'Planificación guardada y activada.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo activar la planificación.');
    } finally {
      setBusyKey(null);
    }
  }

  const latestBuildingPlan = plans[0] || null;
  const standaloneAutomations = useMemo(() => {
    if (!selectedTask) return [];
    const constraintIds = new Set(selectedTask.constraints.map((c) => c.id));
    return selectedTask.automations.filter(
      (a) => !a.constraintId || !constraintIds.has(a.constraintId),
    );
  }, [selectedTask]);

  const editingContext = useMemo(() => {
    if (!editingAuto || !activePlan) return null;
    const task = activePlan.tasks.find((t) => t.id === editingAuto.taskId);
    const auto = task?.automations.find((a) => a.id === editingAuto.autoId);
    if (!task || !auto) return null;
    const constraint = auto.constraintId
      ? task.constraints.find((c) => c.id === auto.constraintId)
      : undefined;
    return { task, auto, constraint };
  }, [editingAuto, activePlan]);

  if (editingContext && activePlan) {
    return (
      <TaskAutomationFlowEditor
        plan={activePlan}
        task={editingContext.task}
        automation={editingContext.auto}
        constraint={editingContext.constraint}
        directory={directory}
        busy={busyKey !== null}
        onBack={() => setEditingAuto(null)}
        onSave={handleSaveFlowEditor}
        onRunNow={handleRunFlowEditorNow}
      />
    );
  }

  return (
    <div className="space-y-5 wrap-normal">
      {/* Top Bar: Cascading Project -> Building Selectors */}
      <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-4 lg:p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-[11.5px] font-semibold uppercase tracking-wider text-[#1C3D8C] flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4" />
              <span>Planificación a Corto y Mediano Plazo</span>
            </div>
            <h2 className="text-[20px] font-semibold text-[#132347] mt-0.5">
              Planificador por Obra y Edificio
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex flex-col">
              <label
                htmlFor="plan-project-select"
                className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1"
              >
                1. Proyecto / Obra
              </label>
              <select
                id="plan-project-select"
                value={projectId}
                onChange={(e) => handleSelectProject(e.target.value)}
                className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13.5px] font-medium text-[#17191C] min-w-[220px]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col">
              <label
                htmlFor="plan-building-select"
                className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-1"
              >
                2. Edificio / Sector
              </label>
              <select
                id="plan-building-select"
                value={buildingId}
                onChange={(e) => handleSelectBuilding(e.target.value)}
                className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13.5px] font-medium text-[#17191C] min-w-[220px]"
              >
                <option value="">— Selecciona un edificio —</option>
                {hasExplicitBuildings ? (
                  projectBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} · {b.name} ({b.floors} pisos)
                    </option>
                  ))
                ) : (
                  <option value="__general__">Obra general (sin edificios separados)</option>
                )}
              </select>
            </div>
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
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar error">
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
          <button type="button" onClick={() => setBanner(null)} aria-label="Cerrar aviso">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {/* Empty state until Building is selected */}
      {!isBuildingSelected ? (
        <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-12 text-center">
          <div className="w-11 h-11 rounded-[8px] bg-[#EFEDE7] text-[#132347] flex items-center justify-center mx-auto">
            <Building2 className="w-5 h-5" />
          </div>
          <h3 className="text-[16px] font-semibold text-[#132347] mt-3">
            Selecciona el edificio para ver su historial o cargar una nueva planificación
          </h3>
          <p className="text-[13.5px] text-[#4B525E] mt-1 max-w-[520px] mx-auto">
            Elige primero el proyecto y luego el edificio en la barra superior para desplegar las
            planificaciones cargadas y su rango de semanas proyectadas.
          </p>
          {hasExplicitBuildings ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {projectBuildings.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleSelectBuilding(b.id)}
                  className="h-9 px-3.5 rounded-[6px] border border-[#C8C5BA] bg-[#FAF9F6] hover:bg-[#EFEDE7] text-[13px] font-medium text-[#132347] inline-flex items-center gap-2 transition-colors"
                >
                  <Building2 className="w-3.5 h-3.5 text-[#1C3D8C]" />
                  <span>
                    {b.name} ({b.floors} pisos)
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => handleSelectBuilding('__general__')}
                className="h-9 px-4 rounded-[6px] bg-[#132347] text-white text-[13px] font-medium"
              >
                Abrir planificaciones de {selectedProject?.name}
              </button>
            </div>
          )}
        </div>
      ) : view === 'history' ? (
        /* ==================== BUILDING HISTORY VIEW ==================== */
        <div className="space-y-4">
          {/* Last Uploaded Projection Banner */}
          {latestBuildingPlan ? (
            <div className="bg-[#FAF9F6] border border-[#C8C5BA] rounded-[8px] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <CalendarDays className="w-5 h-5 text-[#1C3D8C] shrink-0 mt-0.5" />
                <div className="text-[13.5px] text-[#17191C]">
                  Tu última planificación fue ingresada el{' '}
                  <strong>{formatDateEs(latestBuildingPlan.uploadedAt)}</strong> y se proyecta desde
                  la{' '}
                  <strong className="font-numeric text-[#132347]">
                    Semana {latestBuildingPlan.startWeekNumber} hasta la Semana{' '}
                    {latestBuildingPlan.endWeekNumber}
                  </strong>{' '}
                  ({formatDateEs(latestBuildingPlan.startDate)} al{' '}
                  {formatDateEs(latestBuildingPlan.endDate)} ·{' '}
                  <span className="font-numeric">{latestBuildingPlan.horizonWeeks}</span> semanas).
                </div>
              </div>
              <div className="flex items-center gap-2">
                {onOpenControl ? (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenControl({
                        projectId: latestBuildingPlan.projectId,
                        buildingId: latestBuildingPlan.buildingId,
                        planId: latestBuildingPlan.id,
                      })
                    }
                    className="h-8 px-3 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#EFEDE7] text-[12.5px] font-medium text-[#132347]"
                  >
                    Ver seguimiento
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => openExistingPlan(latestBuildingPlan, 2)}
                  className="h-8 px-3 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[12.5px] font-medium"
                >
                  Abrir última
                </button>
              </div>
            </div>
          ) : null}

          {/* Historical Table Card */}
          <div className="bg-white border border-[#E2E0D8] rounded-[10px] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E0D8] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#132347]" />
                <h3 className="text-[15.5px] font-semibold text-[#132347]">
                  Histórico de planificaciones cargadas
                </h3>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[#4B525E] font-numeric text-[12px] font-semibold">
                  {plans.length}
                </span>
              </div>

              <button
                type="button"
                onClick={startNewPlanWizard}
                className="h-9 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Nueva planificación</span>
              </button>
            </div>

            {loadingHistory ? (
              <div className="p-10 text-center text-[13.5px] text-[#4B525E]">
                Cargando planificaciones del edificio…
              </div>
            ) : plans.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-[14px] font-medium text-[#132347]">
                  Aún no has cargado una planificación para este edificio.
                </p>
                <p className="text-[13px] text-[#4B525E] max-w-[460px] mx-auto">
                  Inicia el asistente paso a paso para subir tu Excel semanal, validar restricciones
                  contra ERP y activar las automatizaciones por tarea.
                </p>
                <button
                  type="button"
                  onClick={startNewPlanWizard}
                  className="h-9 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar primera planificación</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[#FAF9F6] border-b border-[#E2E0D8] text-[11.5px] font-semibold uppercase tracking-wider text-[#4B525E] whitespace-nowrap">
                      <th className="py-2.5 px-3.5">Planificación</th>
                      <th className="py-2.5 px-3.5">Semanas y Vigencia</th>
                      <th className="py-2.5 px-3.5">Partidas y Restricciones</th>
                      <th className="py-2.5 px-3.5">Automatizaciones</th>
                      <th className="py-2.5 px-3.5">Estado</th>
                      <th className="py-2.5 px-3.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E0D8]">
                    {plans.map((p) => {
                      const csts = p.tasks.flatMap((t) =>
                        t.constraints.filter((c) => c.approvalStatus !== 'REJECTED'),
                      );
                      const openCsts = csts.filter((c) => c.releaseStatus !== 'LIBERADA').length;
                      const autosCount = p.tasks.reduce(
                        (acc, t) => acc + t.automations.filter((a) => a.enabled).length,
                        0,
                      );
                      return (
                        <tr key={p.id} className="hover:bg-[#FAF9F6] transition-colors">
                          <td className="py-3 px-3.5">
                            <div className="font-semibold text-[#132347]">{p.title}</div>
                            <div className="text-[11.5px] text-[#6B7280] mt-0.5">
                              Ingresada {formatDateEs(p.uploadedAt)} · {p.sourceFilename}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 whitespace-nowrap">
                            <div className="font-numeric font-semibold text-[#132347]">
                              Semana {p.startWeekNumber} → {p.endWeekNumber}{' '}
                              <span className="font-normal text-[#6B7280]">({p.horizonWeeks} sem.)</span>
                            </div>
                            <div className="text-[11.5px] text-[#4B525E] mt-0.5">
                              {formatDateEs(p.startDate)} al {formatDateEs(p.endDate)}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 whitespace-nowrap">
                            <div className="font-medium text-[#17191C]">
                              <span className="font-numeric">{p.tasks.length}</span> tareas
                            </div>
                            <div className="text-[12px] text-[#6B7280]">
                              {openCsts === 0 ? (
                                <span className="text-[#157347] font-medium">Todo liberado</span>
                              ) : (
                                <span className="text-[#B42318] font-medium">
                                  {openCsts} {openCsts === 1 ? 'restricción abierta' : 'restricciones abiertas'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 font-numeric text-[#132347] whitespace-nowrap">
                            {autosCount} activa{autosCount === 1 ? '' : 's'}
                          </td>
                          <td className="py-3 px-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-[4px] border text-[11.5px] font-semibold ${
                                p.status === 'ACTIVE'
                                  ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                                  : 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]'
                              }`}
                            >
                              {p.status === 'ACTIVE' ? 'En seguimiento' : 'En revisión'}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openExistingPlan(p, 3)}
                              className="h-8 px-3 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#EFEDE7] text-[#132347] text-[12.5px] font-medium"
                            >
                              Revisar detalle
                            </button>
                            {onOpenControl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenControl({
                                    projectId: p.projectId,
                                    buildingId: p.buildingId,
                                    planId: p.id,
                                  })
                                }
                                className="h-8 px-3 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium"
                              >
                                Seguimiento
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ==================== 4-STEP PLANNING WIZARD ==================== */
        <div className="space-y-4">
          {/* Wizard Stepper Header */}
          <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setView('history')}
                className="text-[13px] font-medium text-[#1C3D8C] hover:underline inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Volver al histórico del edificio</span>
              </button>

              {activePlan ? (
                <div className="text-[12.5px] text-[#4B525E]">
                  <strong className="text-[#132347]">{activePlan.title}</strong> ·{' '}
                  <span className="font-numeric">
                    Sem. {activePlan.startWeekNumber}–{activePlan.endWeekNumber}
                  </span>{' '}
                  ({formatDateEs(activePlan.startDate)} al {formatDateEs(activePlan.endDate)})
                </div>
              ) : null}
            </div>

            <ol className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              {(
                [
                  { step: 1, title: '1. Carga y Fechas', sub: 'Excel + semana inicio' },
                  { step: 2, title: '2. Semanas', sub: 'Cruce ERP por semana' },
                  { step: 3, title: '3. Tareas y Restricciones', sub: 'Automatizaciones (1..N)' },
                  { step: 4, title: '4. Resumen y Activación', sub: 'Disparo de agentes' },
                ] as const
              ).map((s) => {
                const enabled = s.step === 1 || Boolean(activePlan);
                const current = wizardStep === s.step;
                const done = wizardStep > s.step && Boolean(activePlan);
                return (
                  <li key={s.step}>
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => enabled && setWizardStep(s.step)}
                      className={`w-full text-left px-3 py-2.5 rounded-[6px] border transition-colors ${
                        current
                          ? 'bg-[#132347] text-white border-[#132347]'
                          : done
                            ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                            : 'bg-[#FAF9F6] text-[#4B525E] border-[#E2E0D8] disabled:opacity-50'
                      }`}
                    >
                      <div className="text-[12.5px] font-semibold">{s.title}</div>
                      <div
                        className={`text-[11px] ${
                          current ? 'text-[#CBD5E1]' : done ? 'text-[#087661]' : 'text-[#6B7280]'
                        }`}
                      >
                        {s.sub}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* ---------- WIZARD STEP 1: UPLOAD & START DATE ---------- */}
          {wizardStep === 1 ? (
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-6 max-w-[780px] mx-auto space-y-5">
              <div>
                <h3 className="text-[17px] font-semibold text-[#132347]">
                  Paso 1 · Sube la planificación semanal del edificio
                </h3>
                <p className="text-[13.5px] text-[#4B525E] mt-0.5">
                  Indica la fecha de la semana de inicio para proyectar el calendario real y sube tu
                  Excel o CSV de tareas (corto/mediano plazo).
                </p>
              </div>

              <form onSubmit={handleUploadSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="upload-start-date"
                      className="block text-[12px] font-semibold text-[#132347] mb-1"
                    >
                      Fecha semana de inicio *
                    </label>
                    <input
                      id="upload-start-date"
                      type="date"
                      required
                      value={uploadStartDate}
                      onChange={(e) => {
                        const val = e.target.value;
                        setUploadStartDate(val);
                        if (val) setUploadEndDate(addDaysLocalIso(val, 20));
                      }}
                      className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px] font-numeric"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="upload-end-date"
                      className="block text-[12px] font-semibold text-[#132347] mb-1"
                    >
                      Fecha estimada de cierre
                    </label>
                    <input
                      id="upload-end-date"
                      type="date"
                      value={uploadEndDate}
                      onChange={(e) => setUploadEndDate(e.target.value)}
                      className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px] font-numeric"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="upload-plan-title"
                      className="block text-[12px] font-semibold text-[#132347] mb-1"
                    >
                      Nombre referencial (opcional)
                    </label>
                    <input
                      id="upload-plan-title"
                      type="text"
                      placeholder="Ej: Terminaciones Piso 3"
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                    />
                  </div>
                </div>

                {/* Upload Drop Box */}
                <div className="border-2 border-dashed border-[#C8C5BA] rounded-[8px] bg-[#FAF9F6] p-6 text-center space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => setPendingFile(e.target.files?.[0] || null)}
                  />
                  <div className="w-10 h-10 rounded-[8px] bg-[#EBF0FA] text-[#1C3D8C] flex items-center justify-center mx-auto">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[14px] font-semibold text-[#132347]">
                      {pendingFile
                        ? `Archivo seleccionado: ${pendingFile.name}`
                        : 'Sube aquí tu Excel (.xlsx) o CSV de planificación'}
                    </div>
                    <p className="text-[12.5px] text-[#4B525E] mt-0.5">
                      Cada fila se procesa como una tarea de su semana correspondiente, cruzando
                      stock y OC en ERP automáticamente.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={busyKey !== null}
                      className="h-9 px-4 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#EFEDE7] text-[#132347] text-[13px] font-medium inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-4 h-4" />
                      <span>{pendingFile ? 'Cambiar archivo' : 'Elegir archivo Excel / CSV'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDownloadSample()}
                      disabled={busyKey !== null}
                      className="h-9 px-3.5 rounded-[6px] border border-[#E2E0D8] bg-white hover:bg-[#EFEDE7] text-[#4B525E] text-[12.5px] font-medium inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Descargar plantilla de ejemplo (3 semanas)</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E0D8]">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleLoadDemoExample()}
                    className="h-9 px-3.5 rounded-[6px] border border-[#1C3D8C] bg-[#EBF0FA] hover:bg-[#DCE5F7] text-[#132347] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {busyKey === 'demo' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-[#1C3D8C]" />
                    )}
                    <span>Cargar planificación de ejemplo (3 semanas)</span>
                  </button>

                  <button
                    type="submit"
                    disabled={!pendingFile || busyKey !== null}
                    className="h-10 px-5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    {busyKey === 'upload' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Procesando con IA y ERP…</span>
                      </>
                    ) : (
                      <>
                        <span>Procesar planificación</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          ) : null}

          {/* ---------- WIZARD STEP 2: WEEKS OVERVIEW ---------- */}
          {wizardStep === 2 && activePlan ? (
            <div className="space-y-4">
              <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-[12px] font-semibold text-[#157347] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Archivo procesado · Detectadas {weeksSummary.length}{' '}
                      {weeksSummary.length === 1 ? 'semana' : 'semanas'} ({activePlan.tasks.length}{' '}
                      tareas)
                    </span>
                  </div>
                  <h3 className="text-[17px] font-semibold text-[#132347] mt-1">
                    Paso 2 · Selecciona una semana para revisar sus tareas y restricciones
                  </h3>
                </div>

                <div className="px-3.5 py-2 rounded-[6px] bg-[#FAF9F6] border border-[#E2E0D8] text-[12px] text-[#4B525E] flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#087661]" />
                  <span>
                    <strong>{activePlan.erpSummary.systemName}</strong> ·{' '}
                    <span className="font-numeric">{activePlan.erpSummary.skuCount}</span> SKUs ·{' '}
                    <span className="font-numeric">{activePlan.erpSummary.openPoCount}</span> OC
                    abiertas
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {weeksSummary.map((w) => (
                  <div
                    key={w.weekNumber}
                    className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="px-2 py-0.5 rounded-[4px] bg-[#132347] text-white font-numeric text-[11.5px] font-semibold">
                            Semana {w.weekNumber} · Sem. {w.calendarWeekNumber}
                          </span>
                          <div className="text-[12px] text-[#6B7280] mt-1">
                            {formatDateEs(w.startDate)} al {formatDateEs(w.endDate)}
                          </div>
                        </div>
                        {w.blocked === 0 ? (
                          <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-[4px] bg-[#EDF7F1] text-[#157347] border border-[#B7E1C8] text-[11.5px] font-semibold">
                            Liberada
                          </span>
                        ) : (
                          <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-[4px] bg-[#FEF3F2] text-[#B42318] border border-[#FECDCA] font-numeric text-[11.5px] font-semibold">
                            {w.blocked} {w.blocked === 1 ? 'restricción' : 'restricciones'}
                          </span>
                        )}
                      </div>

                      <div className="divide-y divide-[#EFEDE7] border-y border-[#EFEDE7]">
                        {w.tasks.map((t) => (
                          <div key={t.id} className="py-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold text-[#17191C] truncate">
                                {t.name}
                              </div>
                              <div className="text-[11.5px] text-[#6B7280]">
                                {t.wbsCode} ·{' '}
                                {t.executionMode === 'POR_LA_CASA' ? 'Por la casa' : 'Subcontrato'}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[12px]">
                        <div className="px-2.5 py-1.5 rounded-[6px] bg-[#FAF9F6] border border-[#E2E0D8]">
                          <span className="text-[#6B7280] block">Verificaciones OK</span>
                          <strong className="font-numeric text-[#157347]">
                            {w.satisfied} / {w.constraintsTotal}
                          </strong>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-[6px] bg-[#FAF9F6] border border-[#E2E0D8]">
                          <span className="text-[#6B7280] block">Automatizaciones</span>
                          <strong className="font-numeric text-[#132347]">
                            {w.activeAutos} propuesta(s)
                          </strong>
                        </div>
                      </div>

                      {w.riskClp > 0 ? (
                        <div className="text-[12px] text-[#B42318] font-medium">
                          Exposición en riesgo:{' '}
                          <strong className="font-numeric">{formatClp(w.riskClp)}</strong>
                        </div>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedWeek(w.weekNumber);
                        setSelectedTaskId(w.tasks[0]?.id || '');
                        setWizardStep(3);
                      }}
                      className="w-full h-9 px-3.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
                    >
                      <span>Revisar Semana {w.weekNumber}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setWizardStep(4)}
                  className="h-9 px-4 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#EFEDE7] text-[#132347] text-[13px] font-medium inline-flex items-center gap-1.5"
                >
                  <span>Ir al resumen final (Paso 4)</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : null}

          {/* ---------- WIZARD STEP 3: TASK RESTRICTIONS & EDITABLE AUTOMATIONS ---------- */}
          {wizardStep === 3 && activePlan ? (
            <div className="space-y-4">
              {/* Week & Task Selector Bar */}
              <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {weeksSummary.map((w) => {
                      const active = w.weekNumber === selectedWeek;
                      return (
                        <button
                          key={w.weekNumber}
                          type="button"
                          onClick={() => {
                            setSelectedWeek(w.weekNumber);
                            setSelectedTaskId(w.tasks[0]?.id || '');
                          }}
                          className={`h-8 px-3 rounded-[6px] text-[12.5px] font-semibold transition-colors inline-flex items-center gap-1.5 ${
                            active
                              ? 'bg-[#132347] text-white'
                              : 'bg-[#FAF9F6] border border-[#E2E0D8] text-[#4B525E] hover:text-[#132347]'
                          }`}
                        >
                          <span>
                            Semana {w.weekNumber} (Sem. {w.calendarWeekNumber})
                          </span>
                          {w.blocked > 0 ? (
                            <span
                              className={`px-1.5 py-0.2 rounded font-numeric text-[11px] ${
                                active
                                  ? 'bg-[#B42318] text-white'
                                  : 'bg-[#FEF3F2] text-[#B42318]'
                              }`}
                            >
                              {w.blocked}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setWizardStep(4)}
                    className="h-8 px-3.5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                  >
                    <span>Continuar al resumen</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Tasks inside selected week */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-[#EFEDE7]">
                  {currentWeekTasks.map((t) => {
                    const active = selectedTask?.id === t.id;
                    const openBlocks = t.constraints.filter(
                      (c) => c.approvalStatus !== 'REJECTED' && c.releaseStatus !== 'LIBERADA',
                    ).length;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTaskId(t.id)}
                        className={`text-left p-3 rounded-[6px] border transition-colors ${
                          active
                            ? 'bg-[#EBF0FA]/60 border-[#1C3D8C]'
                            : 'bg-[#FAF9F6] border-[#E2E0D8] hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11.5px]">
                          <span className="font-mono font-semibold text-[#1C3D8C]">
                            {t.wbsCode}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-[4px] border font-medium ${
                              t.executionMode === 'POR_LA_CASA'
                                ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                                : 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]'
                            }`}
                          >
                            {t.executionMode === 'POR_LA_CASA' ? 'Por la casa' : 'Subcontratista'}
                          </span>
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#132347] mt-1 truncate">
                          {t.name}
                        </div>
                        <div className="text-[11.5px] text-[#6B7280] mt-0.5 flex items-center justify-between">
                          <span>{t.zone}</span>
                          <span className="font-numeric font-semibold text-[#132347]">
                            {openBlocks === 0 ? '0 trabas' : `${openBlocks} por subsanar`}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Task Verification Matrix & Task Automations */}
              {selectedTask ? (
                <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 space-y-4">
                  {/* Task Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E2E0D8]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#4B525E]">
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#132347] text-white font-numeric font-semibold">
                          Semana {selectedTask.weekNumber} · Sem. {selectedTask.calendarWeekNumber}
                        </span>
                        <span className="font-mono font-semibold text-[#1C3D8C]">
                          {selectedTask.wbsCode}
                        </span>
                        <span>·</span>
                        <span>{selectedTask.zone}</span>
                        <span>·</span>
                        <span>
                          {formatDateEs(selectedTask.plannedStart)} al{' '}
                          {formatDateEs(selectedTask.plannedEnd)}
                        </span>
                      </div>
                      <h3 className="text-[18px] font-semibold text-[#132347] mt-1">
                        {selectedTask.name}
                      </h3>
                      {selectedTask.riskClp > 0 ? (
                        <div className="text-[12.5px] text-[#B42318] font-medium mt-0.5">
                          Riesgo si no se subsana antes de iniciar:{' '}
                          <strong className="font-numeric">
                            {selectedTask.riskDays} {selectedTask.riskDays === 1 ? 'día' : 'días'} ·{' '}
                            {formatClp(selectedTask.riskClp)}
                          </strong>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-[6px] border border-[#C8C5BA] p-0.5 bg-[#FAF9F6]">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleModeChange('POR_LA_CASA')}
                          className={`px-2.5 py-1 rounded-[4px] text-[12px] font-medium ${
                            selectedTask.executionMode === 'POR_LA_CASA'
                              ? 'bg-[#132347] text-white'
                              : 'text-[#4B525E]'
                          }`}
                        >
                          Por la casa
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleModeChange('SUBCONTRATISTA')}
                          className={`px-2.5 py-1 rounded-[4px] text-[12px] font-medium ${
                            selectedTask.executionMode === 'SUBCONTRATISTA'
                              ? 'bg-[#132347] text-white'
                              : 'text-[#4B525E]'
                          }`}
                        >
                          Subcontratista
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleMoreAiSuggestions()}
                        className="h-8 px-3 rounded-[6px] border border-[#C5D4F2] bg-[#EBF0FA] hover:bg-[#DCE5F7] text-[#132347] text-[12px] font-medium inline-flex items-center gap-1.5"
                      >
                        {busyKey === `ai-more:${selectedTask.id}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-[#1C3D8C]" />
                        )}
                        <span>Sugerir con IA</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowAddConstraint((v) => !v)}
                        className="h-8 px-3 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#FAF9F6] text-[#132347] text-[12px] font-medium inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar restricción</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowCreateAutoModal((v) => !v)}
                        className="h-8 px-3 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12px] font-medium inline-flex items-center gap-1"
                      >
                        <Workflow className="w-3.5 h-3.5" />
                        <span>+ Automatización</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline Add Constraint Form */}
                  {showAddConstraint ? (
                    <form
                      onSubmit={handleAddConstraintSubmit}
                      className="p-4 rounded-[8px] bg-[#FAF9F6] border border-[#C8C5BA] space-y-3"
                    >
                      <div className="text-[13px] font-semibold text-[#132347]">
                        Agregar restricción o verificación a esta tarea
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          value={newCategory}
                          onChange={(e) =>
                            setNewCategory(e.target.value as LookaheadConstraintCategory)
                          }
                          className="h-9 px-2.5 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                        >
                          <option value="ARQUITECTURA">Definición Técnica / Arquitectura</option>
                          <option value="MATERIALES">Materiales · Bodega ERP</option>
                          <option value="MANO_DE_OBRA">Personal / Cuadrilla</option>
                          <option value="SEGURIDAD">Seguridad (HSE)</option>
                          <option value="TERRENO">Cancha / Terreno</option>
                        </select>
                        <input
                          type="text"
                          required
                          placeholder="Ej: Definir qué modelo de cerámica instalar en piso 3"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px] sm:col-span-2"
                        />
                      </div>
                      <input
                        type="text"
                        placeholder="Detalle o instrucción adicional (opcional)"
                        value={newDetail}
                        onChange={(e) => setNewDetail(e.target.value)}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#374151]">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={newAutoWithAi}
                              onChange={(e) => setNewAutoWithAi(e.target.checked)}
                            />
                            <span>Generar propuesta de automatización con IA</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={newSaveToTemplate}
                              onChange={(e) => setNewSaveToTemplate(e.target.checked)}
                            />
                            <span>Aprender para tareas similares futuras</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowAddConstraint(false)}
                            className="h-8 px-3 rounded-[6px] text-[12px] text-[#4B525E] hover:bg-[#EFEDE7]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={busyKey === 'add-constraint'}
                            className="h-8 px-3.5 rounded-[6px] bg-[#132347] text-white text-[12px] font-medium"
                          >
                            Agregar y automatizar
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : null}

                  {/* Inline Add Standalone Task Automation Form */}
                  {showCreateAutoModal ? (
                    <form
                      onSubmit={handleCreateStandaloneAutomation}
                      className="p-4 rounded-[8px] bg-[#EBF0FA]/50 border border-[#C5D4F2] space-y-3"
                    >
                      <div className="text-[13px] font-semibold text-[#132347]">
                        Nueva automatización específica para "{selectedTask.name}" (independiente de
                        reglas globales)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          required
                          placeholder="Ej: Consultar stock omnicanal y tono de cerámica"
                          value={createAutoName}
                          onChange={(e) => setCreateAutoName(e.target.value)}
                          className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                        />
                        <input
                          type="text"
                          placeholder="Instrucción o pregunta para el agente (opcional si usas IA)"
                          value={createAutoPrompt}
                          onChange={(e) => setCreateAutoPrompt(e.target.value)}
                          className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[12px] text-[#132347] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={createAutoUseAi}
                            onChange={(e) => setCreateAutoUseAi(e.target.checked)}
                          />
                          <span>Completar canales, destinatario y campos esperados con IA</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowCreateAutoModal(false)}
                            className="h-8 px-3 rounded-[6px] text-[12px] text-[#4B525E]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={busyKey === 'create-auto'}
                            className="h-8 px-3.5 rounded-[6px] bg-[#132347] text-white text-[12px] font-medium"
                          >
                            Crear automatización
                          </button>
                        </div>
                      </div>
                    </form>
                  ) : null}

                  {/* 4-COLUMN RESTRICTION & AUTOMATION TABLE (Whiteboard Matrix) */}
                  <div className="overflow-x-auto border border-[#E2E0D8] rounded-[8px]">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr className="bg-[#FAF9F6] border-b border-[#E2E0D8] text-[11.5px] font-semibold uppercase tracking-wider text-[#4B525E] whitespace-nowrap">
                          <th className="py-2.5 px-3.5 w-[32%]">Restricción / Verificación</th>
                          <th className="py-2.5 px-3.5 w-[14%]">¿Se cumple?</th>
                          <th className="py-2.5 px-3.5 w-[32%]">
                            Propuesta · Automatización de Tarea
                          </th>
                          <th className="py-2.5 px-3.5 w-[22%] text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E0D8]">
                        {selectedTask.constraints
                          .filter((c) => c.approvalStatus !== 'REJECTED')
                          .map((cst) => {
                            const cat = CATEGORY_META[cst.category];
                            const CatIcon = cat.Icon;
                            const isSatisfied = cst.releaseStatus === 'LIBERADA';
                            const isRunning = cst.releaseStatus === 'EN_GESTION';
                            const linkedAuto = selectedTask.automations.find(
                              (a) => a.id === cst.automationId || a.constraintId === cst.id,
                            );

                            return (
                              <tr key={cst.id} className="align-top hover:bg-[#FAF9F6]/60">
                                {/* Col 1: Restriction */}
                                <td className="py-3.5 px-3.5 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[11px] font-semibold ${cat.badgeClass}`}
                                    >
                                      <CatIcon className="w-3 h-3" />
                                      {cat.label}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FAF9F6] border border-[#E2E0D8] text-[10.5px] font-medium text-[#4B525E]">
                                      {cst.origin === 'AI_SUGGESTED'
                                        ? 'IA'
                                        : cst.origin === 'MANUAL'
                                          ? 'Manual'
                                          : cst.origin === 'LEARNED'
                                            ? 'Aprendida'
                                            : 'Plantilla'}
                                    </span>
                                  </div>
                                  <div className="font-semibold text-[#132347]">{cst.title}</div>
                                  <p className="text-[12px] text-[#4B525E] leading-snug">
                                    {cst.detail}
                                  </p>
                                  {cst.erp ? (
                                    <div
                                      className={`text-[11.5px] px-2.5 py-1.5 rounded-[5px] border ${
                                        isSatisfied
                                          ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                                          : 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]'
                                      }`}
                                    >
                                      <strong>ERP:</strong> {cst.erp.summary}
                                    </div>
                                  ) : null}
                                </td>

                                {/* Col 2: ¿Se cumple? */}
                                <td className="py-3.5 px-3.5">
                                  {isSatisfied ? (
                                    <div className="space-y-1.5">
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[#EDF7F1] border border-[#B7E1C8] text-[#157347] text-[12px] font-semibold">
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        <span>Satisfecha</span>
                                      </span>
                                      <div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleToggleConstraintSatisfied(
                                              selectedTask,
                                              cst,
                                              false,
                                            )
                                          }
                                          className="text-[11px] text-[#6B7280] hover:underline"
                                        >
                                          Reabrir
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="space-y-1.5">
                                      <span
                                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border text-[12px] font-semibold ${
                                          isRunning
                                            ? 'bg-[#EBF0FA] border-[#C5D4F2] text-[#1C3D8C]'
                                            : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
                                        }`}
                                      >
                                        {isRunning ? (
                                          <span>En gestión</span>
                                        ) : (
                                          <>
                                            <X className="w-3.5 h-3.5" />
                                            <span>No cumple</span>
                                          </>
                                        )}
                                      </span>
                                      {cst.riskDays > 0 ? (
                                        <div className="text-[11px] font-numeric text-[#B42318] font-medium">
                                          +{cst.riskDays}d · {formatClp(cst.riskClp)}
                                        </div>
                                      ) : null}
                                      <div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleToggleConstraintSatisfied(
                                              selectedTask,
                                              cst,
                                              true,
                                            )
                                          }
                                          className="text-[11px] text-[#157347] font-medium hover:underline"
                                        >
                                          Marcar cumplida
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </td>

                                {/* Col 3: Proposal / Editable Task Automation */}
                                <td className="py-3.5 px-3.5">
                                  {isSatisfied ? (
                                    <span className="text-[12px] text-[#157347]">
                                      — Sin acción requerida (restricción satisfecha)
                                    </span>
                                  ) : linkedAuto ? (
                                    <div className="space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-[#132347] text-[12.5px]">
                                          {linkedAuto.name}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[#132347] text-[10.5px] font-medium">
                                          {linkedAuto.origin === 'AI_GENERATED'
                                            ? 'IA'
                                            : linkedAuto.origin === 'MANUAL'
                                              ? 'Manual'
                                              : 'Plantilla'}
                                        </span>
                                      </div>

                                      <div className="text-[12px] text-[#4B525E] line-clamp-2">
                                        {linkedAuto.objectivePrompt}
                                      </div>

                                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                                        {linkedAuto.executionOwner === 'FIELD_CHIEF_REMINDER' ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#FDF3EC] border border-[#F5CBB0] text-[#B84A0E] font-medium">
                                            <Bell className="w-3 h-3" />
                                            <span>Gestión propia · Recordatorio a Jefe de Obra</span>
                                          </span>
                                        ) : (
                                          <>
                                            <span className="px-2 py-0.5 rounded-[4px] bg-[#FAF9F6] border border-[#E2E0D8] text-[#132347] font-medium">
                                              Para: {linkedAuto.targetName} (
                                              {linkedAuto.targetRoleLabel})
                                            </span>
                                            {linkedAuto.channels.map((ch) => (
                                              <span
                                                key={ch}
                                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#EBF0FA] text-[#1C3D8C] font-medium"
                                              >
                                                <ChannelBadgeIcon channel={ch} />
                                                <span>{CHANNEL_LABELS[ch]}</span>
                                              </span>
                                            ))}
                                          </>
                                        )}
                                      </div>

                                      {linkedAuto.lastOutcome ? (
                                        <div className="text-[11.5px] text-[#157347] bg-[#EDF7F1] border border-[#B7E1C8] rounded-[4px] px-2 py-1">
                                          {linkedAuto.lastOutcome}
                                        </div>
                                      ) : null}
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void api
                                          .createLookaheadTaskAutomation(
                                            activePlan.id,
                                            selectedTask.id,
                                            {
                                              constraintId: cst.id,
                                              generateWithAi: true,
                                            },
                                          )
                                          .then(syncUpdatedPlan)
                                      }
                                      className="h-8 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[12px] font-medium text-[#132347] inline-flex items-center gap-1.5"
                                    >
                                      <Sparkles className="w-3.5 h-3.5 text-[#1C3D8C]" />
                                      <span>Generar automatización IA</span>
                                    </button>
                                  )}
                                </td>

                                {/* Col 4: Action (View/Edit + Approve ✓ / Self / Reject ✗) */}
                                <td className="py-3.5 px-3.5 text-right whitespace-nowrap">
                                  {!isSatisfied && linkedAuto ? (
                                    <div className="flex flex-col items-end gap-1.5">
                                      <div className="inline-flex items-center gap-1.5 flex-nowrap">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openAutomationEditor(selectedTask, linkedAuto)
                                          }
                                          className="h-7 px-2.5 whitespace-nowrap shrink-0 rounded-[5px] border border-[#C8C5BA] bg-white hover:border-[#1C3D8C] hover:bg-[#EBF0FA]/40 text-[#132347] text-[11.5px] font-semibold inline-flex items-center gap-1"
                                          title="Abrir editor visual de flujo"
                                        >
                                          <Pencil className="w-3 h-3 shrink-0" />
                                          <span>Editar flujo</span>
                                        </button>

                                        <button
                                          type="button"
                                          disabled={busyKey !== null}
                                          onClick={() =>
                                            void handleQuickAutomationDecision(
                                              selectedTask,
                                              linkedAuto,
                                              'APPROVE_AGENT',
                                            )
                                          }
                                          aria-label="Aprobar automatización del agente"
                                          className={`h-7 px-2.5 whitespace-nowrap shrink-0 rounded-[5px] text-[11.5px] font-semibold inline-flex items-center gap-1 border ${
                                            linkedAuto.enabled &&
                                            linkedAuto.executionOwner === 'AGENT'
                                              ? 'bg-[#157347] text-white border-[#157347]'
                                              : 'bg-white text-[#4B525E] border-[#C8C5BA] hover:bg-[#EDF7F1]'
                                          }`}
                                        >
                                          <Check className="w-3.5 h-3.5 shrink-0" />
                                          <span>Sí</span>
                                        </button>

                                        <button
                                          type="button"
                                          disabled={busyKey !== null}
                                          onClick={() =>
                                            void handleQuickAutomationDecision(
                                              selectedTask,
                                              linkedAuto,
                                              'DISABLE',
                                            )
                                          }
                                          aria-label="Rechazar automatización"
                                          className={`h-7 px-2 whitespace-nowrap shrink-0 rounded-[5px] text-[11.5px] font-semibold inline-flex items-center border ${
                                            !linkedAuto.enabled
                                              ? 'bg-[#B42318] text-white border-[#B42318]'
                                              : 'bg-white text-[#4B525E] border-[#C8C5BA] hover:bg-[#FEF3F2]'
                                          }`}
                                        >
                                          <X className="w-3.5 h-3.5 shrink-0" />
                                        </button>
                                      </div>

                                      <button
                                        type="button"
                                        disabled={busyKey !== null}
                                        onClick={() =>
                                          void handleQuickAutomationDecision(
                                            selectedTask,
                                            linkedAuto,
                                            'SELF_REMINDER',
                                          )
                                        }
                                        className={`text-[11px] hover:underline ${
                                          linkedAuto.enabled &&
                                          linkedAuto.executionOwner === 'FIELD_CHIEF_REMINDER'
                                            ? 'text-[#B84A0E] font-semibold'
                                            : 'text-[#6B7280]'
                                        }`}
                                      >
                                        Lo gestiono yo (recordarme)
                                      </button>
                                    </div>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>

                  {/* Additional Standalone Automations of this Task */}
                  {standaloneAutomations.length > 0 ? (
                    <div className="space-y-2 pt-2">
                      <div className="text-[12.5px] font-semibold text-[#132347] flex items-center gap-1.5">
                        <Workflow className="w-4 h-4 text-[#1C3D8C]" />
                        <span>
                          Otras automatizaciones configuradas en esta tarea (
                          {standaloneAutomations.length})
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {standaloneAutomations.map((auto) => (
                          <div
                            key={auto.id}
                            className="p-3 rounded-[6px] border border-[#E2E0D8] bg-[#FAF9F6] flex items-start justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="text-[13px] font-semibold text-[#132347]">
                                {auto.name}
                              </div>
                              <div className="text-[12px] text-[#4B525E] line-clamp-2">
                                {auto.objectivePrompt}
                              </div>
                              <div className="text-[11px] text-[#6B7280]">
                                {auto.targetName} · {auto.channels.join(' → ')}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openAutomationEditor(selectedTask, auto)}
                                className="h-7 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[11.5px] font-medium"
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleQuickAutomationDecision(
                                    selectedTask,
                                    auto,
                                    auto.enabled ? 'DISABLE' : 'APPROVE_AGENT',
                                  )
                                }
                                className={`h-7 px-2.5 rounded-[5px] text-[11.5px] font-semibold ${
                                  auto.enabled
                                    ? 'bg-[#157347] text-white'
                                    : 'bg-[#EFEDE7] text-[#4B525E]'
                                }`}
                              >
                                {auto.enabled ? 'Activa' : 'Inactiva'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* ---------- WIZARD STEP 4: SUMMARY & AGENT ACTIVATION ---------- */}
          {wizardStep === 4 && activePlan ? (
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E2E0D8]">
                <div>
                  <div className="text-[12px] font-semibold uppercase tracking-wider text-[#1C3D8C]">
                    Paso 4 · Confirmación Final
                  </div>
                  <h3 className="text-[19px] font-semibold text-[#132347] mt-0.5">
                    Resumen de Planificación y Automatizaciones a Ejecutar
                  </h3>
                  <p className="text-[13.5px] text-[#4B525E] mt-0.5">
                    {activePlan.projectName}
                    {activePlan.buildingName ? ` · ${activePlan.buildingName}` : ''} — Semana{' '}
                    {activePlan.startWeekNumber} a Semana {activePlan.endWeekNumber} (
                    {formatDateEs(activePlan.startDate)} al {formatDateEs(activePlan.endDate)})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {activePlan.status === 'ACTIVE' && onOpenControl ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenControl({
                          projectId: activePlan.projectId,
                          buildingId: activePlan.buildingId,
                          planId: activePlan.id,
                        })
                      }
                      className="h-10 px-5 rounded-[6px] bg-[#157347] hover:bg-[#087661] text-white text-[13.5px] font-semibold inline-flex items-center gap-2"
                    >
                      <span>Ir a Seguimiento y Control en vivo</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleActivatePlan()}
                    className="h-10 px-5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13.5px] font-semibold inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    {busyKey === 'activate' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Activando agentes…</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4" />
                        <span>
                          {activePlan.status === 'ACTIVE'
                            ? 'Despachar automatizaciones nuevas'
                            : 'Finalizar y activar agentes'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                  <div className="text-[12px] text-[#6B7280]">Tareas planificadas</div>
                  <div className="text-[22px] font-bold font-numeric text-[#132347] mt-0.5">
                    {planTotals.tasksCount}
                  </div>
                  <div className="text-[11.5px] text-[#4B525E]">
                    {planTotals.inHouseCount} por la casa · {planTotals.subCount} subcontrato
                  </div>
                </div>

                <div className="p-3.5 rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8]">
                  <div className="text-[12px] text-[#157347]">Restricciones satisfechas</div>
                  <div className="text-[22px] font-bold font-numeric text-[#157347] mt-0.5">
                    {planTotals.satisfiedCount}
                  </div>
                  <div className="text-[11.5px] text-[#087661]">Verificadas sin bloqueo</div>
                </div>

                <div className="p-3.5 rounded-[8px] bg-[#FEF3F2] border border-[#FECDCA]">
                  <div className="text-[12px] text-[#B42318]">Restricciones por destrabar</div>
                  <div className="text-[22px] font-bold font-numeric text-[#B42318] mt-0.5">
                    {planTotals.unsatisfiedCount}
                  </div>
                  <div className="text-[11.5px] font-numeric text-[#B42318]">
                    Riesgo: {formatClp(planTotals.totalRiskClp)}
                  </div>
                </div>

                <div className="p-3.5 rounded-[8px] bg-[#EBF0FA] border border-[#C5D4F2]">
                  <div className="text-[12px] text-[#1C3D8C]">
                    Automatizaciones de esta planificación
                  </div>
                  <div className="text-[22px] font-bold font-numeric text-[#132347] mt-0.5">
                    {planTotals.enabledAutos}
                  </div>
                  <div className="text-[11.5px] text-[#1C3D8C]">
                    Aisladas de las reglas globales
                  </div>
                </div>
              </div>

              {/* List of Task Automations to launch */}
              <div className="space-y-2.5">
                <h4 className="text-[14px] font-semibold text-[#132347] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#1C3D8C]" />
                  <span>
                    Detalle de automatizaciones aprobadas por tarea ({planTotals.enabledAutos})
                  </span>
                </h4>

                <div className="border border-[#E2E0D8] rounded-[8px] divide-y divide-[#E2E0D8]">
                  {activePlan.tasks.flatMap((t) =>
                    t.automations
                      .filter((a) => a.enabled)
                      .map((auto) => (
                        <div
                          key={auto.id}
                          className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[#FAF9F6]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-[12px]">
                              <span className="font-numeric font-semibold text-[#132347]">
                                Sem. {t.calendarWeekNumber} (S{t.weekNumber})
                              </span>
                              <span>·</span>
                              <span className="font-medium text-[#1C3D8C]">{t.name}</span>
                              <span>·</span>
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[11px] font-medium text-[#132347]">
                                {auto.executionOwner === 'FIELD_CHIEF_REMINDER'
                                  ? 'Recordatorio a Jefe de Obra'
                                  : `Agente → ${auto.targetName}`}
                              </span>
                            </div>
                            <div className="text-[13.5px] font-semibold text-[#17191C] mt-0.5">
                              {auto.name}
                            </div>
                            <div className="text-[12px] text-[#4B525E] truncate">
                              {auto.objectivePrompt}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11.5px] font-medium text-[#1C3D8C]">
                              {auto.channels.map((c) => CHANNEL_LABELS[c]).join(' → ')}
                            </span>
                            <button
                              type="button"
                              onClick={() => openAutomationEditor(t, auto)}
                              className="h-7 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[11.5px] font-medium text-[#132347]"
                            >
                              Editar
                            </button>
                          </div>
                        </div>
                      )),
                  )}
                  {planTotals.enabledAutos === 0 ? (
                    <div className="p-6 text-center text-[13px] text-[#6B7280]">
                      No hay automatizaciones activas en esta planificación (todas las restricciones
                      están satisfechas o fueron desactivadas).
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
