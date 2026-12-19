import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Filter,
  Mail,
  MessageSquare,
  PackageSearch,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  type LookaheadConstraintItem,
  type LookaheadDirectoryResponse,
  type LookaheadPlanRecord,
  type LookaheadTask,
  type LookaheadTaskAutomation,
  type LookaheadTaskAutomationChannel,
  type LookaheadTaskAutomationOwner,
  type LookaheadTaskAutomationSchedule,
} from '../lib/api';
import { DropdownSelect, type DropdownOption } from '../components/DropdownSelect';

interface TaskAutomationFlowEditorProps {
  plan: LookaheadPlanRecord;
  task: LookaheadTask;
  automation: LookaheadTaskAutomation;
  constraint?: LookaheadConstraintItem;
  directory: LookaheadDirectoryResponse | null;
  busy?: boolean;
  onBack: () => void;
  onSave: (patch: {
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
  }) => Promise<void>;
  onRunNow?: () => Promise<void>;
}

const CHANNEL_META: Record<
  LookaheadTaskAutomationChannel,
  { label: string; Icon: typeof MessageSquare }
> = {
  WHATSAPP: { label: 'Mensaje WhatsApp', Icon: MessageSquare },
  CALL: { label: 'Llamada telefónica', Icon: PhoneCall },
  EMAIL: { label: 'Correo electrónico', Icon: Mail },
};

const SCHEDULE_LABELS: Record<LookaheadTaskAutomationSchedule, string> = {
  ON_PLAN_ACTIVATE: 'Al activar esta planificación',
  DAILY_FOLLOWUP: 'Seguimiento diario hasta liberar',
  WEEKLY_THU_FRI_CHECKIN: 'Recordatorio Jueves / Viernes',
};

const QUICK_PRESETS: Array<{
  id: string;
  title: string;
  summary: string;
  toneBg: string;
  Icon: typeof PackageSearch;
  apply: (taskName: string) => {
    name: string;
    executionOwner: LookaheadTaskAutomationOwner;
    channels: LookaheadTaskAutomationChannel[];
    objectivePrompt: string;
    expectedFields: string[];
  };
}> = [
  {
    id: 'stock_oc',
    title: 'Consultar stock omnicanal y despacho OC',
    summary: 'Escala WhatsApp → Llamada → Correo con Bodega o Proveedor ERP.',
    toneBg: '#1C3D8C',
    Icon: PackageSearch,
    apply: (taskName) => ({
      name: `Consultar stock omnicanal y despacho · ${taskName}`,
      executionOwner: 'AGENT',
      channels: ['WHATSAPP', 'CALL', 'EMAIL'],
      objectivePrompt: `Confirmar stock disponible en bodega, número de lote/modelo y fecha exacta de recepción para ejecutar "${taskName}" sin atrasos.`,
      expectedFields: ['stock_disponible', 'fecha_despacho', 'modelo_confirmado'],
    }),
  },
  {
    id: 'crew_confirm',
    title: 'Confirmar cuadrilla / subcontratista',
    summary: 'Verifica dotación, herramientas y compromiso de inicio el lunes.',
    toneBg: '#157347',
    Icon: Users,
    apply: (taskName) => ({
      name: `Confirmar cuadrilla y compromiso · ${taskName}`,
      executionOwner: 'AGENT',
      channels: ['WHATSAPP', 'CALL'],
      objectivePrompt: `Confirmar asistencia de maestros, herramientas completas y compromiso de inicio puntual para la partida "${taskName}".`,
      expectedFields: ['dotacion_confirmada', 'compromiso_inicio'],
    }),
  },
  {
    id: 'arch_def',
    title: 'Validar definición técnica / planos',
    summary: 'Confirma especificación, tipo de material o RDI antes de partir.',
    toneBg: '#132347',
    Icon: Compass,
    apply: (taskName) => ({
      name: `Confirmar definición técnica y planos · ${taskName}`,
      executionOwner: 'AGENT',
      channels: ['WHATSAPP', 'EMAIL'],
      objectivePrompt: `Confirmar especificación técnica vigente (tipo/modelo de terminación, cotas y plano aprobado) antes de iniciar "${taskName}".`,
      expectedFields: ['especificacion_confirmada', 'plano_vigente'],
    }),
  },
  {
    id: 'chief_reminder',
    title: 'Gestión propia con recordatorio al Jefe de Obra',
    summary: 'El Jefe de Obra lo resuelve y la IA le recuerda antes del inicio.',
    toneBg: '#B84A0E',
    Icon: Bell,
    apply: (taskName) => ({
      name: `Recordatorio Jefe de Obra · ${taskName}`,
      executionOwner: 'FIELD_CHIEF_REMINDER',
      channels: ['WHATSAPP'],
      objectivePrompt: `Recordar al Jefe de Obra verificar y cerrar personalmente esta restricción antes del lunes para liberar "${taskName}".`,
      expectedFields: ['restriccion_subsanada'],
    }),
  },
];

function ToggleSwitch({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-[#157347]' : 'bg-[#C8C5BA]'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

export function TaskAutomationFlowEditor({
  plan,
  task,
  automation,
  constraint,
  directory,
  busy = false,
  onBack,
  onSave,
  onRunNow,
}: TaskAutomationFlowEditorProps) {
  const [name, setName] = useState(automation.name);
  const [enabled, setEnabled] = useState(automation.enabled);
  const [executionOwner, setExecutionOwner] = useState<LookaheadTaskAutomationOwner>(
    automation.executionOwner,
  );
  const [schedulePolicy, setSchedulePolicy] = useState<LookaheadTaskAutomationSchedule>(
    automation.schedulePolicy || 'ON_PLAN_ACTIVATE',
  );
  const [targetType, setTargetType] = useState<'ROLE' | 'CONTACT'>(automation.targetType);
  const [targetRole, setTargetRole] = useState(automation.targetRole || 'FIELD_CHIEF');
  const [targetContactId, setTargetContactId] = useState(
    automation.targetContactId || directory?.contacts[0]?.id || '',
  );
  const [targetName, setTargetName] = useState(automation.targetName);
  const [targetRoleLabel, setTargetRoleLabel] = useState(automation.targetRoleLabel);
  const [targetPhone, setTargetPhone] = useState(automation.targetPhone || '');
  const [targetEmail, setTargetEmail] = useState(automation.targetEmail || '');
  const [channels, setChannels] = useState<LookaheadTaskAutomationChannel[]>(
    automation.channels.length ? automation.channels : ['WHATSAPP', 'CALL'],
  );
  const [objectivePrompt, setObjectivePrompt] = useState(automation.objectivePrompt);
  const [expectedFields, setExpectedFields] = useState<string[]>(
    automation.expectedFields.length ? automation.expectedFields : ['confirmacion', 'fecha_compromiso'],
  );
  const [newFieldDraft, setNewFieldDraft] = useState('');
  const [dirty, setDirty] = useState(false);

  const roleOptions: DropdownOption[] = useMemo(
    () =>
      (directory?.roles || []).map((r) => ({
        value: r.role,
        label: `${r.roleLabel} (${r.userName})`,
      })),
    [directory],
  );

  const contactOptions: DropdownOption[] = useMemo(
    () =>
      (directory?.contacts || []).map((c) => ({
        value: c.id,
        label: `${c.name}${c.company ? ` · ${c.company}` : ''}`,
      })),
    [directory],
  );

  const headerToneBg = executionOwner === 'FIELD_CHIEF_REMINDER' ? '#B84A0E' : '#1C3D8C';

  function handleRoleChange(roleKey: string) {
    setTargetRole(roleKey);
    setDirty(true);
    const match = directory?.roles.find((r) => r.role === roleKey);
    if (match) {
      setTargetName(match.userName);
      setTargetRoleLabel(match.roleLabel);
      setTargetPhone(match.phone || '');
      setTargetEmail(match.email || '');
    }
  }

  function handleContactChange(contactId: string) {
    setTargetContactId(contactId);
    setDirty(true);
    const match = directory?.contacts.find((c) => c.id === contactId);
    if (match) {
      setTargetName(match.name);
      setTargetRoleLabel(
        match.company ? `${match.roleLabel} · ${match.company}` : match.roleLabel,
      );
      setTargetPhone(match.phone || '');
      setTargetEmail(match.email || '');
    }
  }

  function toggleChannel(ch: LookaheadTaskAutomationChannel) {
    setDirty(true);
    setChannels((prev) => {
      if (prev.includes(ch)) {
        return prev.length > 1 ? prev.filter((x) => x !== ch) : prev;
      }
      return [...prev, ch];
    });
  }

  function moveChannel(idx: number, delta: -1 | 1) {
    const target = idx + delta;
    if (target < 0 || target >= channels.length) return;
    setDirty(true);
    setChannels((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  }

  function addExpectedField() {
    const clean = newFieldDraft.trim().replace(/\s+/g, '_').toLowerCase();
    if (!clean || expectedFields.includes(clean)) return;
    setExpectedFields((prev) => [...prev, clean]);
    setNewFieldDraft('');
    setDirty(true);
  }

  function removeExpectedField(field: string) {
    if (expectedFields.length <= 1) return;
    setExpectedFields((prev) => prev.filter((f) => f !== field));
    setDirty(true);
  }

  async function handleSubmit() {
    await onSave({
      name: name.trim() || automation.name,
      enabled,
      executionOwner,
      channels,
      targetType,
      targetRole: targetType === 'ROLE' ? targetRole : undefined,
      targetContactId: targetType === 'CONTACT' ? targetContactId : undefined,
      targetName: targetName.trim() || automation.targetName,
      targetRoleLabel: targetRoleLabel.trim() || automation.targetRoleLabel,
      targetPhone: targetPhone.trim() || undefined,
      targetEmail: targetEmail.trim() || undefined,
      objectivePrompt: objectivePrompt.trim() || automation.objectivePrompt,
      expectedFields,
      schedulePolicy,
    });
    setDirty(false);
  }

  return (
    <div className="space-y-4 wrap-normal">
      {/* Sticky Top Bar — Homologated 1:1 with /automatizaciones */}
      <div className="sticky top-0 z-20 bg-white border border-[#E2E0D8] rounded-[10px] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1 basis-60">
            <button
              type="button"
              disabled={busy}
              onClick={onBack}
              className="h-9 px-3 rounded-[6px] border border-[#E2E0D8] hover:border-[#C8C5BA] bg-[#FAF9F6] text-[13px] font-medium text-[#17191C] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Volver a tarea</span>
            </button>

            <div className="h-6 w-px bg-[#E2E0D8] shrink-0 hidden sm:block" />

            <div
              className="w-9 h-9 rounded-[8px] flex items-center justify-center text-white shrink-0"
              style={{ backgroundColor: headerToneBg }}
            >
              {executionOwner === 'FIELD_CHIEF_REMINDER' ? (
                <Bell className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <PhoneCall className="w-4 h-4" strokeWidth={1.75} />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <input
                  aria-label="Nombre de la automatización"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="Nombre de la automatización de tarea..."
                  className="w-full h-8 px-2 -ml-2 rounded-[5px] bg-transparent hover:bg-[#F6F5F1] focus:bg-white border border-transparent focus:border-[#1C3D8C] text-[15.5px] font-semibold text-[#17191C] focus:outline-none"
                />
                <Pencil className="w-3.5 h-3.5 text-[#6B7280] shrink-0" strokeWidth={1.75} />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#6B7280]">
                <span className="font-medium text-[#132347]">{plan.title}</span>
                <span>·</span>
                <span>
                  Sem. {task.calendarWeekNumber} · {task.wbsCode} {task.name}
                </span>
                <span className="px-1.5 py-0.2 rounded bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] font-semibold text-[10.5px] whitespace-nowrap">
                  Exclusiva de esta planificación
                </span>
                {dirty ? (
                  <span className="px-1.5 py-0.2 rounded bg-[#FDF3EC] border border-[#F5CBB0] text-[#B84A0E] font-semibold text-[10.5px] whitespace-nowrap">
                    Cambios sin guardar
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-2 px-2.5 h-9 rounded-[6px] border border-[#E2E0D8] bg-[#FAF9F6] text-[12.5px] font-medium text-[#17191C] whitespace-nowrap">
              <span>{enabled ? 'Activa' : 'Pausada'}</span>
              <ToggleSwitch
                checked={enabled}
                disabled={busy}
                ariaLabel="Activar o pausar automatización de tarea"
                onChange={() => {
                  setEnabled((v) => !v);
                  setDirty(true);
                }}
              />
            </div>

            {onRunNow ? (
              <button
                type="button"
                disabled={busy || !enabled}
                onClick={() => void onRunNow()}
                className="h-9 px-3.5 rounded-[6px] bg-[#157347] hover:bg-[#115E3A] disabled:opacity-45 text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Ejecutar ahora</span>
              </button>
            ) : null}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmit()}
              className="h-9 px-4 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 transition-colors"
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Guardar flujo</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Visual Canvas + Right Presets Catalog (Matches /automatizaciones) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Dotted Canvas */}
        <div className="xl:col-span-8 destraba-dot-canvas border border-[#E2E0D8] rounded-[12px] p-5 sm:p-8">
          <div className="max-w-[660px] mx-auto">
            {/* BLOCK 1: CUANDO (Trigger Card) */}
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-[7px] flex items-center justify-center text-white bg-[#1C3D8C] shrink-0">
                    <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#132347] text-white text-[10.5px] font-semibold tracking-wider uppercase whitespace-nowrap">
                    Cuando
                  </span>
                  <span className="text-[13px] font-medium text-[#6B7280] truncate">
                    Disparador de esta planificación
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[#4B525E] text-[11px] font-medium whitespace-nowrap">
                  {automation.origin === 'AI_GENERATED'
                    ? 'Generada por IA'
                    : automation.origin === 'MANUAL'
                      ? 'Manual'
                      : 'Desde plantilla'}
                </span>
              </div>

              <div className="text-[14px] text-[#17191C] leading-relaxed flex flex-wrap items-center gap-2">
                <span>Se ejecute</span>
                <div className="min-w-[230px]">
                  <DropdownSelect
                    ariaLabel="Momento de disparo"
                    value={schedulePolicy}
                    options={[
                      { value: 'ON_PLAN_ACTIVATE', label: SCHEDULE_LABELS.ON_PLAN_ACTIVATE },
                      { value: 'DAILY_FOLLOWUP', label: SCHEDULE_LABELS.DAILY_FOLLOWUP },
                      {
                        value: 'WEEKLY_THU_FRI_CHECKIN',
                        label: SCHEDULE_LABELS.WEEKLY_THU_FRI_CHECKIN,
                      },
                    ]}
                    onChange={(val) => {
                      setSchedulePolicy(val as LookaheadTaskAutomationSchedule);
                      setDirty(true);
                    }}
                  />
                </div>
                <span>para la tarea</span>
                <span className="px-2 py-0.5 rounded-[5px] bg-[#FAF9F6] border border-[#E2E0D8] font-semibold text-[#132347] text-[13px]">
                  {task.wbsCode} · {task.name}
                </span>
              </div>
            </div>

            {/* Connector: SI CUMPLE */}
            <div className="flex flex-col items-center">
              <div className="w-px h-4 bg-[#C8C5BA]" />
              <span className="px-3 py-0.5 rounded-full bg-white border border-[#E2E0D8] text-[10.5px] font-semibold tracking-wider uppercase text-[#4B525E]">
                Si cumple
              </span>
              <div className="w-px h-4 bg-[#C8C5BA]" />
            </div>

            {/* BLOCK 2: SI (Restriction & Mode Condition Card) */}
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-[7px] flex items-center justify-center border bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E] shrink-0">
                    <Filter className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </span>
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[#4B525E] text-[10.5px] font-semibold uppercase tracking-wide">
                    Si
                  </span>
                  <span className="text-[13px] font-medium text-[#6B7280] truncate">
                    Condición de restricción y responsable
                  </span>
                </div>
              </div>

              {constraint ? (
                <div className="rounded-[7px] bg-[#FAF9F6] border border-[#E2E0D8] px-3.5 py-2.5 text-[13px]">
                  <div className="font-semibold text-[#132347]">
                    La restricción "{constraint.title}" sigue sin subsanar
                  </div>
                  {constraint.erp ? (
                    <div className="text-[12px] text-[#B84A0E] mt-0.5">
                      Cruce ERP: {constraint.erp.summary}
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#4B525E] mt-0.5">{constraint.detail}</div>
                  )}
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setExecutionOwner('AGENT');
                    setDirty(true);
                  }}
                  className={`p-3 rounded-[8px] border text-left transition-colors ${
                    executionOwner === 'AGENT'
                      ? 'bg-[#EBF0FA]/70 border-[#1C3D8C] text-[#132347]'
                      : 'bg-white border-[#E2E0D8] text-[#4B525E] hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-[13px]">
                    <Zap className="w-3.5 h-3.5 text-[#1C3D8C]" />
                    <span>Agente Autónomo Omnicanal</span>
                  </div>
                  <p className="text-[11.5px] opacity-80 mt-0.5">
                    Contacta al destinatario y persigue la respuesta hasta liberar.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setExecutionOwner('FIELD_CHIEF_REMINDER');
                    setDirty(true);
                  }}
                  className={`p-3 rounded-[8px] border text-left transition-colors ${
                    executionOwner === 'FIELD_CHIEF_REMINDER'
                      ? 'bg-[#FDF3EC] border-[#B84A0E] text-[#B84A0E]'
                      : 'bg-white border-[#E2E0D8] text-[#4B525E] hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-[13px]">
                    <Bell className="w-3.5 h-3.5 text-[#B84A0E]" />
                    <span>Gestión propia (Recordatorio IA)</span>
                  </div>
                  <p className="text-[11.5px] opacity-80 mt-0.5">
                    Lo resuelvo personalmente; la IA me envía recordatorio por WhatsApp.
                  </p>
                </button>
              </div>
            </div>

            {/* Connector: ENTONCES HACER */}
            <div className="flex flex-col items-center">
              <div className="w-px h-4 bg-[#C8C5BA]" />
              <span className="px-3.5 py-0.5 rounded-full bg-[#132347] text-white text-[10.5px] font-semibold tracking-wider uppercase">
                Entonces hacer
              </span>
              <div className="w-px h-4 bg-[#C8C5BA]" />
            </div>

            {/* BLOCK 3: PASO 1 (Omnichannel Action Card) */}
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-7 h-7 rounded-[7px] flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: headerToneBg }}
                  >
                    {executionOwner === 'FIELD_CHIEF_REMINDER' ? (
                      <Bell className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <PhoneCall className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </span>
                  <span className="text-[12.5px] font-medium text-[#6B7280] whitespace-nowrap">
                    Paso 1
                  </span>
                  <span className="text-[13.5px] font-semibold text-[#17191C] truncate">
                    {executionOwner === 'FIELD_CHIEF_REMINDER'
                      ? 'Recordatorio activo al Jefe de Obra'
                      : 'Gestión agéntica omnicanal con escalera de contacto'}
                  </span>
                </div>
              </div>

              {executionOwner === 'AGENT' ? (
                <div className="space-y-4">
                  {/* Recipient inline controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                        A quién contactar
                      </label>
                      <DropdownSelect
                        fullWidth
                        ariaLabel="Tipo de destinatario"
                        value={targetType}
                        options={[
                          { value: 'ROLE', label: 'Rol interno de obra (Bodega / RRHH / HSE)' },
                          { value: 'CONTACT', label: 'Contacto externo (Proveedor / Subcontrato)' },
                        ]}
                        onChange={(val) => {
                          const next = val as 'ROLE' | 'CONTACT';
                          setTargetType(next);
                          setDirty(true);
                          if (next === 'ROLE') handleRoleChange(targetRole);
                          else if (directory?.contacts[0]) {
                            handleContactChange(directory.contacts[0].id);
                          }
                        }}
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                        Destinatario del directorio
                      </label>
                      {targetType === 'ROLE' ? (
                        <DropdownSelect
                          fullWidth
                          ariaLabel="Rol destinatario"
                          value={targetRole}
                          options={roleOptions.length ? roleOptions : [{ value: targetRole, label: targetRoleLabel }]}
                          onChange={handleRoleChange}
                        />
                      ) : (
                        <DropdownSelect
                          fullWidth
                          ariaLabel="Contacto destinatario"
                          value={targetContactId}
                          options={
                            contactOptions.length
                              ? contactOptions
                              : [{ value: targetContactId || 'ext', label: targetName }]
                          }
                          onChange={handleContactChange}
                        />
                      )}
                    </div>
                  </div>

                  {/* Editable contact details */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-[#FAF9F6] border border-[#E2E0D8] rounded-[8px] p-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Nombre
                      </label>
                      <input
                        type="text"
                        value={targetName}
                        onChange={(e) => {
                          setTargetName(e.target.value);
                          setDirty(true);
                        }}
                        className="w-full h-8 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[12.5px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Teléfono / WhatsApp
                      </label>
                      <input
                        type="text"
                        value={targetPhone}
                        onChange={(e) => {
                          setTargetPhone(e.target.value);
                          setDirty(true);
                        }}
                        placeholder="+569..."
                        className="w-full h-8 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[12.5px] font-numeric"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Correo
                      </label>
                      <input
                        type="email"
                        value={targetEmail}
                        onChange={(e) => {
                          setTargetEmail(e.target.value);
                          setDirty(true);
                        }}
                        placeholder="contacto@empresa.cl"
                        className="w-full h-8 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-white text-[12.5px]"
                      />
                    </div>
                  </div>

                  {/* Interactive Channel Ladder (Homologated with /automatizaciones) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[#132347]">
                        Escalera de canales (orden de intento si no contesta)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(['WHATSAPP', 'CALL', 'EMAIL'] as const).map((ch) => {
                          const active = channels.includes(ch);
                          const { label, Icon } = CHANNEL_META[ch];
                          return (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => toggleChannel(ch)}
                              className={`h-7 px-2.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                                active
                                  ? 'bg-[#132347] text-white border-[#132347]'
                                  : 'bg-white text-[#4B525E] border-[#C8C5BA] hover:bg-[#FAF9F6]'
                              }`}
                            >
                              <Icon className="w-3 h-3" />
                              <span>{label.split(' ')[0]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 p-3 rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8]">
                      {channels.map((ch, idx) => {
                        const { label, Icon } = CHANNEL_META[ch];
                        return (
                          <div key={ch} className="inline-flex items-center gap-1.5">
                            <span className="px-2.5 py-1 rounded-[5px] bg-white border border-[#C5D4F2] text-[#1C3D8C] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap">
                              <Icon className="w-3.5 h-3.5" />
                              <span>
                                {idx + 1}. {label}
                              </span>
                              <span className="inline-flex items-center ml-1 border-l border-[#E2E0D8] pl-1">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveChannel(idx, -1)}
                                  className="p-0.5 text-[#6B7280] hover:text-[#132347] disabled:opacity-30"
                                  title="Mover antes"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === channels.length - 1}
                                  onClick={() => moveChannel(idx, 1)}
                                  className="p-0.5 text-[#6B7280] hover:text-[#132347] disabled:opacity-30"
                                  title="Mover después"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </span>
                            </span>
                            {idx < channels.length - 1 ? (
                              <ArrowRight className="w-3.5 h-3.5 text-[#C8C5BA]" />
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Objective / Prompt */}
              <div>
                <label className="block text-[12px] font-semibold text-[#132347] mb-1">
                  Objetivo / Instrucción que ejecutará el agente
                </label>
                <textarea
                  rows={3}
                  value={objectivePrompt}
                  onChange={(e) => {
                    setObjectivePrompt(e.target.value);
                    setDirty(true);
                  }}
                  className="w-full p-3 rounded-[7px] border border-[#C8C5BA] bg-white focus:border-[#1C3D8C] text-[13px] text-[#17191C] leading-relaxed"
                />
              </div>

              {/* Expected confirmation fields (pill tags) */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-semibold text-[#132347]">
                  Datos que el agente debe confirmar para cerrar la gestión
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {expectedFields.map((field) => (
                    <span
                      key={field}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] font-mono text-[11.5px] font-medium"
                    >
                      <span>{field}</span>
                      {expectedFields.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => removeExpectedField(field)}
                          className="hover:text-[#B42318]"
                          aria-label={`Quitar campo ${field}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      ) : null}
                    </span>
                  ))}
                  <div className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={newFieldDraft}
                      onChange={(e) => setNewFieldDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addExpectedField();
                        }
                      }}
                      placeholder="+ campo (ej. tono_frague)"
                      className="h-7 px-2 rounded-[5px] border border-[#C8C5BA] bg-white text-[11.5px] font-mono w-[170px]"
                    />
                    <button
                      type="button"
                      onClick={addExpectedField}
                      className="h-7 px-2 rounded-[5px] border border-[#C8C5BA] bg-[#FAF9F6] hover:bg-[#EFEDE7] text-[11.5px] font-medium text-[#132347]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Inline Preview / Trace Tray (Matches Kairo StepTraceTray in /automatizaciones) */}
              <div className="pt-3.5 border-t border-[#EFEDE7] space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium text-[#17191C]">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-[#157347]" strokeWidth={1.75} />
                    <span>
                      {automation.lastOutcome
                        ? 'Último resultado registrado'
                        : 'Vista previa del mensaje que enviará el agente'}
                    </span>
                  </span>
                  <span className="px-2 py-0.5 rounded-[5px] border bg-[#EDF7F1] text-[#157347] border-[#B7E1C8] text-[11px] font-semibold whitespace-nowrap">
                    Aprobación humana requerida
                  </span>
                </div>
                <div className="rounded-[8px] border border-[#C5D4F2] bg-[#EBF0FA]/40 px-3.5 py-2.5 text-[12.5px] text-[#17191C] leading-relaxed">
                  {automation.lastReplyText ||
                    automation.lastOutcome ||
                    `[${CHANNEL_META[channels[0] || 'WHATSAPP'].label} → ${
                      executionOwner === 'FIELD_CHIEF_REMINDER' ? 'Jefe de Obra' : targetName
                    }] "${objectivePrompt}" (Campos a confirmar: ${expectedFields.join(', ')})`}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Quick Presets & Governance Panel (Matches /automatizaciones right catalog) */}
        <aside className="xl:col-span-4 xl:sticky xl:top-[76px] bg-white border border-[#E2E0D8] rounded-[10px] p-4 space-y-4">
          <div>
            <div className="text-[13px] font-semibold text-[#132347]">
              Bloques rápidos para esta tarea
            </div>
            <p className="text-[12px] text-[#6B7280] mt-0.5">
              Aplica una configuración lista con un clic y personalízala en el flujo izquierdo.
            </p>
          </div>

          <div className="space-y-2">
            {QUICK_PRESETS.map((preset) => {
              const Icon = preset.Icon;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    const next = preset.apply(task.name);
                    setName(next.name);
                    setExecutionOwner(next.executionOwner);
                    setChannels(next.channels);
                    setObjectivePrompt(next.objectivePrompt);
                    setExpectedFields(next.expectedFields);
                    setEnabled(true);
                    setDirty(true);
                  }}
                  className="w-full text-left p-3 rounded-[8px] border border-[#E2E0D8] hover:border-[#1C3D8C] hover:bg-[#FAF9F6] bg-white transition-colors flex items-start gap-3"
                >
                  <span
                    className="w-8 h-8 rounded-[7px] flex items-center justify-center text-white shrink-0 mt-0.5"
                    style={{ backgroundColor: preset.toneBg }}
                  >
                    <Icon className="w-4 h-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#17191C] leading-snug">
                        {preset.title}
                      </span>
                      <Plus className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" strokeWidth={2} />
                    </div>
                    <p className="text-[12px] text-[#6B7280] leading-snug mt-0.5">
                      {preset.summary}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="rounded-[8px] bg-[#FAF9F6] border border-[#E2E0D8] p-3.5 space-y-1.5 text-[12px] text-[#4B525E]">
            <div className="font-semibold text-[#132347] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#157347]" />
              <span>Aislamiento de automatizaciones</span>
            </div>
            <p className="leading-relaxed">
              Esta automatización pertenece únicamente a la planificación{' '}
              <strong>{plan.title}</strong>. No altera tus reglas globales en{' '}
              <strong>Automatizaciones</strong> ni otras planificaciones del edificio.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
