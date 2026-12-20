'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  BookOpen,
  Building2,
  ChevronDown,
  FileSpreadsheet,
  RotateCcw,
  Settings,
  Sparkles,
  Users,
} from 'lucide-react';
import type {
  AutomationStep,
  ChecklistCategory,
  ErpSnapshot,
  ExecutionMode,
  ProjectState,
  TaskPlaybook,
} from '@/lib/types';
import type { IntegrationStatus } from '@/lib/comms';
import { LookaheadBoard } from '@/components/LookaheadBoard';
import { AutomationEditor } from '@/components/AutomationEditor';
import { ObraGanttView } from '@/components/ObraGanttView';
import { ConfigPanel } from '@/components/ConfigPanel';
import { OnboardingWizard } from '@/components/OnboardingWizard';
import { LoginView } from '@/components/LoginView';
import { PeoplePanel, type ContactPayload } from '@/components/PeoplePanel';
import { CatalogPanel } from '@/components/CatalogPanel';

export type AppView = 'board' | 'people' | 'catalog' | 'onboarding' | 'editor' | 'settings';

const VIEW_TO_PATH: Record<AppView, string> = {
  board: '/',
  catalog: '/catalogo',
  people: '/equipo',
  onboarding: '/subir-excel',
  editor: '/automatizaciones',
  settings: '/configuracion',
};

function pathToView(pathname: string, fallback: AppView): AppView {
  if (pathname.startsWith('/catalogo')) return 'catalog';
  if (pathname.startsWith('/equipo')) return 'people';
  if (pathname.startsWith('/subir-excel')) return 'onboarding';
  if (pathname.startsWith('/automatizaciones')) return 'editor';
  if (pathname.startsWith('/configuracion')) return 'settings';
  if (pathname === '/' || pathname === '') return 'board';
  return fallback;
}

interface AppPayload {
  state: ProjectState;
  erp: ErpSnapshot;
  integrations: IntegrationStatus;
}

export function DextrabaApp({ initialView = 'board' }: { initialView?: AppView }) {
  const router = useRouter();
  const pathname = usePathname();
  const [data, setData] = useState<AppPayload | null>(null);
  const [projectsList, setProjectsList] = useState<
    Array<{ id: string; name: string; code: string; active: boolean }>
  >([]);
  const [authState, setAuthState] = useState<{
    checked: boolean;
    requireAuth: boolean;
    user: { id: string; email: string; name: string; role: string } | null;
  }>({ checked: false, requireAuth: false, user: null });
  const [view, setViewState] = useState<AppView>(() => pathToView(pathname || '/', initialView));

  useEffect(() => {
    setViewState(pathToView(pathname || '/', initialView));
  }, [pathname, initialView]);

  const setView = useCallback(
    (next: AppView) => {
      setViewState(next);
      const targetPath = VIEW_TO_PATH[next] || '/';
      if (pathname !== targetPath) {
        router.push(targetPath);
      }
    },
    [pathname, router],
  );
  const [settingsTab, setSettingsTab] = useState<'channels' | 'erp'>('channels');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [activeAutomationId, setActiveAutomationId] = useState<string | null>(null);
  const [monitoring, setMonitoring] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'success' | 'error' } | null>(
    null,
  );

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const fetchState = useCallback(async () => {
    const [res, projRes] = await Promise.all([
      fetch('/api/state', { cache: 'no-store' }),
      fetch('/api/projects', { cache: 'no-store' }),
    ]);
    if (res.ok) {
      const payload = (await res.json()) as AppPayload;
      setData(payload);
      setSelectedTaskId((prev) => prev || payload.state.lookahead[0]?.id || null);
    }
    if (projRes.ok) {
      const projData = (await projRes.json()) as {
        projects?: Array<{ id: string; name: string; code: string; active: boolean }>;
      };
      if (Array.isArray(projData.projects)) setProjectsList(projData.projects);
    }
  }, []);

  const runMonitor = useCallback(
    async (silent = false) => {
      setMonitoring(true);
      try {
        const res = await fetch('/api/monitor', { method: 'POST' });
        if (!res.ok) throw new Error('Error al sincronizar ERP');
        const result = (await res.json()) as {
          summary: { blockersFound: number; noSourceFound: number };
          state: ProjectState;
          erp: ErpSnapshot;
        };
        setData((prev) => (prev ? { ...prev, state: result.state, erp: result.erp } : null));
        if (!silent) {
          showToast(
            `ERP sincronizado: ${result.summary.blockersFound} restricciones, ${result.summary.noSourceFound} por confirmar.`,
            'success',
          );
        }
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Error de sincronización', 'error');
        }
      } finally {
        setMonitoring(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((res: { requireAuth?: boolean; user?: { id: string; email: string; name: string; role: string } | null }) => {
        setAuthState({
          checked: true,
          requireAuth: Boolean(res.requireAuth),
          user: res.user || null,
        });
      })
      .catch(() => setAuthState({ checked: true, requireAuth: false, user: null }));

    fetchState();
    const liveSync = setInterval(() => {
      fetchState();
    }, 4000);
    const erpMonitor = setInterval(() => {
      runMonitor(true);
      fetch('/api/autonomous/tick', { method: 'POST' }).catch(() => undefined);
    }, 30000);
    return () => {
      clearInterval(liveSync);
      clearInterval(erpMonitor);
    };
  }, [fetchState, runMonitor]);

  async function handleResetDemo() {
    setBusyAction(true);
    try {
      const res = await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset' }),
      });
      const payload = (await res.json()) as AppPayload;
      setData(payload);
      setSelectedTaskId(payload.state.lookahead[0]?.id || null);
      setActiveAutomationId(null);
      setView('board');
      showToast('Demo restaurada y lista.', 'success');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleChecklistOk(taskId: string, itemId: string, currentlyOk: boolean) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/checklist', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId,
          itemId,
          status: currentlyOk ? 'blocker' : 'ok',
          detail: currentlyOk ? 'Reabierta manualmente.' : 'Liberada manualmente en terreno.',
        }),
      });
      const result = (await res.json()) as { state: ProjectState };
      if (res.ok) setData((prev) => (prev ? { ...prev, state: result.state } : null));
    } finally {
      setBusyAction(false);
    }
  }

  async function handleAddRestriction(
    taskId: string,
    payload: { label: string; category: ChecklistCategory; learnForFuture: boolean },
  ) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/checklist/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, ...payload }),
      });
      const result = (await res.json()) as {
        learnedKeyword?: string | null;
        state: ProjectState;
      };
      if (res.ok) {
        setData((prev) => (prev ? { ...prev, state: result.state } : null));
        showToast(
          result.learnedKeyword
            ? `Restricción agregada y aprendida por la IA ("${result.learnedKeyword}").`
            : 'Restricción agregada.',
          'success',
        );
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleChangeExecutionMode(taskId: string, executionMode: ExecutionMode) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/lookahead/mode', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, executionMode }),
      });
      const result = (await res.json()) as { state: ProjectState };
      if (res.ok) setData((prev) => (prev ? { ...prev, state: result.state } : null));
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSaveAutomation(
    id: string,
    payload: { title: string; autoUpdateChecklist: boolean; steps: AutomationStep[] },
  ) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/automations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = (await res.json()) as { state: ProjectState };
      if (res.ok) {
        setData((prev) => (prev ? { ...prev, state: result.state } : null));
        showToast('Flujo guardado.', 'success');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleExecuteStep(
    id: string,
    options: { stepId?: string; dryRun?: boolean; activate?: boolean; parallel?: boolean },
  ) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/automations/${id}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      });
      const result = (await res.json()) as {
        ok: boolean;
        dispatch?: { detail: string };
        state: ProjectState;
      };
      setData((prev) => (prev ? { ...prev, state: result.state } : null));
      showToast(result.dispatch?.detail || 'Agente lanzado.', result.ok ? 'success' : 'error');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleStopAutomation(id: string) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/automations/${id}/stop`, { method: 'POST' });
      const result = (await res.json()) as { state: ProjectState };
      if (res.ok) {
        setData((prev) => (prev ? { ...prev, state: result.state } : null));
        showToast('Agente detenido. Puedes editar el flujo o relanzarlo.', 'info');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRecordReply(
    id: string,
    payload: { stepId: string; replyText: string; resolvesBlocker: boolean },
  ) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/automations/${id}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = (await res.json()) as { state: ProjectState };
      if (res.ok) {
        setData((prev) => (prev ? { ...prev, state: result.state } : null));
        showToast('Respuesta analizada por IA y tablero actualizado.', 'success');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSimulateFollowUp() {
    setBusyAction(true);
    try {
      const res = await fetch('/api/autonomous/tick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceOverdue: true }),
      });
      const result = (await res.json()) as {
        escalationsSent: number;
        escalatedDetails?: string[];
        state: ProjectState;
      };
      if (res.ok) {
        setData((prev) => (prev ? { ...prev, state: result.state } : null));
        showToast(
          result.escalationsSent > 0
            ? `Escalamiento automático enviado: ${result.escalatedDetails?.[0] || 'Jefatura notificada'}`
            : 'Sin pasos pendientes vencidos.',
          result.escalationsSent > 0 ? 'success' : 'info',
        );
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleAddContact(payload: Omit<ContactPayload, 'id'>) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = (await res.json()) as { state?: ProjectState; error?: string };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast(`Contacto ${payload.name} agregado al equipo.`, 'success');
      } else {
        showToast(result.error || 'No se pudo agregar contacto', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleUpdateContact(
    payload: Required<Pick<ContactPayload, 'id'>> & ContactPayload,
  ) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = (await res.json()) as { state?: ProjectState; error?: string };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast(`Contacto ${payload.name} actualizado.`, 'success');
      } else {
        showToast(result.error || 'No se pudo actualizar contacto', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSavePlaybook(playbook: TaskPlaybook, isNew = false) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/playbooks', {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(playbook),
      });
      const result = (await res.json()) as { state?: ProjectState; error?: string };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast(`Partida "${playbook.name}" guardada en el catálogo.`, 'success');
      } else {
        showToast(result.error || 'No se pudo guardar la partida', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeletePlaybook(id: string) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/playbooks?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const result = (await res.json()) as { state?: ProjectState; error?: string };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast('Partida eliminada del catálogo.', 'info');
      } else {
        showToast(result.error || 'No se pudo eliminar la partida', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleGeneratePlaybookWithAI(taskName: string): Promise<TaskPlaybook | null> {
    setBusyAction(true);
    try {
      const res = await fetch('/api/playbooks/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: taskName }),
      });
      const result = (await res.json()) as {
        state?: ProjectState;
        playbook?: TaskPlaybook;
        usedAi?: boolean;
        error?: string;
      };
      if (res.ok && result.state && result.playbook) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast(
          `Receta "${result.playbook.name}" creada con ${result.playbook.requirements.length} requisitos y ${result.playbook.automationSteps.length} pasos.`,
          'success',
        );
        return result.playbook;
      }
      showToast(result.error || 'No se pudo generar la receta con IA', 'error');
      return null;
    } finally {
      setBusyAction(false);
    }
  }

  async function handleSuggestAiRestrictions(taskId: string) {
    setBusyAction(true);
    try {
      const res = await fetch('/api/catalog/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, saveToCatalog: true }),
      });
      const result = (await res.json()) as {
        state?: ProjectState;
        addedCount?: number;
        usedAi?: boolean;
        error?: string;
      };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast(
          `IA sugirió +${result.addedCount || 0} restricciones con automatizaciones (y las guardó en el catálogo).`,
          'success',
        );
      } else {
        showToast(result.error || 'No se pudieron generar sugerencias IA', 'error');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteContact(id: string) {
    setBusyAction(true);
    try {
      const res = await fetch(`/api/contacts?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const result = (await res.json()) as { state?: ProjectState; error?: string };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        showToast('Contacto eliminado.', 'info');
      }
    } finally {
      setBusyAction(false);
    }
  }

  async function handleProjectAction(value: string) {
    if (value === '__new__') {
      const name = window.prompt('Nombre de la nueva obra:', 'Edificio Parque Sur');
      if (!name?.trim()) return;
      const code = window.prompt('Código / Centro ERP:', 'PSUR-01') || 'OBRA-01';
      setBusyAction(true);
      try {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'create', name: name.trim(), code: code.trim() }),
        });
        const result = (await res.json()) as {
          state?: ProjectState;
          projects?: Array<{ id: string; name: string; code: string; active: boolean }>;
        };
        if (res.ok && result.state) {
          setData((prev) => (prev ? { ...prev, state: result.state! } : null));
          if (result.projects) setProjectsList(result.projects);
          setSelectedTaskId(null);
          setView('onboarding');
          showToast(`Obra "${name.trim()}" creada. Sube tus Excel para iniciar.`, 'success');
        }
      } finally {
        setBusyAction(false);
      }
      return;
    }

    setBusyAction(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'switch', id: value }),
      });
      const result = (await res.json()) as {
        state?: ProjectState;
        projects?: Array<{ id: string; name: string; code: string; active: boolean }>;
      };
      if (res.ok && result.state) {
        setData((prev) => (prev ? { ...prev, state: result.state! } : null));
        if (result.projects) setProjectsList(result.projects);
        setSelectedTaskId(result.state.lookahead[0]?.id || null);
        setView('board');
        showToast(`Cambiado a "${result.state.project.name}".`, 'info');
      }
    } finally {
      setBusyAction(false);
    }
  }

  if (authState.checked && authState.requireAuth && !authState.user) {
    return (
      <LoginView
        onLoggedIn={(user) => {
          setAuthState({ checked: true, requireAuth: true, user });
          void fetchState();
        }}
      />
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center text-[#4B525E] text-[13.5px]">
        Iniciando Dextraba...
      </div>
    );
  }

  const totalActiveChannels = data.state.automations.reduce(
    (acc, a) =>
      acc + a.steps.filter((s) => s.status === 'waiting_reply' || s.status === 'sent').length,
    0,
  );

  return (
    <div className="min-h-screen flex flex-col">
      {/* Minimalist Top Bar */}
      <header className="h-14 bg-white border-b border-[#E2E0D8] px-5 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => {
              setView('board');
              setActiveAutomationId(null);
            }}
            className="flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <div className="w-7 h-7 rounded-[7px] bg-[#132347] text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <span className="text-[16px] font-bold text-[#132347] tracking-[-0.02em]">
              Dextraba
            </span>
          </button>
          <span className="h-4 w-px bg-[#E2E0D8] hidden sm:block" />
          <div className="relative hidden sm:inline-flex items-center">
            <select
              aria-label="Seleccionar obra"
              value={projectsList.find((p) => p.active)?.id || ''}
              onChange={(e) => handleProjectAction(e.target.value)}
              className="appearance-none h-8 max-w-[320px] pl-3 pr-8 rounded-[7px] border border-[#E2E0D8] bg-[#FAF9F6] hover:border-[#C8C5BA] text-[12.5px] font-medium text-[#17191C] whitespace-nowrap overflow-hidden text-ellipsis cursor-pointer focus:outline-none focus:border-[#1C3D8C]"
            >
              {projectsList.length === 0 && (
                <option value="">{data.state.project.name}</option>
              )}
              {projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
              <option value="__new__">+ Crear nueva obra...</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] pointer-events-none absolute right-2.5" />
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {totalActiveChannels > 0 && (
            <button
              type="button"
              onClick={() => setView('board')}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-[#132347] text-white text-[12px] font-medium cursor-pointer"
            >
              <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
              <Sparkles className="w-3.5 h-3.5" />
              Agente activo ({totalActiveChannels})
            </button>
          )}

          <button
            type="button"
            onClick={() => setView(view === 'catalog' ? 'board' : 'catalog')}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
              view === 'catalog'
                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C]'
                : 'bg-white border-[#E2E0D8] hover:border-[#132347] text-[#17191C]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Catálogo ({data.state.playbooks?.length || 0})</span>
          </button>

          <button
            type="button"
            onClick={() => setView(view === 'people' ? 'board' : 'people')}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
              view === 'people'
                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C]'
                : 'bg-white border-[#E2E0D8] hover:border-[#132347] text-[#17191C]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Equipo ({data.state.contacts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setView(view === 'onboarding' ? 'board' : 'onboarding')}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
              view === 'onboarding'
                ? 'bg-[#1C3D8C] border-[#1C3D8C] text-white'
                : 'bg-[#132347] border-[#132347] hover:bg-[#1C3263] text-white'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{view === 'onboarding' ? 'Volver al tablero' : 'Subir Excel'}</span>
          </button>

          <button
            type="button"
            title="Configuración (WhatsApp QR, ERP, Gantt)"
            onClick={() => setView(view === 'settings' ? 'board' : 'settings')}
            className={`h-8 w-8 rounded-[7px] border flex items-center justify-center cursor-pointer transition-colors ${
              view === 'settings'
                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C]'
                : 'bg-white border-[#E2E0D8] hover:border-[#132347] text-[#4B525E]'
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="Restaurar demo"
            disabled={busyAction}
            onClick={handleResetDemo}
            className="h-8 w-8 rounded-[7px] bg-white border border-[#E2E0D8] hover:border-[#132347] flex items-center justify-center text-[#6B7280] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {view === 'board' && (
          <LookaheadBoard
            tasks={data.state.lookahead}
            contacts={data.state.contacts}
            automations={data.state.automations}
            selectedTaskId={selectedTaskId}
            onSelectTask={setSelectedTaskId}
            onOpenAutomationEditor={(autoId) => {
              setActiveAutomationId(autoId);
              setView('editor');
            }}
            onActivateAutomation={async (autoId) => {
              await handleExecuteStep(autoId, { activate: true, parallel: true, dryRun: false });
            }}
            onStopAutomation={handleStopAutomation}
            onSimulateFollowUp={handleSimulateFollowUp}
            onToggleChecklistOk={handleToggleChecklistOk}
            onAddRestriction={handleAddRestriction}
            onSuggestAiRestrictions={handleSuggestAiRestrictions}
            onChangeExecutionMode={handleChangeExecutionMode}
            onRunMonitor={() => runMonitor(false)}
            monitoring={monitoring}
            busyAction={busyAction}
          />
        )}

        {view === 'people' && (
          <PeoplePanel
            contacts={data.state.contacts}
            onAddContact={handleAddContact}
            onUpdateContact={handleUpdateContact}
            onDeleteContact={handleDeleteContact}
            onBackToBoard={() => setView('board')}
            busyAction={busyAction}
          />
        )}

        {view === 'catalog' && (
          <CatalogPanel
            playbooks={data.state.playbooks || []}
            onSavePlaybook={handleSavePlaybook}
            onDeletePlaybook={handleDeletePlaybook}
            onGeneratePlaybookWithAI={handleGeneratePlaybookWithAI}
            onBackToBoard={() => setView('board')}
            busyAction={busyAction}
          />
        )}

        {view === 'onboarding' && (
          <OnboardingWizard
            state={data.state}
            erp={data.erp}
            integrations={data.integrations}
            onStateUpdated={(nextState, nextErp) => {
              setData((prev) =>
                prev ? { ...prev, state: nextState, erp: nextErp || prev.erp } : null,
              );
              if (nextState.lookahead[0]?.id) setSelectedTaskId(nextState.lookahead[0].id);
            }}
            onFinishToBoard={() => setView('board')}
            onOpenQrConfig={() => {
              setSettingsTab('channels');
              setView('settings');
            }}
          />
        )}

        {view === 'editor' && (
          <AutomationEditor
            automations={data.state.automations}
            contacts={data.state.contacts}
            activeAutomationId={activeAutomationId}
            onSelectAutomation={setActiveAutomationId}
            onBackToLookahead={() => {
              setActiveAutomationId(null);
              setView('board');
            }}
            onSaveAutomation={handleSaveAutomation}
            onExecuteStep={handleExecuteStep}
            onRecordReply={handleRecordReply}
            busyAction={busyAction}
          />
        )}

        {view === 'settings' && (
          <div>
            <div className="bg-white border-b border-[#E2E0D8] px-6 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsTab('channels')}
                  className={`h-8 px-3 rounded-[6px] text-[12.5px] font-medium cursor-pointer ${
                    settingsTab === 'channels'
                      ? 'bg-[#132347] text-white'
                      : 'text-[#4B525E] hover:bg-[#FAF9F6]'
                  }`}
                >
                  WhatsApp QR & Aprendizaje IA
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('erp')}
                  className={`h-8 px-3 rounded-[6px] text-[12.5px] font-medium cursor-pointer ${
                    settingsTab === 'erp'
                      ? 'bg-[#132347] text-white'
                      : 'text-[#4B525E] hover:bg-[#FAF9F6]'
                  }`}
                >
                  Obra, Gantt y ERP
                </button>
              </div>
              <button
                type="button"
                onClick={() => setView('board')}
                className="text-[12.5px] font-medium text-[#1C3D8C] hover:underline cursor-pointer"
              >
                ← Volver a Planificación
              </button>
            </div>

            {settingsTab === 'channels' ? (
              <ConfigPanel
                contacts={data.state.contacts}
                erp={data.erp}
                integrations={data.integrations}
                learnedTemplates={data.state.learnedTemplates || []}
                onRefreshApp={fetchState}
              />
            ) : (
              <ObraGanttView
                state={data.state}
                erp={data.erp}
                integrations={data.integrations}
              />
            )}
          </div>
        )}
      </main>

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-[9px] shadow-lg border text-[13px] font-medium ${
            toast.tone === 'success'
              ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
              : toast.tone === 'error'
                ? 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
                : 'bg-[#132347] border-[#132347] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
