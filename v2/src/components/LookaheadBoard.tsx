'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Flame,
  HelpCircle,
  MessageSquare,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AutomationFlow,
  ChecklistCategory,
  Contact,
  ExecutionMode,
  LookaheadTask,
} from '@/lib/types';
import { LiveAgentView } from './LiveAgentView';

interface LookaheadBoardProps {
  tasks: LookaheadTask[];
  contacts: Contact[];
  automations: AutomationFlow[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  onOpenAutomationEditor: (automationId: string) => void;
  onActivateAutomation: (automationId: string) => Promise<void>;
  onStopAutomation: (automationId: string) => Promise<void>;
  onSimulateFollowUp: () => Promise<void>;
  onToggleChecklistOk: (taskId: string, itemId: string, currentlyOk: boolean) => Promise<void>;
  onAddRestriction: (
    taskId: string,
    payload: { label: string; category: ChecklistCategory; learnForFuture: boolean },
  ) => Promise<void>;
  onSuggestAiRestrictions: (taskId: string) => Promise<void>;
  onChangeExecutionMode: (taskId: string, mode: ExecutionMode) => Promise<void>;
  onRunMonitor: () => Promise<void>;
  monitoring: boolean;
  busyAction: boolean;
}

const SOURCE_SHORT: Record<string, string> = {
  erp_stock: 'ERP',
  erp_oc: 'ERP OC',
  seguridad_laboral: 'Prevención',
  sin_fuente: 'Sin fuente',
  confirmacion_humana: 'Confirmada',
  aprendizaje_ia: 'IA',
};

export function LookaheadBoard({
  tasks,
  automations,
  selectedTaskId,
  onSelectTask,
  onOpenAutomationEditor,
  onActivateAutomation,
  onStopAutomation,
  onSimulateFollowUp,
  onToggleChecklistOk,
  onAddRestriction,
  onSuggestAiRestrictions,
  onChangeExecutionMode,
  onRunMonitor,
  monitoring,
  busyAction,
}: LookaheadBoardProps) {
  const [drawerTab, setDrawerTab] = useState<'restrictions' | 'agent'>('restrictions');
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [addingRestriction, setAddingRestriction] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<ChecklistCategory>('arquitectura');
  const [learnForFuture, setLearnForFuture] = useState(true);

  const selectedTask = tasks.find((t) => t.id === selectedTaskId) || tasks[0] || null;
  const selectedAutomation = selectedTask
    ? automations.find((a) => a.taskId === selectedTask.id)
    : undefined;

  const isSelectedAgentWorking = Boolean(
    selectedAutomation &&
      (selectedAutomation.status === 'active' ||
        selectedAutomation.status === 'waiting_reply' ||
        selectedAutomation.steps.some(
          (s) => s.status === 'waiting_reply' || s.status === 'sent',
        )),
  );

  // Automatically switch to live agent view when selecting a task with an active agent
  useEffect(() => {
    if (isSelectedAgentWorking) {
      setDrawerTab('agent');
    } else {
      setDrawerTab('restrictions');
    }
    setExpandedItemId(null);
    setAddingRestriction(false);
  }, [selectedTask?.id, isSelectedAgentWorking]);

  async function handleSubmitRestriction() {
    if (!selectedTask || !newLabel.trim()) return;
    await onAddRestriction(selectedTask.id, {
      label: newLabel.trim(),
      category: newCategory,
      learnForFuture,
    });
    setNewLabel('');
    setAddingRestriction(false);
  }

  async function handleLaunchAndWatch(autoId: string) {
    setDrawerTab('agent');
    await onActivateAutomation(autoId);
  }

  // Dynamic N weeks computed directly from uploaded tasks (minimum 1 week)
  const weekNumbers = (() => {
    const nums = Array.from(new Set(tasks.map((t) => Math.max(1, Math.round(t.week || 1))))).sort(
      (a, b) => a - b,
    );
    if (nums.length === 0) return [1, 2, 3];
    const maxWeek = nums[nums.length - 1];
    return Array.from({ length: maxWeek }, (_, i) => i + 1);
  })();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100vh-56px)] lg:overflow-hidden">
      {/* Left: Dynamic N-Week Planning Board (independently scrollable) */}
      <div className="lg:col-span-7 p-6 border-r border-[#E2E0D8] flex flex-col min-h-0 lg:overflow-hidden">
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div>
            <h1 className="text-[19px] font-semibold text-[#17191C] tracking-[-0.01em]">
              Planificación a {weekNumbers.length}{' '}
              {weekNumbers.length === 1 ? 'Semana' : 'Semanas'}
            </h1>
            <p className="text-[12.5px] text-[#6B7280] mt-0.5">
              Aprueba las automatizaciones del agente para liberar restricciones antes del lunes.
            </p>
          </div>
          <button
            type="button"
            onClick={onRunMonitor}
            disabled={monitoring}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] bg-white border border-[#E2E0D8] hover:border-[#1C3D8C] text-[12.5px] font-medium text-[#17191C] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#1C3D8C] ${monitoring ? 'animate-spin' : ''}`} />
            {monitoring ? 'Revisando...' : 'Sincronizar ERP'}
          </button>
        </div>

        <div
          className={
            weekNumbers.length <= 3
              ? `flex-1 min-h-0 overflow-y-auto pr-1 grid gap-4 items-start ${
                  weekNumbers.length <= 2
                    ? 'grid-cols-1 md:grid-cols-2'
                    : 'grid-cols-1 md:grid-cols-3'
                }`
              : 'flex-1 min-h-0 flex gap-4 overflow-x-auto overflow-y-auto pb-3 pr-1 snap-x items-start'
          }
        >
          {weekNumbers.map((week) => {
            const weekTasks = tasks.filter((t) => t.week === week);
            return (
              <div
                key={week}
                className={`space-y-3 ${
                  weekNumbers.length > 3 ? 'min-w-[240px] w-[240px] shrink-0 snap-start' : ''
                }`}
              >
                <div className="flex items-center justify-between pb-1.5 border-b border-[#E2E0D8] sticky top-0 bg-[#F6F5F1] z-10">
                  <span className="text-[13px] font-semibold text-[#17191C]">Semana {week}</span>
                  <span className="text-[11.5px] text-[#6B7280]">{weekTasks.length}</span>
                </div>

                {weekTasks.length === 0 ? (
                  <div className="p-4 rounded-[10px] border border-dashed border-[#C8C5BA] text-[12px] text-[#6B7280] text-center">
                    Sin partidas
                  </div>
                ) : (
                  weekTasks.map((task) => {
                    const isSelected = selectedTask?.id === task.id;
                    const okCount = task.checklist.filter((c) => c.status === 'ok').length;
                    const total = task.checklist.length || 1;
                    const pct = Math.round((okCount / total) * 100);
                    const isReady = okCount === task.checklist.length;
                    const auto = automations.find((a) => a.taskId === task.id);
                    const activeChannels =
                      auto?.steps.filter(
                        (s) => s.status === 'waiting_reply' || s.status === 'sent',
                      ).length || 0;
                    const isAgentActive = activeChannels > 0;

                    return (
                      <div
                        key={task.id}
                        onClick={() => onSelectTask(task.id)}
                        className={`p-3.5 rounded-[11px] bg-white border transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#1C3D8C] ring-2 ring-[#1C3D8C]/12 shadow-xs'
                            : 'border-[#E2E0D8] hover:border-[#C8C5BA]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 min-h-[38px]">
                          <div className="font-semibold text-[13.5px] text-[#17191C] leading-snug line-clamp-2">
                            {task.title}
                          </div>
                          {task.isCriticalPath && (
                            <span
                              title="Ruta Crítica"
                              className="w-5 h-5 rounded-full bg-[#FEF3F2] text-[#B42318] flex items-center justify-center shrink-0"
                            >
                              <Flame className="w-3 h-3" />
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-[11.5px] text-[#6B7280] mt-2">
                          <span>{task.ganttCode ? `Gantt ${task.ganttCode}` : task.plannedDate}</span>
                          <span>
                            {okCount}/{task.checklist.length} liberadas
                          </span>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-[#EFEDE7] overflow-hidden mt-1.5">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isReady ? 'bg-[#157347]' : 'bg-[#1C3D8C]'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        {/* Single Clickable Agent Status Pill */}
                        <div className="mt-3 pt-2.5 border-t border-[#F3F2EC]">
                          {isAgentActive ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectTask(task.id);
                                setDrawerTab('agent');
                              }}
                              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-[7px] bg-[#132347] text-white text-[11.5px] font-medium cursor-pointer"
                            >
                              <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
                              Agente trabajando · {activeChannels} en vivo
                            </button>
                          ) : isReady ? (
                            <div className="text-[11.5px] font-medium text-[#157347] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Lista para partir el lunes
                            </div>
                          ) : auto ? (
                            <div className="flex items-center justify-between text-[11.5px]">
                              <span className="text-[#B84A0E] font-medium">
                                Borrador listo ({auto.steps.length} canales)
                              </span>
                              <span className="text-[#1C3D8C] font-medium">Ver →</span>
                            </div>
                          ) : (
                            <span className="text-[11.5px] text-[#6B7280]">Sin pendientes</span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Compact Agentic Drawer (independently scrollable, sticky bottom CTA) */}
      <div className="lg:col-span-5 bg-white p-6 flex flex-col min-h-0 lg:overflow-hidden">
        {!selectedTask ? (
          <div className="text-center text-[#6B7280] my-auto text-[13.5px]">
            Selecciona una partida para ver sus restricciones o seguir al agente en vivo.
          </div>
        ) : (
          <div className="space-y-4 flex-1 min-h-0 flex flex-col">
            {/* Compact Header */}
            <div className="space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[#6B7280]">
                  Semana {selectedTask.week} · {selectedTask.ganttCode || 'Lookahead'} ·{' '}
                  {selectedTask.plannedDate}
                </span>
                <div className="inline-flex rounded-[6px] bg-[#EFEDE7] p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => onChangeExecutionMode(selectedTask.id, 'casa')}
                    className={`px-2 py-0.5 rounded-[4px] cursor-pointer ${
                      selectedTask.executionMode === 'casa'
                        ? 'bg-white text-[#132347] shadow-xs'
                        : 'text-[#6B7280]'
                    }`}
                  >
                    Por la casa
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => onChangeExecutionMode(selectedTask.id, 'subcontrato')}
                    className={`px-2 py-0.5 rounded-[4px] cursor-pointer ${
                      selectedTask.executionMode === 'subcontrato'
                        ? 'bg-white text-[#1C3D8C] shadow-xs'
                        : 'text-[#6B7280]'
                    }`}
                  >
                    Subcontrato
                  </button>
                </div>
              </div>

              <h2 className="text-[18px] font-semibold text-[#17191C] leading-snug">
                {selectedTask.title}
              </h2>

              {/* Clean 2-Mode Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-[8px] bg-[#F6F5F1] border border-[#E2E0D8]">
                <button
                  type="button"
                  onClick={() => setDrawerTab('restrictions')}
                  className={`h-8 rounded-[6px] text-[12.5px] font-medium transition-colors cursor-pointer ${
                    drawerTab === 'restrictions'
                      ? 'bg-white text-[#17191C] shadow-xs'
                      : 'text-[#4B525E] hover:text-[#17191C]'
                  }`}
                >
                  Restricciones ({selectedTask.checklist.filter((c) => c.status === 'ok').length}/
                  {selectedTask.checklist.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('agent')}
                  className={`h-8 rounded-[6px] text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    drawerTab === 'agent'
                      ? 'bg-[#132347] text-white shadow-xs'
                      : 'text-[#4B525E] hover:text-[#17191C]'
                  }`}
                >
                  {isSelectedAgentWorking && (
                    <span className="w-2 h-2 rounded-full bg-[#34D399] animate-pulse" />
                  )}
                  Agente en vivo
                </button>
              </div>
            </div>

            {/* MODE 1: Compact Restrictions + Sticky Launch Bar */}
            {drawerTab === 'restrictions' && (
              <div className="flex-1 min-h-0 flex flex-col justify-between gap-4">
                <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-1">
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <span className="text-[12px] font-semibold text-[#4B525E]">
                      Chequeo previo al lunes
                    </span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => onSuggestAiRestrictions(selectedTask.id)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5B21B6] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Sugerir IA
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingRestriction((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#1C3D8C] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Agregar
                      </button>
                    </div>
                  </div>

                  {addingRestriction && (
                    <div className="mb-2 p-3 rounded-[9px] bg-[#FAF9F6] border border-[#C5D4F2] space-y-2">
                      <input
                        type="text"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        placeholder="Ej: Color de fragüe aprobado por arquitectura"
                        className="w-full h-8 px-2.5 rounded-[6px] border border-[#E2E0D8] bg-white text-[12.5px]"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <select
                          value={newCategory}
                          onChange={(e) => setNewCategory(e.target.value as ChecklistCategory)}
                          className="h-7 px-2 rounded-[5px] border border-[#E2E0D8] bg-white text-[11.5px]"
                        >
                          <option value="arquitectura">Arquitectura</option>
                          <option value="material">Material</option>
                          <option value="prevencion">Prevención</option>
                          <option value="condicion">Condición</option>
                        </select>
                        <label className="inline-flex items-center gap-1 text-[11.5px] text-[#4B525E] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={learnForFuture}
                            onChange={(e) => setLearnForFuture(e.target.checked)}
                            className="accent-[#1C3D8C]"
                          />
                          Aprender IA
                        </label>
                        <button
                          type="button"
                          disabled={busyAction || !newLabel.trim()}
                          onClick={handleSubmitRestriction}
                          className="h-7 px-3 rounded-[5px] bg-[#132347] text-white text-[11.5px] font-medium cursor-pointer"
                        >
                          Guardar
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedTask.checklist.map((item) => {
                    const isOk = item.status === 'ok';
                    const isBlocker = item.status === 'blocker';
                    const expanded = expandedItemId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`px-3 py-2 rounded-[8px] border transition-colors ${
                          isBlocker
                            ? 'bg-[#FEF3F2]/40 border-[#FECDCA]'
                            : item.status === 'no_source'
                              ? 'bg-[#FDF3EC]/40 border-[#F5CBB0]'
                              : 'bg-white border-[#E2E0D8]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => onToggleChecklistOk(selectedTask.id, item.id, isOk)}
                            className="shrink-0 cursor-pointer"
                            title={isOk ? 'Reabrir' : 'Marcar liberada'}
                          >
                            {isOk ? (
                              <CheckCircle2 className="w-4 h-4 text-[#157347]" />
                            ) : isBlocker ? (
                              <AlertCircle className="w-4 h-4 text-[#B42318]" />
                            ) : (
                              <HelpCircle className="w-4 h-4 text-[#B84A0E]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedItemId(expanded ? null : item.id)}
                            className="flex-1 text-left text-[12.5px] font-medium text-[#17191C] truncate cursor-pointer"
                          >
                            {item.label}
                          </button>
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-white/90 border border-[#E2E0D8] text-[#6B7280] shrink-0">
                            {SOURCE_SHORT[item.source] || item.source}
                          </span>
                        </div>
                        {expanded && (
                          <p className="text-[11.5px] text-[#4B525E] mt-1.5 pl-6 leading-snug">
                            {item.detail}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Compact Agent Plan & Launch Bar */}
                {selectedAutomation && (
                  <div className="pt-4 border-t border-[#E2E0D8] space-y-3 shrink-0 bg-white">
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold text-[#17191C] inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#1C3D8C]" />
                        Plan del agente ({selectedAutomation.steps.length} gestiones)
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedAutomation.steps.map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] bg-[#FAF9F6] border border-[#E2E0D8] text-[11.5px] font-medium text-[#17191C]"
                        >
                          {s.channel === 'WHATSAPP' && (
                            <MessageSquare className="w-3 h-3 text-[#157347]" />
                          )}
                          {s.channel === 'CALL' && <PhoneCall className="w-3 h-3 text-[#1C3D8C]" />}
                          {s.channel === 'ESCALATE' && (
                            <ShieldAlert className="w-3 h-3 text-[#B42318]" />
                          )}
                          {s.contactName}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenAutomationEditor(selectedAutomation.id)}
                        className="h-9 px-3.5 rounded-[7px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[12.5px] font-medium text-[#17191C] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Editar flujo
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || selectedAutomation.status === 'resolved'}
                        onClick={() => handleLaunchAndWatch(selectedAutomation.id)}
                        className="flex-1 h-9 px-4 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        {isSelectedAgentWorking
                          ? 'Ver agente trabajando'
                          : 'Aprobar y lanzar agente'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* MODE 2: Live Animated Agent View */}
            {drawerTab === 'agent' && selectedAutomation && (
              <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                <LiveAgentView
                  flow={selectedAutomation}
                  onStopAgent={onStopAutomation}
                  onLaunchAgent={onActivateAutomation}
                  onEditFlow={onOpenAutomationEditor}
                  onSimulateFollowUp={onSimulateFollowUp}
                  busyAction={busyAction}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
