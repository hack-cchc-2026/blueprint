'use client';

import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  History,
  MessageSquare,
  PhoneCall,
  Play,
  Plus,
  Save,
  Send,
  ShieldAlert,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AutomationChannel,
  AutomationFlow,
  AutomationStep,
  Contact,
  PlaybookBranchOutcome,
  PlaybookTriggerCondition,
} from '@/lib/types';

interface AutomationEditorProps {
  automations: AutomationFlow[];
  contacts: Contact[];
  activeAutomationId: string | null;
  onSelectAutomation: (id: string | null) => void;
  onBackToLookahead: () => void;
  onSaveAutomation: (
    id: string,
    payload: {
      title: string;
      autoUpdateChecklist: boolean;
      steps: AutomationStep[];
    },
  ) => Promise<void>;
  onExecuteStep: (
    id: string,
    options: { stepId?: string; dryRun?: boolean; activate?: boolean; parallel?: boolean },
  ) => Promise<void>;
  onRecordReply: (
    id: string,
    payload: { stepId: string; replyText: string; resolvesBlocker: boolean },
  ) => Promise<void>;
  busyAction: boolean;
}

const CHANNEL_STYLE: Record<
  AutomationChannel,
  { label: string; badgeBg: string; icon: typeof MessageSquare }
> = {
  WHATSAPP: { label: 'WHATSAPP', badgeBg: '#157347', icon: MessageSquare },
  CALL: { label: 'LLAMADA TWILIO', badgeBg: '#1C3D8C', icon: PhoneCall },
  ESCALATE: { label: 'ESCALAR', badgeBg: '#B42318', icon: ShieldAlert },
};

const TRIGGER_LABELS: Record<PlaybookTriggerCondition, { label: string; cls: string }> = {
  always: { label: 'SIEMPRE al iniciar', cls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]' },
  if_erp_missing: {
    label: 'SI en ERP falta stock o reserva',
    cls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  if_erp_no_source: {
    label: 'SI no existe fuente en ERP',
    cls: 'bg-[#FAF3E8] text-[#9A5B00] border-[#EED7B2]',
  },
  if_prev_rejected: {
    label: 'SI paso anterior dice NO / sin stock',
    cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
  if_no_reply: {
    label: 'SI paso anterior no responde',
    cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
  if_still_blocked: {
    label: 'SI quedan restricciones abiertas',
    cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]',
  },
};

const OUTCOME_LABELS: Record<PlaybookBranchOutcome, string> = {
  resolve_item: 'Liberar restricción (OK)',
  next_step: 'Continuar al siguiente paso',
  goto_step: 'Saltar a paso específico',
  escalate: 'Escalar a Jefe de Proyecto',
};

const STEP_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Pendiente', cls: 'bg-[#FAF9F6] text-[#4B525E] border-[#E2E0D8]' },
  sent: { label: 'Enviado', cls: 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]' },
  waiting_reply: {
    label: 'Esperando respuesta',
    cls: 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]',
  },
  answered: { label: 'Respondido', cls: 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]' },
  failed: { label: 'Error de envío', cls: 'bg-[#FEF3F2] text-[#B42318] border-[#FECDCA]' },
};

export function AutomationEditor({
  automations,
  contacts,
  activeAutomationId,
  onSelectAutomation,
  onBackToLookahead,
  onSaveAutomation,
  onExecuteStep,
  onRecordReply,
  busyAction,
}: AutomationEditorProps) {
  const flow = automations.find((a) => a.id === activeAutomationId) || null;

  const [draftTitle, setDraftTitle] = useState('');
  const [draftAutoUpdate, setDraftAutoUpdate] = useState(true);
  const [draftSteps, setDraftSteps] = useState<AutomationStep[]>([]);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'edit' | 'blocks' | 'logs'>('edit');
  const [replyDraft, setReplyDraft] = useState('');
  const [dirty, setDirty] = useState(false);

  const [loadedFlowId, setLoadedFlowId] = useState<string | null>(null);

  useEffect(() => {
    if (!flow) return;
    const isNewFlow = flow.id !== loadedFlowId;
    if (isNewFlow) {
      setLoadedFlowId(flow.id);
      setDraftTitle(flow.title);
      setDraftAutoUpdate(flow.autoUpdateChecklist);
      setDraftSteps(flow.steps);
      setSelectedStepId(flow.steps[0]?.id || null);
      setDirty(false);
    } else if (!dirty) {
      setDraftTitle(flow.title);
      setDraftAutoUpdate(flow.autoUpdateChecklist);
      setDraftSteps(flow.steps);
      setSelectedStepId((prev) =>
        flow.steps.some((s) => s.id === prev) ? prev : flow.steps[0]?.id || null,
      );
    }
  }, [flow, dirty, loadedFlowId]);

  // Hub view when no specific automation is open
  if (!flow) {
    return (
      <div className="max-w-5xl mx-auto p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[20px] font-semibold text-[#17191C]">
              Automatizaciones asociadas a tareas
            </h1>
            <p className="text-[13.5px] text-[#4B525E] mt-0.5">
              Cada automatización nace de una traba o ítem sin fuente detectado en el Lookahead y es
              100% editable antes de confirmarla.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToLookahead}
            className="h-9 px-3.5 rounded-[7px] bg-white border border-[#E2E0D8] hover:border-[#132347] text-[13px] font-medium text-[#17191C] cursor-pointer"
          >
            ← Volver a Planificación
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {automations.map((a) => (
            <div
              key={a.id}
              className="p-4 rounded-[10px] bg-white border border-[#E2E0D8] hover:border-[#1C3D8C] transition-colors flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium px-2 py-0.5 rounded-full bg-[#FAF9F6] border border-[#E2E0D8] text-[#4B525E]">
                    Semana {a.week} · {a.ganttCode || 'Sin Gantt'}
                  </span>
                  <span
                    className={`text-[11.5px] font-medium px-2 py-0.5 rounded-full border ${
                      a.status === 'resolved'
                        ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
                        : a.status === 'draft'
                          ? 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]'
                          : 'bg-[#EBF0FA] text-[#1C3D8C] border-[#C5D4F2]'
                    }`}
                  >
                    {a.status === 'draft'
                      ? 'Borrador editable'
                      : a.status === 'resolved'
                        ? 'Resuelta'
                        : a.status === 'waiting_reply'
                          ? 'Esperando respuesta'
                          : 'Activa'}
                  </span>
                </div>
                <h2 className="text-[15px] font-semibold text-[#17191C] mt-2">{a.title}</h2>
                <p className="text-[12.5px] text-[#4B525E] mt-1">{a.triggerDescription}</p>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {a.steps.map((s) => (
                    <span
                      key={s.id}
                      className="text-[11.5px] px-2 py-0.5 rounded bg-[#F6F5F1] border border-[#E2E0D8] text-[#17191C]"
                    >
                      {s.order}. {s.channel === 'WHATSAPP' ? 'WhatsApp' : s.channel === 'CALL' ? 'Llamada' : 'Escalar'} → {s.contactName}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#F0EFE9]">
                <button
                  type="button"
                  onClick={() => onSelectAutomation(a.id)}
                  className="h-8 px-3.5 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium cursor-pointer"
                >
                  Abrir editor visual
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const selectedStep = draftSteps.find((s) => s.id === selectedStepId) || draftSteps[0] || null;

  function updateStep(stepId: string, patch: Partial<AutomationStep>) {
    setDraftSteps((prev) =>
      prev.map((s) => {
        if (s.id !== stepId) return s;
        const next = { ...s, ...patch };
        if (patch.contactId) {
          const contact = contacts.find((c) => c.id === patch.contactId);
          if (contact) {
            const oldName = s.contactName;
            next.contactName = contact.name;
            next.contactRole = contact.role;
            next.phone = contact.phone;
            if (oldName && oldName !== contact.name && next.message.startsWith(`Hola ${oldName}`)) {
              next.message = next.message.replace(`Hola ${oldName}`, `Hola ${contact.name}`);
            }
          }
        }
        return next;
      }),
    );
    setDirty(true);
  }

  function addStep(channel: AutomationChannel, insertAfterIndex?: number) {
    const defaultContact =
      channel === 'WHATSAPP'
        ? contacts.find((c) => c.category === 'bodeguero') || contacts[0]
        : channel === 'CALL'
          ? contacts.find((c) => c.category === 'proveedor') || contacts[0]
          : contacts.find((c) => c.category === 'jefe_proyecto') || contacts[0];

    const newStep: AutomationStep = {
      id: `step-${Date.now()}`,
      order: draftSteps.length + 1,
      channel,
      contactId: defaultContact.id,
      contactName: defaultContact.name,
      contactRole: defaultContact.role,
      phone: defaultContact.phone,
      conditionLabel:
        channel === 'WHATSAPP'
          ? 'Enviar mensaje WhatsApp de confirmación'
          : channel === 'CALL'
            ? 'Realizar llamada telefónica Twilio'
            : 'Escalar alerta a Jefatura',
      message: `Hola ${defaultContact.name}, te contactamos por "${flow?.taskTitle}" (${flow?.ganttCode || 'Planificación'}). ¿Puedes confirmar el estado de tu pendiente?`,
      waitHours: 2,
      targetChecklistItemIds: [],
      status: 'pending',
    };

    setDraftSteps((prev) => {
      const next = [...prev];
      if (typeof insertAfterIndex === 'number') {
        next.splice(insertAfterIndex + 1, 0, newStep);
      } else {
        next.push(newStep);
      }
      return next.map((s, idx) => ({ ...s, order: idx + 1 }));
    });
    setSelectedStepId(newStep.id);
    setInspectorTab('edit');
    setDirty(true);
  }

  function removeStep(stepId: string) {
    setDraftSteps((prev) => {
      const filtered = prev.filter((s) => s.id !== stepId).map((s, idx) => ({ ...s, order: idx + 1 }));
      if (selectedStepId === stepId) {
        setSelectedStepId(filtered[0]?.id || null);
      }
      return filtered;
    });
    setDirty(true);
  }

  async function handleSave() {
    if (!flow) return;
    await onSaveAutomation(flow.id, {
      title: draftTitle,
      autoUpdateChecklist: draftAutoUpdate,
      steps: draftSteps,
    });
    setDirty(false);
  }

  async function handleConfirmAndActivate() {
    if (!flow) return;
    if (dirty) {
      await handleSave();
    }
    await onExecuteStep(flow.id, { activate: true, parallel: true, dryRun: false });
  }

  async function handleTestFlow() {
    if (!flow) return;
    if (dirty) {
      await handleSave();
    }
    await onExecuteStep(flow.id, { stepId: selectedStep?.id, dryRun: true });
  }

  return (
    <div className="lg:h-[calc(100vh-56px)] lg:overflow-hidden flex flex-col">
      {/* Editor Top Bar */}
      <div className="bg-white border-b border-[#E2E0D8] px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToLookahead}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[7px] bg-[#FAF9F6] border border-[#E2E0D8] hover:border-[#132347] text-[12.5px] font-medium text-[#17191C] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Volver a Planificación
          </button>
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              setDirty(true);
            }}
            className="text-[16px] font-semibold text-[#17191C] bg-transparent border-b border-transparent focus:border-[#1C3D8C] focus:outline-none min-w-[260px]"
          />
          <span className="text-[11.5px] font-medium px-2.5 py-0.5 rounded-full bg-[#FDF3EC] text-[#B84A0E] border border-[#F5CBB0]">
            Vinculada a {flow.ganttCode || 'Planificación'} · Semana {flow.week}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {dirty && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[7px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] text-[13px] font-medium cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Guardar cambios
            </button>
          )}
          <button
            type="button"
            disabled={busyAction}
            onClick={handleTestFlow}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[7px] bg-white border border-[#C8C5BA] hover:border-[#132347] text-[#17191C] text-[13px] font-medium cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Probar paso
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={handleConfirmAndActivate}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[7px] bg-[#132347] hover:bg-[#1C3263] text-white text-[13px] font-medium cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            Activar en paralelo (Autónomo)
          </button>
        </div>
      </div>

      {/* Main Split: Flow Canvas + Right Inspector */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:overflow-hidden">
        {/* Visual Flow Canvas */}
        <div className="lg:col-span-7 xl:col-span-8 flow-canvas-dots p-6 md:p-8 overflow-y-auto min-h-0">
          <div className="max-w-xl mx-auto flex flex-col items-center">
            {/* Trigger Node: CUANDO */}
            <div className="w-full p-4 rounded-[12px] bg-white border border-[#E2E0D8] shadow-xs">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#B84A0E] text-white">
                <Zap className="w-3 h-3" />
                CUANDO
              </span>
              <div className="text-[14.5px] font-semibold text-[#17191C] mt-2">
                Traba o ítem sin fuente en Checklist
              </div>
              <p className="text-[12.5px] text-[#4B525E] mt-1">{flow.triggerDescription}</p>
            </div>

            {/* Connector */}
            <div className="flex flex-col items-center my-1">
              <div className="w-px h-4 bg-[#C8C5BA]" />
              <button
                type="button"
                title="Insertar paso aquí"
                onClick={() => addStep('WHATSAPP', -1)}
                className="w-6 h-6 rounded-full bg-white border border-[#C8C5BA] hover:border-[#1C3D8C] flex items-center justify-center text-[#4B525E] hover:text-[#1C3D8C] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-4 bg-[#C8C5BA]" />
            </div>

            {/* Step Nodes */}
            {draftSteps.map((step, idx) => {
              const meta = CHANNEL_STYLE[step.channel];
              const Icon = meta.icon;
              const isSelected = selectedStep?.id === step.id;
              const statusMeta = STEP_STATUS_BADGE[step.status] || STEP_STATUS_BADGE.pending;
              const trigKey: PlaybookTriggerCondition =
                step.triggerCondition ||
                (step.channel === 'ESCALATE' ? 'if_still_blocked' : 'always');
              const trigMeta = TRIGGER_LABELS[trigKey] || TRIGGER_LABELS.always;
              const onOk: PlaybookBranchOutcome = step.onSuccessAction || 'resolve_item';
              const onFail: PlaybookBranchOutcome =
                step.onFailureAction || (step.channel === 'ESCALATE' ? 'escalate' : 'next_step');

              return (
                <div key={step.id} className="w-full flex flex-col items-center">
                  <div
                    onClick={() => {
                      setSelectedStepId(step.id);
                      setInspectorTab('edit');
                    }}
                    className={`w-full p-4 rounded-[12px] bg-white border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#1C3D8C] ring-2 ring-[#1C3D8C]/15 shadow-sm'
                        : 'border-[#E2E0D8] hover:border-[#C8C5BA]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold text-white"
                          style={{ backgroundColor: meta.badgeBg }}
                        >
                          <Icon className="w-3 h-3" />
                          {meta.label} — PASO {step.order}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-semibold ${trigMeta.cls}`}
                        >
                          <GitBranch className="w-3 h-3" />
                          {trigMeta.label}
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${statusMeta.cls}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="text-[14.5px] font-semibold text-[#17191C] mt-2.5">
                      {step.channel === 'WHATSAPP'
                        ? 'Mensaje WhatsApp a'
                        : step.channel === 'CALL'
                          ? 'Llamada Twilio a'
                          : 'Escalar alerta a'}{' '}
                      {step.contactName} — {step.contactRole} ({step.phone})
                    </div>

                    <div className="mt-2 p-2.5 rounded-[8px] bg-[#FAF9F6] border border-[#EFEDE7] text-[12.5px] text-[#4B525E] leading-relaxed">
                      “{step.message}”
                    </div>

                    {/* Homologated Conditional Branches Summary */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3 pt-2.5 border-t border-[#F0EFE9]">
                      <div className="px-2.5 py-1.5 rounded-[7px] bg-[#EDF7F1]/75 border border-[#B7E1C8] text-[11px] text-[#157347] flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          <strong>SI SÍ:</strong>{' '}
                          {onOk === 'goto_step' && step.onSuccessNextStepOrder
                            ? `Ir a Paso ${step.onSuccessNextStepOrder}`
                            : OUTCOME_LABELS[onOk]}
                        </span>
                      </div>
                      <div className="px-2.5 py-1.5 rounded-[7px] bg-[#FEF3F2]/75 border border-[#FECDCA] text-[11px] text-[#B42318] flex items-center gap-1.5">
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          <strong>SI NO ({step.waitHours}h):</strong>{' '}
                          {onFail === 'goto_step' && step.onFailureNextStepOrder
                            ? `Ir a Paso ${step.onFailureNextStepOrder}`
                            : OUTCOME_LABELS[onFail]}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5 text-[11.5px] text-[#6B7280]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        Espera antes del siguiente paso: {step.waitHours}h
                      </span>
                      <div className="flex items-center gap-2">
                        {step.waDeepLink && step.channel !== 'CALL' && (
                          <a
                            href={step.waDeepLink}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[#157347] font-medium hover:underline"
                          >
                            Abrir WhatsApp real
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {step.externalRef && (
                          <span className="text-[#1C3D8C] font-mono text-[11px]">
                            SID: {step.externalRef.slice(0, 12)}…
                          </span>
                        )}
                      </div>
                    </div>

                    {step.replyText && (
                      <div className="mt-2.5 p-2.5 rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8] text-[12.5px] text-[#157347] flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-semibold">Respuesta de {step.contactName}:</span>{' '}
                          “{step.replyText}”
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Connector after each step */}
                  <div className="flex flex-col items-center my-1">
                    <div className="w-px h-4 bg-[#C8C5BA]" />
                    <button
                      type="button"
                      title="Agregar paso después"
                      onClick={() => addStep(idx === 0 ? 'CALL' : 'ESCALATE', idx)}
                      className="w-6 h-6 rounded-full bg-white border border-[#C8C5BA] hover:border-[#1C3D8C] flex items-center justify-center text-[#4B525E] hover:text-[#1C3D8C] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    {idx < draftSteps.length - 1 && <div className="w-px h-4 bg-[#C8C5BA]" />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Inspector Sidebar */}
        <div className="lg:col-span-5 xl:col-span-4 bg-white border-l border-[#E2E0D8] flex flex-col min-h-0 lg:overflow-hidden">
          <div className="flex border-b border-[#E2E0D8] px-4 pt-3 gap-4">
            {(
              [
                { id: 'edit', label: 'Editar paso' },
                { id: 'blocks', label: 'Bloques' },
                { id: 'logs', label: `Bitácora (${flow.logs.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInspectorTab(tab.id)}
                className={`pb-2.5 text-[13px] font-medium border-b-2 transition-colors cursor-pointer ${
                  inspectorTab === tab.id
                    ? 'border-[#1C3D8C] text-[#1C3D8C]'
                    : 'border-transparent text-[#4B525E] hover:text-[#17191C]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-5 flex-1 overflow-y-auto space-y-5">
            {inspectorTab === 'edit' && selectedStep && (
              <>
                <div>
                  <label className="block text-[12.5px] font-semibold text-[#17191C] mb-1.5">
                    Disparador (SI...)
                  </label>
                  <select
                    value={
                      selectedStep.triggerCondition ||
                      (selectedStep.channel === 'ESCALATE' ? 'if_still_blocked' : 'always')
                    }
                    onChange={(e) =>
                      updateStep(selectedStep.id, {
                        triggerCondition: e.target.value as PlaybookTriggerCondition,
                      })
                    }
                    className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] bg-white text-[13px] text-[#17191C] focus:border-[#1C3D8C] focus:outline-none"
                  >
                    <option value="always">SIEMPRE al iniciar</option>
                    <option value="if_erp_missing">SI en ERP falta stock o reserva</option>
                    <option value="if_erp_no_source">SI no existe fuente en ERP</option>
                    <option value="if_prev_rejected">SI paso anterior dice NO / sin stock</option>
                    <option value="if_no_reply">SI paso anterior no responde</option>
                    <option value="if_still_blocked">SI quedan restricciones abiertas</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12.5px] font-semibold text-[#17191C] mb-1.5">
                    Accionable (Canal)
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'WHATSAPP', label: 'WhatsApp' },
                        { id: 'CALL', label: 'Llamada' },
                        { id: 'ESCALATE', label: 'Escalar' },
                      ] as const
                    ).map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => updateStep(selectedStep.id, { channel: ch.id })}
                        className={`h-9 rounded-[7px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
                          selectedStep.channel === ch.id
                            ? ch.id === 'WHATSAPP'
                              ? 'bg-[#EDF7F1] border-[#157347] text-[#157347]'
                              : ch.id === 'CALL'
                                ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C]'
                                : 'bg-[#FEF3F2] border-[#B42318] text-[#B42318]'
                            : 'bg-white border-[#E2E0D8] text-[#4B525E] hover:bg-[#FAF9F6]'
                        }`}
                      >
                        {ch.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[12.5px] font-semibold text-[#17191C] mb-1.5">
                    Contacto real
                  </label>
                  <select
                    value={selectedStep.contactId}
                    onChange={(e) => updateStep(selectedStep.id, { contactId: e.target.value })}
                    className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] bg-white text-[13px] text-[#17191C] focus:border-[#1C3D8C] focus:outline-none"
                  >
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} — {c.role} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12.5px] font-semibold text-[#17191C] mb-1.5">
                    Mensaje / Guion de llamada
                  </label>
                  <textarea
                    rows={4}
                    value={selectedStep.message}
                    onChange={(e) => updateStep(selectedStep.id, { message: e.target.value })}
                    className="w-full p-3 rounded-[7px] border border-[#E2E0D8] bg-white text-[13px] text-[#17191C] leading-relaxed focus:border-[#1C3D8C] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[12.5px] font-semibold text-[#17191C] mb-1.5">
                    Espera antes de escalar
                  </label>
                  <select
                    value={selectedStep.waitHours}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { waitHours: Number(e.target.value) })
                    }
                    className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] bg-white text-[13px] text-[#17191C] focus:border-[#1C3D8C] focus:outline-none"
                  >
                    <option value={1}>1 hora</option>
                    <option value={2}>2 horas</option>
                    <option value={4}>4 horas</option>
                    <option value={12}>12 horas</option>
                    <option value={24}>24 horas</option>
                  </select>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#F0EFE9]">
                  <div className="p-2.5 rounded-[8px] bg-[#EDF7F1]/75 border border-[#B7E1C8] space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[#157347]">
                      ✓ SI CONFIRMA / RESPONDE SÍ
                    </label>
                    <select
                      value={selectedStep.onSuccessAction || 'resolve_item'}
                      onChange={(e) =>
                        updateStep(selectedStep.id, {
                          onSuccessAction: e.target.value as PlaybookBranchOutcome,
                        })
                      }
                      className="w-full h-8 px-2 rounded bg-white border border-[#B7E1C8] text-[12.5px] text-[#157347] font-medium"
                    >
                      <option value="resolve_item">Liberar restricción (marcar OK)</option>
                      <option value="next_step">Continuar al siguiente paso</option>
                      <option value="goto_step">Saltar a paso específico</option>
                    </select>
                  </div>

                  <div className="p-2.5 rounded-[8px] bg-[#FEF3F2]/75 border border-[#FECDCA] space-y-1.5">
                    <label className="block text-[11px] font-semibold text-[#B42318]">
                      ✕ SI DICE NO / NO RESPONDE ({selectedStep.waitHours}h)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={
                          selectedStep.onFailureAction ||
                          (selectedStep.channel === 'ESCALATE' ? 'escalate' : 'next_step')
                        }
                        onChange={(e) =>
                          updateStep(selectedStep.id, {
                            onFailureAction: e.target.value as PlaybookBranchOutcome,
                          })
                        }
                        className="flex-1 h-8 px-2 rounded bg-white border border-[#FECDCA] text-[12.5px] text-[#B42318] font-medium"
                      >
                        <option value="next_step">Continuar al siguiente paso</option>
                        <option value="goto_step">Ir a paso específico</option>
                        <option value="escalate">Escalar a Jefe de Proyecto</option>
                      </select>
                      {selectedStep.onFailureAction === 'goto_step' && (
                        <select
                          value={selectedStep.onFailureNextStepOrder || Math.min(selectedStep.order + 1, draftSteps.length)}
                          onChange={(e) =>
                            updateStep(selectedStep.id, {
                              onFailureNextStepOrder: Number(e.target.value),
                            })
                          }
                          className="h-8 px-2 rounded bg-white border border-[#FECDCA] text-[12px] text-[#B42318] font-mono"
                        >
                          {draftSteps.map((s) => (
                            <option key={s.id} value={s.order}>
                              Paso {s.order}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#F0EFE9] cursor-pointer">
                  <span className="text-[12.5px] font-medium text-[#17191C]">
                    Actualizar checklist automáticamente con la respuesta
                  </span>
                  <input
                    type="checkbox"
                    checked={draftAutoUpdate}
                    onChange={(e) => {
                      setDraftAutoUpdate(e.target.checked);
                      setDirty(true);
                    }}
                    className="w-4 h-4 accent-[#157347]"
                  />
                </label>

                <div className="pt-3 border-t border-[#E2E0D8] space-y-2.5">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      if (dirty) await handleSave();
                      await onExecuteStep(flow.id, {
                        stepId: selectedStep.id,
                        activate: true,
                        dryRun: false,
                      });
                    }}
                    className="w-full h-9 rounded-[7px] bg-[#1C3D8C] hover:bg-[#132347] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Ejecutar Paso {selectedStep.order} ahora (Real)
                  </button>

                  {draftSteps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeStep(selectedStep.id)}
                      className="w-full h-8 rounded-[7px] bg-white border border-[#FECDCA] text-[#B42318] hover:bg-[#FEF3F2] text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Eliminar este paso
                    </button>
                  )}
                </div>

                {/* Record reply box to close the loop */}
                <div className="p-3.5 rounded-[9px] bg-[#FAF9F6] border border-[#E2E0D8] space-y-2.5">
                  <div className="text-[12.5px] font-semibold text-[#17191C]">
                    Registrar respuesta de {selectedStep.contactName}
                  </div>
                  <p className="text-[11.5px] text-[#4B525E]">
                    Cuando {selectedStep.contactName} responda por WhatsApp o teléfono, ingrésalo
                    aquí para actualizar el checklist automáticamente.
                  </p>
                  <input
                    type="text"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    placeholder={`Ej: "Sí, tenemos los focos y fragüe listos en Piso 4"`}
                    className="w-full h-9 px-3 rounded-[7px] border border-[#E2E0D8] bg-white text-[12.5px] text-[#17191C] focus:border-[#157347] focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        await onRecordReply(flow.id, {
                          stepId: selectedStep.id,
                          replyText:
                            replyDraft.trim() ||
                            `Confirmado por ${selectedStep.contactName}, todo listo para el inicio.`,
                          resolvesBlocker: true,
                        });
                        setReplyDraft('');
                      }}
                      className="flex-1 h-8 rounded-[7px] bg-[#157347] hover:bg-[#115E3A] text-white text-[12px] font-medium cursor-pointer"
                    >
                      ✓ Destraba ítem
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        await onRecordReply(flow.id, {
                          stepId: selectedStep.id,
                          replyText:
                            replyDraft.trim() ||
                            `No hay disponibilidad todavía, escalar a jefatura.`,
                          resolvesBlocker: false,
                        });
                        setReplyDraft('');
                      }}
                      className="h-8 px-3 rounded-[7px] bg-white border border-[#FECDCA] text-[#B42318] text-[12px] font-medium cursor-pointer"
                    >
                      Sigue trabado
                    </button>
                  </div>
                </div>
              </>
            )}

            {inspectorTab === 'blocks' && (
              <div className="space-y-2.5">
                <p className="text-[12.5px] text-[#4B525E]">
                  Haz clic en un bloque para sumarlo al final del flujo:
                </p>
                {(
                  [
                    {
                      channel: 'WHATSAPP' as const,
                      title: 'Mensaje WhatsApp',
                      desc: 'Envía consulta directa a bodeguero, obrero o proveedor.',
                    },
                    {
                      channel: 'CALL' as const,
                      title: 'Llamada telefónica Twilio',
                      desc: 'Inicia una llamada real usando tus credenciales Twilio del .env.',
                    },
                    {
                      channel: 'ESCALATE' as const,
                      title: 'Escalar a Jefe de Proyecto',
                      desc: 'Notifica a Claudio (+569 21690787) si la traba sigue abierta.',
                    },
                  ] as const
                ).map((b) => {
                  const meta = CHANNEL_STYLE[b.channel];
                  const Icon = meta.icon;
                  return (
                    <button
                      key={b.channel}
                      type="button"
                      onClick={() => addStep(b.channel)}
                      className="w-full text-left p-3 rounded-[9px] bg-white border border-[#E2E0D8] hover:border-[#1C3D8C] flex items-start gap-3 cursor-pointer"
                    >
                      <span
                        className="w-8 h-8 rounded-[7px] flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: meta.badgeBg }}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div>
                        <div className="text-[13px] font-semibold text-[#17191C]">{b.title}</div>
                        <div className="text-[12px] text-[#4B525E] mt-0.5">{b.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {inspectorTab === 'logs' && (
              <div className="space-y-2.5">
                {flow.logs.length === 0 ? (
                  <p className="text-[13px] text-[#6B7280]">Sin eventos registrados aún.</p>
                ) : (
                  flow.logs.map((log, i) => (
                    <div
                      key={`${log.timestamp}-${i}`}
                      className="p-3 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] text-[12.5px]"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] mb-1">
                        <History className="w-3 h-3" />
                        {new Date(log.timestamp).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </div>
                      <div className="text-[#17191C]">{log.text}</div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
