'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  Database,
  GitBranch,
  Layers,
  MessageSquare,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ChecklistCategory,
  ContactRoleCategory,
  PlaybookAutomationStep,
  PlaybookBranchOutcome,
  PlaybookRequirement,
  PlaybookStepType,
  PlaybookTriggerCondition,
  TaskPlaybook,
} from '@/lib/types';

interface CatalogPanelProps {
  playbooks: TaskPlaybook[];
  onSavePlaybook: (playbook: TaskPlaybook, isNew?: boolean) => Promise<void>;
  onDeletePlaybook: (id: string) => Promise<void>;
  onGeneratePlaybookWithAI: (taskName: string) => Promise<TaskPlaybook | null>;
  onBackToBoard: () => void;
  busyAction: boolean;
}

const CATEGORY_META: Record<ChecklistCategory, { label: string; cls: string }> = {
  material: { label: 'Material', cls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]' },
  herramienta: { label: 'Herramienta', cls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]' },
  mano_obra: { label: 'Mano de obra', cls: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]' },
  condicion: { label: 'Terreno', cls: 'bg-[#F4F3EE] text-[#4B525E] border-[#E2E0D8]' },
  arquitectura: { label: 'Planos / Arq.', cls: 'bg-[#F3EDFA] text-[#5B21B6] border-[#DDD6FE]' },
  prevencion: { label: 'Seguridad', cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]' },
};

const STEP_TYPE_META: Record<
  PlaybookStepType,
  {
    label: string;
    badgeCls: string;
    borderCls: string;
    icon: typeof Database;
  }
> = {
  ERP_CHECK: {
    label: 'Consulta ERP / Bodega',
    badgeCls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]',
    borderCls: 'border-l-[#1C3D8C]',
    icon: Database,
  },
  WHATSAPP: {
    label: 'WhatsApp',
    badgeCls: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]',
    borderCls: 'border-l-[#157347]',
    icon: MessageSquare,
  },
  CALL: {
    label: 'Llamada Twilio',
    badgeCls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
    borderCls: 'border-l-[#B84A0E]',
    icon: Phone,
  },
  ESCALATE: {
    label: 'Escalar a Jefatura',
    badgeCls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
    borderCls: 'border-l-[#C4342D]',
    icon: AlertTriangle,
  },
};

const TRIGGER_META: Record<
  PlaybookTriggerCondition,
  { label: string; badgeCls: string }
> = {
  always: {
    label: 'SIEMPRE al iniciar / monitorear',
    badgeCls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]',
  },
  if_erp_missing: {
    label: 'SI en ERP falta stock o reserva',
    badgeCls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  if_erp_no_source: {
    label: 'SI no existe fuente en ERP',
    badgeCls: 'bg-[#FAF3E8] text-[#9A5B00] border-[#EED7B2]',
  },
  if_prev_rejected: {
    label: 'SI el paso anterior dice NO / sin stock',
    badgeCls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
  if_no_reply: {
    label: 'SI el paso anterior no responde en plazo',
    badgeCls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
  if_still_blocked: {
    label: 'SI quedan restricciones abiertas',
    badgeCls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
};

export function CatalogPanel({
  playbooks,
  onSavePlaybook,
  onDeletePlaybook,
  onGeneratePlaybookWithAI,
  onBackToBoard,
  busyAction,
}: CatalogPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(playbooks[0]?.id || null);
  const [draft, setDraft] = useState<TaskPlaybook | null>(playbooks[0] || null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [dirty, setDirty] = useState(false);

  // AI Quick Generate bar
  const [aiTaskName, setAiTaskName] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);

  // Add requirement inline form
  const [newReqLabel, setNewReqLabel] = useState('');
  const [newReqCat, setNewReqCat] = useState<ChecklistCategory>('material');
  const editorScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isNewDraft) return;
    const found = playbooks.find((p) => p.id === selectedId) || playbooks[0] || null;
    if (found && !dirty) {
      setSelectedId(found.id);
      setDraft(structuredClone(found));
    }
  }, [playbooks, selectedId, dirty, isNewDraft]);

  function selectPlaybook(pb: TaskPlaybook) {
    setIsNewDraft(false);
    setDirty(false);
    setSelectedId(pb.id);
    setDraft(structuredClone(pb));
    if (editorScrollRef.current) {
      editorScrollRef.current.scrollTop = 0;
    }
  }

  function handleCreateBlank() {
    const now = new Date().toISOString();
    const fresh: TaskPlaybook = {
      id: `pb-user-${Date.now()}`,
      name: 'Nueva Partida de Obra',
      description: 'Define los requisitos y el flujo de automatización para esta partida.',
      keywords: [],
      source: 'user',
      active: true,
      updatedAt: now,
      requirements: [
        {
          id: `req-${Date.now()}-1`,
          label: 'Materiales principales reservados en ERP / bodega',
          category: 'material',
        },
        {
          id: `req-${Date.now()}-2`,
          label: 'Personal / cuadrilla disponible el día planificado',
          category: 'mano_obra',
        },
      ],
      automationSteps: [
        {
          id: `pbst-${Date.now()}-1`,
          order: 1,
          type: 'ERP_CHECK',
          title: 'Consultar en ERP / bodega si el insumo está reservado para la fecha',
          condition: 'Automático al cargar planificación',
          instruction:
            'Verificar stock y reserva de insumos en ERP / sistema de bodega para {{fecha}}.',
          waitHours: 0,
        },
        {
          id: `pbst-${Date.now()}-2`,
          order: 2,
          type: 'WHATSAPP',
          title: 'Confirmar disponibilidad del personal para el día planificado',
          condition: 'Siempre 48h antes del inicio',
          targetCategory: 'obrero',
          targetTeam: 'Cuadrilla Terreno',
          instruction:
            'Hola {{contacto}}, para "{{tarea}}" en {{zona}} ({{fecha}}), ¿confirmas que el equipo está disponible?',
          waitHours: 2,
        },
      ],
    };
    setIsNewDraft(true);
    setDirty(true);
    setSelectedId(fresh.id);
    setDraft(fresh);
  }

  async function handleGenerateAI(e: React.FormEvent) {
    e.preventDefault();
    if (!aiTaskName.trim()) return;
    setGeneratingAi(true);
    try {
      const created = await onGeneratePlaybookWithAI(aiTaskName.trim());
      if (created) {
        setAiTaskName('');
        setIsNewDraft(false);
        setDirty(false);
        setSelectedId(created.id);
        setDraft(structuredClone(created));
      }
    } finally {
      setGeneratingAi(false);
    }
  }

  function updateDraft(updater: (prev: TaskPlaybook) => TaskPlaybook) {
    setDraft((prev) => {
      if (!prev) return prev;
      setDirty(true);
      return updater(prev);
    });
  }

  function handleAddRequirement(e: React.FormEvent) {
    e.preventDefault();
    if (!newReqLabel.trim() || !draft) return;
    const req: PlaybookRequirement = {
      id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label: newReqLabel.trim(),
      category: newReqCat,
    };
    updateDraft((prev) => ({
      ...prev,
      requirements: [...prev.requirements, req],
    }));
    setNewReqLabel('');
  }

  function handleRemoveRequirement(reqId: string) {
    updateDraft((prev) => ({
      ...prev,
      requirements: prev.requirements.filter((r) => r.id !== reqId),
    }));
  }

  function handleAddStep() {
    if (!draft) return;
    const nextOrder = draft.automationSteps.length + 1;
    const step: PlaybookAutomationStep = {
      id: `pbst-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      order: nextOrder,
      type: 'WHATSAPP',
      title: 'Nuevo paso condicional',
      condition: 'Si el paso anterior falla o no responde',
      triggerCondition: 'if_prev_rejected',
      onSuccessAction: 'resolve_item',
      onFailureAction: 'escalate',
      targetCategory: 'bodeguero',
      targetTeam: 'Bodega',
      instruction:
        'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas disponibilidad de {{insumos}}?',
      waitHours: 2,
    };
    updateDraft((prev) => ({
      ...prev,
      automationSteps: [...prev.automationSteps, step],
    }));
  }

  function handleUpdateStep(stepId: string, patch: Partial<PlaybookAutomationStep>) {
    updateDraft((prev) => ({
      ...prev,
      automationSteps: prev.automationSteps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
    }));
  }

  function handleMoveStep(idx: number, dir: -1 | 1) {
    updateDraft((prev) => {
      const next = [...prev.automationSteps];
      const targetIdx = idx + dir;
      if (targetIdx < 0 || targetIdx >= next.length) return prev;
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      return {
        ...prev,
        automationSteps: next.map((s, i) => ({ ...s, order: i + 1 })),
      };
    });
  }

  function handleRemoveStep(stepId: string) {
    updateDraft((prev) => ({
      ...prev,
      automationSteps: prev.automationSteps
        .filter((s) => s.id !== stepId)
        .map((s, i) => ({ ...s, order: i + 1 })),
    }));
  }

  async function handleSave() {
    if (!draft || !draft.name.trim()) return;
    await onSavePlaybook(draft, isNewDraft);
    setIsNewDraft(false);
    setDirty(false);
  }

  async function handleDelete() {
    if (!draft || draft.isUniversalBase) return;
    await onDeletePlaybook(draft.id);
    setIsNewDraft(false);
    setDirty(false);
    setSelectedId(null);
  }

  return (
    <div className="h-[calc(100vh-56px)] flex bg-[#FAF9F6] overflow-hidden">
      {/* Left Sidebar — Playbooks List + AI Generator */}
      <aside className="w-[310px] shrink-0 border-r border-[#E2E0D8] bg-white flex flex-col overflow-hidden">
        <div className="p-4 border-b border-[#ECEAE3] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold text-[#17191C] flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#132347]" />
              Catálogo de Partidas
            </h1>
            <button
              type="button"
              onClick={handleCreateBlank}
              className="h-7 px-2.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Nueva
            </button>
          </div>

          {/* AI Playbook Generator */}
          <form onSubmit={handleGenerateAI} className="space-y-1.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B21B6]">
              Generar partida con IA
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={aiTaskName}
                onChange={(e) => setAiTaskName(e.target.value)}
                placeholder="Ej: Pintura interior, Cielo falso..."
                className="flex-1 min-w-0 h-8 px-2.5 rounded-[7px] border border-[#DDD6FE] bg-[#FAF8FF] focus:bg-white focus:border-[#5B21B6] text-[12.5px] outline-none"
              />
              <button
                type="submit"
                disabled={generatingAi || busyAction || !aiTaskName.trim()}
                className="h-8 px-2.5 rounded-[7px] bg-[#5B21B6] hover:bg-[#4C1D95] text-white text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generatingAi ? '...' : 'IA'}
              </button>
            </div>
          </form>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {playbooks.map((pb) => {
            const active = selectedId === pb.id && !isNewDraft;
            return (
              <button
                key={pb.id}
                type="button"
                onClick={() => selectPlaybook(pb)}
                className={`w-full text-left p-3 rounded-[10px] border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#EBF0FA]/70 border-[#1C3D8C] shadow-xs'
                    : 'bg-white border-[#ECEAE3] hover:border-[#C8C5BA]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13.5px] font-semibold text-[#17191C] leading-snug">
                    {pb.name}
                  </span>
                  {pb.isUniversalBase ? (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EBF0FA] text-[#1C3D8C] shrink-0">
                      Base
                    </span>
                  ) : pb.source === 'ai' ? (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#F3EDFA] text-[#5B21B6] shrink-0">
                      IA
                    </span>
                  ) : null}
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-[#7A818E]">
                  <span>{pb.requirements.length} requisitos</span>
                  <span>·</span>
                  <span>{pb.automationSteps.length} pasos flujo</span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Main Area — Visual Playbook Editor (Requirements + Automation Flow) */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {!draft ? (
          <div className="flex-1 flex items-center justify-center text-[13.5px] text-[#7A818E]">
            Selecciona una partida del catálogo o crea una nueva con IA.
          </div>
        ) : (
          <>
            {/* Top Editor Bar */}
            <div className="px-6 py-3.5 bg-white border-b border-[#E2E0D8] flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[240px]">
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => updateDraft((p) => ({ ...p, name: e.target.value }))}
                  className="w-full text-[18px] font-semibold text-[#17191C] bg-transparent border-b border-transparent hover:border-[#D8D5CC] focus:border-[#132347] outline-none pb-0.5"
                />
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-[#7A818E]">
                  <span>Palabras clave Excel:</span>
                  <input
                    type="text"
                    value={draft.keywords.join(', ')}
                    disabled={draft.isUniversalBase}
                    placeholder={
                      draft.isUniversalBase
                        ? 'Aplica automáticamente a cualquier partida sin receta específica'
                        : 'ceramica, porcelanato, baldosa...'
                    }
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        keywords: e.target.value
                          .split(',')
                          .map((k) => k.trim())
                          .filter(Boolean),
                      }))
                    }
                    className="flex-1 min-w-[200px] h-6 px-2 rounded border border-[#E2E0D8] bg-[#FAF9F6] text-[12px] text-[#4B525E] font-mono outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onBackToBoard}
                  className="h-9 px-3 rounded-[8px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[12.5px] font-medium text-[#17191C] cursor-pointer"
                >
                  ← Planificación
                </button>
                {!draft.isUniversalBase && !isNewDraft && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleDelete}
                    title="Eliminar partida"
                    className="h-9 w-9 rounded-[8px] bg-white border border-[#E2E0D8] hover:border-[#C4342D] hover:text-[#C4342D] text-[#6B7280] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyAction || (!dirty && !isNewDraft)}
                  onClick={handleSave}
                  className="h-9 px-4 rounded-[8px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Check className="w-4 h-4" />
                  Guardar cambios
                </button>
              </div>
            </div>

            {/* Scrollable Body: Section 1 (Requirements) + Section 2 (Visual Automation Flow) */}
            <div ref={editorScrollRef} className="flex-1 overflow-y-auto p-6 space-y-6 max-w-4xl">
              {/* SECTION 1: Requirements / Checklist for this Task */}
              <section className="p-5 rounded-[12px] bg-white border border-[#E2E0D8] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold text-[#17191C] flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#132347]" />
                      1. Qué se necesita para ejecutar esta partida ({draft.requirements.length})
                    </h2>
                    <p className="text-[12.5px] text-[#7A818E] mt-0.5">
                      Insumos, herramientas, cuadrilla y condiciones que Dextraba revisará antes del
                      inicio.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {draft.requirements.map((req) => {
                    const cat = CATEGORY_META[req.category] || CATEGORY_META.condicion;
                    return (
                      <div
                        key={req.id}
                        className="px-3 py-2 rounded-[8px] bg-[#FAF9F6] border border-[#ECEAE3] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span
                            className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${cat.cls}`}
                          >
                            {cat.label}
                          </span>
                          <span className="text-[13px] text-[#17191C] leading-snug">{req.label}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveRequirement(req.id)}
                          title="Quitar requisito"
                          className="w-6 h-6 rounded hover:bg-[#FDF0EF] text-[#7A818E] hover:text-[#C4342D] inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Inline Add Requirement */}
                <form
                  onSubmit={handleAddRequirement}
                  className="pt-2 border-t border-[#F0EFEA] flex flex-wrap items-center gap-2"
                >
                  <select
                    value={newReqCat}
                    onChange={(e) => setNewReqCat(e.target.value as ChecklistCategory)}
                    className="h-9 px-2.5 rounded-[7px] border border-[#D8D5CC] bg-white text-[12.5px]"
                  >
                    <option value="material">Material</option>
                    <option value="herramienta">Herramienta</option>
                    <option value="mano_obra">Mano de obra</option>
                    <option value="condicion">Terreno</option>
                    <option value="arquitectura">Planos / Arq.</option>
                    <option value="prevencion">Seguridad</option>
                  </select>
                  <input
                    type="text"
                    value={newReqLabel}
                    onChange={(e) => setNewReqLabel(e.target.value)}
                    placeholder="Agregar insumo, herramienta o requisito (ej: Fragüe, Niveladores, Esmeril...)"
                    className="flex-1 min-w-[220px] h-9 px-3 rounded-[7px] border border-[#D8D5CC] focus:border-[#132347] text-[13px] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!newReqLabel.trim()}
                    className="h-9 px-3.5 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar
                  </button>
                </form>
              </section>

              {/* SECTION 2: Visual Step-by-Step Automation Flow */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold text-[#17191C] flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[#132347]" />
                      2. Flujo de Automatización ({draft.automationSteps.length} pasos)
                    </h2>
                    <p className="text-[12.5px] text-[#7A818E] mt-0.5">
                      Secuencia que ejecutará el agente automáticamente cuando esta partida aparezca
                      en la planificación.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddStep}
                    className="h-8 px-3 rounded-[7px] bg-white border border-[#132347] text-[#132347] hover:bg-[#EBF0FA] text-[12.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar paso
                  </button>
                </div>

                <div className="space-y-0">
                  {draft.automationSteps.map((step, idx) => {
                    const meta = STEP_TYPE_META[step.type] || STEP_TYPE_META.WHATSAPP;
                    const Icon = meta.icon;
                    const trigKey: PlaybookTriggerCondition = step.triggerCondition || 'always';
                    const trigMeta = TRIGGER_META[trigKey] || TRIGGER_META.always;
                    const onOk: PlaybookBranchOutcome = step.onSuccessAction || 'resolve_item';
                    const onFail: PlaybookBranchOutcome = step.onFailureAction || 'next_step';

                    return (
                      <div key={step.id}>
                        <div
                          className={`p-4 rounded-[12px] bg-white border border-[#E2E0D8] border-l-4 ${meta.borderCls} space-y-3`}
                        >
                          {/* Step Header: Order + IF Trigger Condition + Action Type */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11.5px] font-bold px-2 py-0.5 rounded bg-[#132347] text-white">
                                Paso {idx + 1}
                              </span>

                              {/* Structured IF / Trigger Condition Pill */}
                              <div
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-semibold ${trigMeta.badgeCls}`}
                              >
                                <GitBranch className="w-3 h-3 shrink-0" />
                                <select
                                  aria-label={`Condición paso ${idx + 1}`}
                                  value={trigKey}
                                  onChange={(e) => {
                                    const nextTrig = e.target.value as PlaybookTriggerCondition;
                                    handleUpdateStep(step.id, {
                                      triggerCondition: nextTrig,
                                      condition: TRIGGER_META[nextTrig].label,
                                    });
                                  }}
                                  className="bg-transparent font-semibold outline-none cursor-pointer"
                                >
                                  <option value="always">SIEMPRE al iniciar / monitorear</option>
                                  <option value="if_erp_missing">SI en ERP falta stock o reserva</option>
                                  <option value="if_erp_no_source">SI no existe fuente en ERP</option>
                                  <option value="if_prev_rejected">SI paso anterior dice NO / sin stock</option>
                                  <option value="if_no_reply">SI paso anterior no responde en plazo</option>
                                  <option value="if_still_blocked">SI quedan restricciones abiertas</option>
                                </select>
                              </div>

                              <span className="text-[11.5px] font-semibold text-[#7A818E]">→</span>

                              {/* THEN Action Type Pill */}
                              <div
                                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11.5px] font-semibold ${meta.badgeCls}`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                                <select
                                  aria-label={`Acción paso ${idx + 1}`}
                                  value={step.type}
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, {
                                      type: e.target.value as PlaybookStepType,
                                    })
                                  }
                                  className="bg-transparent font-semibold outline-none cursor-pointer"
                                >
                                  <option value="ERP_CHECK">Consulta ERP / Bodega</option>
                                  <option value="WHATSAPP">WhatsApp</option>
                                  <option value="CALL">Llamada Twilio</option>
                                  <option value="ESCALATE">Escalar a Jefatura</option>
                                </select>
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveStep(idx, -1)}
                                title="Subir paso"
                                className="w-7 h-7 rounded hover:bg-[#F4F3EE] text-[#4B525E] inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === draft.automationSteps.length - 1}
                                onClick={() => handleMoveStep(idx, 1)}
                                title="Bajar paso"
                                className="w-7 h-7 rounded hover:bg-[#F4F3EE] text-[#4B525E] inline-flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveStep(step.id)}
                                title="Eliminar paso"
                                className="w-7 h-7 rounded hover:bg-[#FDF0EF] text-[#7A818E] hover:text-[#C4342D] inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Title + Wait Hours */}
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            <div className={step.type === 'ERP_CHECK' ? 'sm:col-span-12' : 'sm:col-span-9'}>
                              <label className="block text-[11px] font-medium text-[#7A818E] mb-1">
                                ENTONCES ejecutar
                              </label>
                              <input
                                type="text"
                                value={step.title}
                                onChange={(e) =>
                                  handleUpdateStep(step.id, { title: e.target.value })
                                }
                                className="w-full h-8 px-2.5 rounded-[7px] border border-[#E2E0D8] text-[13px] font-medium text-[#17191C]"
                              />
                            </div>
                            {step.type !== 'ERP_CHECK' && (
                              <div className="sm:col-span-3">
                                <label className="block text-[11px] font-medium text-[#7A818E] mb-1">
                                  Espera máx. (horas)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={72}
                                  value={step.waitHours}
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, {
                                      waitHours: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-full h-8 px-2.5 rounded-[7px] border border-[#E2E0D8] text-[12.5px] font-mono text-[#17191C]"
                                />
                              </div>
                            )}
                          </div>

                          {/* Target Team / Role (only for Comms steps) */}
                          {step.type !== 'ERP_CHECK' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-medium text-[#7A818E] mb-1">
                                  Rol destino (Directorio)
                                </label>
                                <select
                                  value={step.targetCategory || 'bodeguero'}
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, {
                                      targetCategory: e.target.value as ContactRoleCategory,
                                    })
                                  }
                                  className="w-full h-8 px-2.5 rounded-[7px] border border-[#E2E0D8] bg-white text-[12.5px]"
                                >
                                  <option value="bodeguero">Bodeguero</option>
                                  <option value="proveedor">Proveedor / Subcontrato</option>
                                  <option value="obrero">Terreno / Cuadrilla</option>
                                  <option value="jefe_proyecto">Jefe de proyecto</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-[#7A818E] mb-1">
                                  Equipo / Etiqueta (Google Contacts)
                                </label>
                                <input
                                  type="text"
                                  value={step.targetTeam || ''}
                                  placeholder="Ej: Bodega, Proveedores, Cuadrilla Terreno..."
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, { targetTeam: e.target.value })
                                  }
                                  className="w-full h-8 px-2.5 rounded-[7px] border border-[#E2E0D8] text-[12.5px]"
                                />
                              </div>
                            </div>
                          )}

                          {/* Instruction / Message Template */}
                          <div>
                            <label className="block text-[11px] font-medium text-[#7A818E] mb-1">
                              {step.type === 'ERP_CHECK'
                                ? 'Qué verifica el agente en ERP / Bodega'
                                : 'Mensaje / Guion de automatización ({{contacto}}, {{tarea}}, {{zona}}, {{fecha}}, {{insumos}})'}
                            </label>
                            <textarea
                              rows={2}
                              value={step.instruction}
                              onChange={(e) =>
                                handleUpdateStep(step.id, { instruction: e.target.value })
                              }
                              className="w-full p-2.5 rounded-[7px] border border-[#E2E0D8] bg-[#FAF9F6] focus:bg-white text-[12.5px] text-[#17191C] outline-none"
                            />
                          </div>

                          {/* Conditional Branches Footer: ON SUCCESS vs ON FAILURE */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#F0EFEA]">
                            <div className="p-2.5 rounded-[8px] bg-[#EDF7F1]/70 border border-[#B7E1C8] space-y-1">
                              <div className="text-[11px] font-semibold text-[#157347] inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {step.type === 'ERP_CHECK'
                                  ? 'SI HAY STOCK / RESERVA EN ERP'
                                  : 'SI CONFIRMA / RESPONDE SÍ'}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={onOk}
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, {
                                      onSuccessAction: e.target.value as PlaybookBranchOutcome,
                                    })
                                  }
                                  className="flex-1 h-7 px-2 rounded bg-white border border-[#B7E1C8] text-[12px] text-[#157347] font-medium outline-none"
                                >
                                  <option value="resolve_item">Liberar restricción (marcar OK)</option>
                                  <option value="next_step">Continuar al siguiente paso</option>
                                  <option value="goto_step">Saltar a un paso específico</option>
                                </select>
                                {onOk === 'goto_step' && (
                                  <select
                                    value={step.onSuccessNextStepOrder || Math.min(idx + 2, draft.automationSteps.length)}
                                    onChange={(e) =>
                                      handleUpdateStep(step.id, {
                                        onSuccessNextStepOrder: Number(e.target.value),
                                      })
                                    }
                                    className="h-7 px-1.5 rounded bg-white border border-[#B7E1C8] text-[12px] text-[#157347] font-mono"
                                  >
                                    {draft.automationSteps.map((s, i) => (
                                      <option key={s.id} value={i + 1}>
                                        Paso {i + 1}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </div>

                            <div className="p-2.5 rounded-[8px] bg-[#FEF3F2]/75 border border-[#FECDCA] space-y-1">
                              <div className="text-[11px] font-semibold text-[#B42318] inline-flex items-center gap-1">
                                <XCircle className="w-3.5 h-3.5" />
                                {step.type === 'ERP_CHECK'
                                  ? 'SI NO HAY EN ERP / SIN RESERVA'
                                  : `SI DICE NO / NO RESPONDE (${step.waitHours}h)`}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={onFail}
                                  onChange={(e) =>
                                    handleUpdateStep(step.id, {
                                      onFailureAction: e.target.value as PlaybookBranchOutcome,
                                    })
                                  }
                                  className="flex-1 h-7 px-2 rounded bg-white border border-[#FECDCA] text-[12px] text-[#B42318] font-medium outline-none"
                                >
                                  <option value="next_step">Continuar al siguiente paso</option>
                                  <option value="goto_step">Ir a paso específico</option>
                                  <option value="escalate">Escalar a Jefe de Proyecto</option>
                                </select>
                                {onFail === 'goto_step' && (
                                  <select
                                    value={step.onFailureNextStepOrder || Math.min(idx + 2, draft.automationSteps.length)}
                                    onChange={(e) =>
                                      handleUpdateStep(step.id, {
                                        onFailureNextStepOrder: Number(e.target.value),
                                      })
                                    }
                                    className="h-7 px-1.5 rounded bg-white border border-[#FECDCA] text-[12px] text-[#B42318] font-mono"
                                  >
                                    {draft.automationSteps.map((s, i) => (
                                      <option key={s.id} value={i + 1}>
                                        Paso {i + 1}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Downward Flow Connector with Branch Hint */}
                        {idx < draft.automationSteps.length - 1 && (
                          <div className="flex justify-center py-1.5">
                            <div className="flex flex-col items-center text-[#9CA3AF]">
                              <div className="w-0.5 h-2.5 bg-[#D8D5CC]" />
                              <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[#F4F3EE] border border-[#E2E0D8] text-[#4B525E]">
                                {onFail === 'goto_step' && step.onFailureNextStepOrder
                                  ? `Si falla → Paso ${step.onFailureNextStepOrder}`
                                  : onFail === 'escalate'
                                    ? 'Si falla → Escala a Jefatura'
                                    : 'Siguiente paso'}
                              </span>
                              <ArrowDown className="w-4 h-4 -mt-0.5" />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
