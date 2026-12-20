import { useSearchParams } from 'react-router';
import { LiveDemo } from './LiveDemo';
import { matchesQuery } from '../industrial/FilterField';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { WorkspaceDialog } from '../industrial/WorkspaceDialog';
import { reveal } from '../industrial/motion';
import '../industrial/automation.css';
import { useCallback, useEffect, useMemo, useState, useRef, useLayoutEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  DollarSign,
  FileWarning,
  Filter,
  FlaskConical,
  History,
  LayoutGrid,
  Mail,
  MessageSquare,
  PackageSearch,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  Save,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  api,
  type AgentMissionItem,
  type AuthUser,
  type AutomationCatalogResponse,
  type AutomationRuleItem,
  type AutomationRunHistoryItem,
  type AutomationRunResult,
  type AutomationStepItem,
  type CatalogBlockItem,
  type ExternalContactItem,
  type MissionChannelType,
  type ProjectItem,
  type StarterTemplateItem,
  type UpsertAutomationPayload,
  type StepExecutionTraceItem,
} from '../lib/api';
import { AutomationPrompt } from './AutomationPrompt';
import { DropdownSelect, type DropdownOption } from './DropdownSelect';
import { SupplyRuleEditor, type SupplySelection } from './SupplyRuleEditor';
import { SupplyTracking, useSupplyCases } from './SupplyTracking';
import { attemptText, canManageSupply, canSchedule, maskPhone, pendingMessage } from '../lib/supply';

interface AutomationsPanelProps {
  currentUser: AuthUser;
  projects: ProjectItem[];
  onOpenContacts?: () => void;
}

type ViewMode = 'hub' | 'editor';
type HubTab = 'rules' | 'missions' | 'templates' | 'runs' | 'supply';
type CatalogTab = 'actions' | 'conditions' | 'triggers';

const NEW_DRAFT_ID = '__new_draft__';

const ALL_LADDER_CHANNELS: Array<{
  value: MissionChannelType;
  label: string;
}> = [
  { value: 'CALL', label: 'Llamada telefónica' },
  { value: 'WHATSAPP', label: 'Mensaje WhatsApp' },
  { value: 'EMAIL', label: 'Correo electrónico' },
  { value: 'ESCALATE_INTERNAL', label: 'Escalar a Jefe de Obra' },
];

const MISSION_STATUS_STYLE: Record<
  string,
  { label: string; color: string; bg: string; border: string }
> = {
  PROCESSING: { label: 'Procesando', color: '#1C3D8C', bg: '#EBF0FA', border: '#C5D4F2' },
  COORDINATING: { label: 'Coordinando llamada', color: '#1C3D8C', bg: '#EBF0FA', border: '#C5D4F2' },
  TRIAL_READY: { label: 'Esperando autorización de llamada', color: '#993C08', bg: '#FDF3EC', border: '#F5CBB0' },
  FAILED: { label: 'Entrega fallida', color: '#B42318', bg: '#FEF3F2', border: '#FECDCA' },
  ACHIEVED: {
    label: 'Objetivo logrado',
    color: '#157347',
    bg: '#EDF7F1',
    border: '#B7E1C8',
  },
  WAITING_REPLY: {
    label: 'Esperando respuesta',
    color: '#B84A0E',
    bg: '#FDF3EC',
    border: '#F5CBB0',
  },
  IN_PROGRESS: {
    label: 'En gestión',
    color: '#1C3D8C',
    bg: '#EBF0FA',
    border: '#C5D4F2',
  },
  ESCALATED: {
    label: 'Escalado a Jefatura',
    color: '#B42318',
    bg: '#FEF3F2',
    border: '#FECDCA',
  },
  CANCELLED: {
    label: 'Cancelada',
    color: '#6B7280',
    bg: '#F6F5F1',
    border: '#E2E0D8',
  },
};

type ToneTheme = {
  solidBg: string;
  softBg: string;
  text: string;
  border: string;
};

const TONES: Record<'amber' | 'blue' | 'green' | 'red' | 'slate', ToneTheme> = {
  amber: {
    solidBg: '#B84A0E',
    softBg: '#FDF3EC',
    text: '#B84A0E',
    border: '#F5CBB0',
  },
  blue: {
    solidBg: '#1C3D8C',
    softBg: '#EBF0FA',
    text: '#1C3D8C',
    border: '#C5D4F2',
  },
  green: {
    solidBg: '#157347',
    softBg: '#EDF7F1',
    text: '#157347',
    border: '#B7E1C8',
  },
  red: {
    solidBg: '#B42318',
    softBg: '#FEF3F2',
    text: '#B42318',
    border: '#FECDCA',
  },
  slate: {
    solidBg: '#132347',
    softBg: '#EFEDE7',
    text: '#4B525E',
    border: '#C8C5BA',
  },
};

function getRuleTheme(rule: {
  trigger: { type: string };
  respectWorkingHours: boolean;
}): { tone: ToneTheme; Icon: typeof Zap } {
  if (!rule.respectWorkingHours || rule.trigger.type === 'INBOUND_FIELD_REPORT') {
    return { tone: TONES.red, Icon: ShieldAlert };
  }
  switch (rule.trigger.type) {
    case 'PO_DELAYED_OR_NO_DISPATCH':
      return { tone: TONES.amber, Icon: FileWarning };
    case 'WEEKLY_PLAN_SHORTAGE':
      return { tone: TONES.blue, Icon: PackageSearch };
    case 'BUDGET_THRESHOLD_EXCEEDED':
      return { tone: TONES.green, Icon: DollarSign };
    case 'OPEN_SCHEDULE_CONSTRAINT':
      return { tone: TONES.blue, Icon: AlertTriangle };
    case 'ACTION_ITEM_OVERDUE':
      return { tone: TONES.slate, Icon: Clock };
    default:
      return { tone: TONES.blue, Icon: Zap };
  }
}

function getBlockMeta(type: string): { tone: ToneTheme; Icon: typeof Zap } {
  switch (type) {
    case 'PO_DELAYED_OR_NO_DISPATCH':
      return { tone: TONES.amber, Icon: FileWarning };
    case 'WEEKLY_PLAN_SHORTAGE':
      return { tone: TONES.blue, Icon: PackageSearch };
    case 'INBOUND_FIELD_REPORT':
      return { tone: TONES.red, Icon: ShieldAlert };
    case 'OPEN_SCHEDULE_CONSTRAINT':
      return { tone: TONES.blue, Icon: AlertTriangle };
    case 'BUDGET_THRESHOLD_EXCEEDED':
      return { tone: TONES.green, Icon: DollarSign };
    case 'ACTION_ITEM_OVERDUE':
      return { tone: TONES.slate, Icon: Clock };
    case 'AGENTIC_CONTACT_MISSION':
      return { tone: TONES.blue, Icon: PhoneCall };
    case 'NOTIFY_INTERNAL_ROLE':
      return { tone: TONES.blue, Icon: Send };
    case 'CREATE_ACTION_ITEM':
      return { tone: TONES.green, Icon: ClipboardCheck };
    case 'CREATE_HITL_PROPOSAL':
      return { tone: TONES.amber, Icon: ShieldCheck };
    case 'EMIT_LIVE_ALERT':
      return { tone: TONES.red, Icon: Bell };
    case 'RECORD_AUDIT_FOLIO':
      return { tone: TONES.slate, Icon: BookOpenCheck };
    case 'IS_HSE_CRITICAL':
      return { tone: TONES.red, Icon: ShieldAlert };
    case 'MIN_FINANCIAL_IMPACT_CLP':
      return { tone: TONES.green, Icon: DollarSign };
    default:
      return { tone: TONES.slate, Icon: Filter };
  }
}

function summarizeTrigger(
  trigger: AutomationStepItem,
  catalog: AutomationCatalogResponse | null,
): string {
  const spec = catalog?.triggers.find((t) => t.type === trigger.type);
  if (!spec) return trigger.type;
  return spec.tokens
    .map((tok) => {
      if (tok.kind === 'text') return tok.text;
      const val = trigger.params[tok.key] ?? spec.defaultParams[tok.key] ?? '';
      if (tok.inputType === 'select') {
        const opt = tok.options?.find((o) => o.value === String(val));
        return opt?.label || String(val);
      }
      const n = Number(val);
      const suf = tok.suffix === 'días' && n === 1 ? 'día' : tok.suffix || '';
      return `${val}${suf ? ` ${suf}` : ''}`;
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ChannelIcon({ channel, className = 'w-4 h-4' }: { channel: string; className?: string }) {
  if (channel === 'CALL') return <PhoneCall className={className} strokeWidth={1.75} />;
  if (channel === 'WHATSAPP') return <MessageSquare className={className} strokeWidth={1.75} />;
  if (channel === 'EMAIL') return <Mail className={className} strokeWidth={1.75} />;
  return <AlertTriangle className={className} strokeWidth={1.75} />;
}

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
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-[#287158]' : 'bg-[#a1b0bb]'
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

function formatUnitSuffix(suffix: string | undefined, value: number): string | undefined {
  if (!suffix) return undefined;
  if (suffix === 'días' && value === 1) return 'día';
  return suffix;
}

/** Kairo-inspired inline tabular StepTraceTray inside each canvas block */
function StepTraceTray({ trace }: { trace?: StepExecutionTraceItem }) {
  if (!trace) return null;

  const badgeTone = trace.passed
    ? 'bg-[#EDF7F1] text-[#157347] border-[#B7E1C8]'
    : trace.countBefore > 0 && trace.countAfter === 0
      ? 'bg-[#FDF3EC] text-[#B84A0E] border-[#F5CBB0]'
      : 'bg-[#F6F5F1] text-[#6B7280] border-[#E2E0D8]';

  const countPillLabel =
    trace.stepKind === 'TRIGGER'
      ? `${trace.countAfter} elem.`
      : trace.stepKind === 'ACTION'
        ? `${trace.countAfter} elem.`
        : `${trace.countBefore} → ${trace.countAfter}`;

  return (
    <div className="mt-4 pt-3.5 border-t border-[#EFEDE7] space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[#17191C] min-w-0">
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${trace.passed ? 'text-[#157347]' : 'text-[#6B7280]'}`}
            strokeWidth={1.75}
          />
          <span className="leading-snug">{trace.detail}</span>
        </div>
        <span
          className={`px-2 py-0.5 rounded-[5px] border font-numeric text-[11.5px] font-semibold whitespace-nowrap shrink-0 ${badgeTone}`}
        >
          {countPillLabel}
        </span>
      </div>

      {trace.sampleItems.length > 0 && (
        <div className="rounded-[8px] border border-[#E2E0D8] bg-[#FAF9F6] divide-y divide-[#E2E0D8]">
          {trace.sampleItems.map((item) => (
            <div
              key={item.id}
              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
            >
              <div className="min-w-0 flex-1 basis-52">
                <div className="text-[13px] font-semibold text-[#17191C] truncate">
                  {item.title}
                </div>
                <div className="text-[12px] text-[#6B7280] break-words mt-0.5">{item.subtitle}</div>
              </div>
              {item.badge && (
                <div className="font-numeric text-[13px] font-semibold text-[#17191C] min-w-0 break-all">
                  {item.badge}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {trace.simulatedPreviews && trace.simulatedPreviews.length > 0 && (
        <div className="rounded-[8px] border border-[#C5D4F2] bg-[#EBF0FA]/40 px-3.5 py-2.5 space-y-1.5">
          {trace.simulatedPreviews.map((line, idx) => (
            <div key={idx} className="text-[12.5px] text-[#17191C] leading-relaxed">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AutomationsPanel({
  currentUser,
  projects,
  onOpenContacts,
}: AutomationsPanelProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('hub');
  const [search, setSearch] = useSearchParams();
  const [selectedTab, selectTab] = useState<HubTab>('rules');
  const allowDemo = currentUser.tenantRole === 'TENANT_ADMIN';
  const hubTab = allowDemo && search.get('demo') === 'obra' ? 'demo' : selectedTab;
  function setHubTab(tab: HubTab | 'demo') {
    if (tab !== 'demo') selectTab(tab);
    if (tab === 'demo' || search.has('demo')) {
      const next = new URLSearchParams(search);
      if (tab === 'demo') next.set('demo','obra');
      else next.delete('demo');
      setSearch(next, {replace:true});
    }
  }
  const [selection, setSelection] = useState<SupplySelection>();
  const [scope, setScope] = useState('');
  const activeSite = projects.find(p => p.id === scope) ?? projects[0];
  const supply = useSupplyCases(hubTab === 'supply' && !selection ? activeSite?.id : undefined, true);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>('actions');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [sideBySide, setSideBySide] = useState(() => window.matchMedia('(min-width: 80rem)').matches);
  const catalogInput = useRef<HTMLInputElement>(null);
  const insertedStep = useRef<string | null>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const query = window.matchMedia('(min-width: 80rem)');
    function sync() {
      setSideBySide(query.matches);
      setCatalogOpen(false);
    }
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  function browse(tab: CatalogTab) {
    setCatalogSearch('');
    setCatalogTab(tab);
    if (sideBySide) {
      catalogInput.current?.focus({ preventScroll: true });
      catalogInput.current?.scrollIntoView({ block: 'nearest' });
    } else setCatalogOpen(true);
  }

  const [catalog, setCatalog] = useState<AutomationCatalogResponse | null>(null);
  const [rules, setRules] = useState<AutomationRuleItem[]>([]);
  const [contacts, setContacts] = useState<ExternalContactItem[]>([]);
  const [missions, setMissions] = useState<AgentMissionItem[]>([]);
  const [runs, setRuns] = useState<AutomationRunHistoryItem[]>([]);

  const [draft, setDraft] = useState<AutomationRuleItem | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [runProjectId, setRunProjectId] = useState<string>('');
  const [ignoreWorkingHoursForTest, setIgnoreWorkingHoursForTest] = useState<boolean>(true);
  const [autoSimulateReplyOnLive, setAutoSimulateReplyOnLive] = useState<boolean>(false);
  const [lastTraceResult, setLastTraceResult] = useState<AutomationRunResult | null>(null);

  const [selectedMission, setSelectedMission] = useState<AgentMissionItem | null>(null);
  const [customReplyDraft, setCustomReplyDraft] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(
    null,
  );

  useLayoutEffect(() => {
    const node = toolbar.current;
    const container = node?.parentElement;
    if (!node || !container) return;
    const resize = () => container.style.setProperty('--toolbar-height', node.offsetHeight + 'px');
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, [viewMode, loading]);

  useLayoutEffect(() => {
    if (!insertedStep.current) return;
    const step = [...flow.current?.querySelectorAll<HTMLElement>('[data-step]') ?? []]
      .find(node => node.dataset.step === insertedStep.current);
    insertedStep.current = null;
    if (!step) return;
    step.focus({ preventScroll: true });
    step.scrollIntoView({ block: 'nearest' });
    return reveal(step);
  }, [draft]);

  const canWriteGlobal = currentUser.tenantRole === 'TENANT_ADMIN' ||
    currentUser.tenantRole === 'OPERATIONS_MANAGER';
  const canWrite = (projectId: string | null) => canWriteGlobal ||
    currentUser.projectRoles.some(r => r.projectId === projectId && r.role !== 'AUDITOR_ITO');
  const writableProjects = projects.filter(p => canWrite(p.id));
  const canEdit = draft ? canWrite(draft.projectId) : canWriteGlobal || writableProjects.length > 0;
  const canExecute = canEdit && !isNewDraft && !dirty && draft?.enabled === true && !draft.continuous;
  const isContinuous = (m: AgentMissionItem) => m.entityType === 'SUPPLY' || rules.some(r => r.id === m.ruleId && r.continuous);

  function resetTestOptions() {
    setRunProjectId('');
    setIgnoreWorkingHoursForTest(true);
    setAutoSimulateReplyOnLive(false);
    setLastTraceResult(null);
  }

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cat, ruleList, contactList, missionList, runList] = await Promise.all([
        api.automationsCatalog(),
        api.listAutomations(),
        api.listContacts(),
        api.listMissions(),
        api.listAutomationRuns(),
      ]);
      setCatalog(cat);
      setRules(ruleList);
      setContacts(contactList);
      setMissions(missionList);
      setRuns(runList);
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudieron cargar las automatizaciones.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void api.listMissions().then(list => {
        if (request !== sequence) return;
        setMissions(list);
        setSelectedMission(curr => curr ? list.find(m => m.id === curr.id) ?? null : null);
      }).catch(() => setBanner({ kind: 'warn', text: 'No se pudo actualizar el estado de las gestiones.' }));
    };
    const onSse = (ev: Event) => {
      if ((ev as CustomEvent<{ type?: string }>).detail?.type === 'mission_updated') refresh();
    };
    // Provider receipts can arrive without a new conversation event.
    if (hubTab === 'missions') refresh();
    const timer = hubTab === 'missions' ? window.setInterval(refresh, 15000) : undefined;
    window.addEventListener('destraba:sse-event', onSse);
    window.addEventListener('destraba:stream-open', refresh);
    return () => {
      sequence++;
      window.clearInterval(timer);
      window.removeEventListener('destraba:sse-event', onSse);
      window.removeEventListener('destraba:stream-open', refresh);
    };
  }, [hubTab]);

  useEffect(() => {
    if (hubTab !== 'runs') return;
    let active = true;
    const refresh = () => void api.listAutomationRuns().then(list => {
      if (active) setRuns(list);
    }).catch(() => {
      if (active) setBanner({kind:'warn',text:'No se pudo actualizar el historial.'});
    });
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [hubTab]);

  const traceByStepId = useMemo(() => {
    const map = new Map<string, StepExecutionTraceItem>();
    for (const t of lastTraceResult?.traces || []) {
      map.set(t.stepId, t);
    }
    return map;
  }, [lastTraceResult]);

  // js-index-maps: O(1) lookup maps for catalog specs and projects
  const triggerSpecByType = useMemo(
    () => new Map((catalog?.triggers ?? []).map((t) => [t.type, t])),
    [catalog],
  );
  const conditionSpecByType = useMemo(
    () => new Map((catalog?.conditions ?? []).map((c) => [c.type, c])),
    [catalog],
  );
  const actionSpecByType = useMemo(
    () => new Map((catalog?.actions ?? []).map((a) => [a.type, a])),
    [catalog],
  );
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  // js-combine-iterations: single pass over rules and missions
  const stats = useMemo(() => {
    let activeRules = 0;
    let totalExecutions = 0;
    const refreshed = new Map(supply.rules.map(r => [r.id, r]));
    for (const rule of rules) {
      const r = refreshed.get(rule.id) ?? rule;
      if (r.enabled) activeRules += 1;
      totalExecutions += r.runCount;
    }

    let inFlightMissions = 0;
    let achievedMissions = 0;
    for (const m of missions) {
      if (['WAITING_REPLY', 'IN_PROGRESS', 'PROCESSING', 'COORDINATING', 'TRIAL_READY'].includes(m.status)) {
        inFlightMissions += 1;
      } else if (m.status === 'ACHIEVED') {
        achievedMissions += 1;
      }
    }

    return { activeRules, inFlightMissions, achievedMissions, totalExecutions };
  }, [rules, missions, supply.rules]);

  function openRuleEditor(rule: AutomationRuleItem, autoSimulate = false) {
    if (rule.continuous) {
      setSelection({rule, intent:autoSimulate ? 'simulate' : undefined});
      window.scrollTo(0, 0);
      return;
    }
    setDraft(structuredClone(rule));
    setIsNewDraft(false);
    setDirty(false);
    resetTestOptions();
    setSettingsOpen(false);
    setBanner(null);
    setViewMode('editor');
    window.scrollTo(0, 0);

    if (autoSimulate) {
      void (async () => {
        setBusyAction(true);
        try {
          const res = await api.runAutomation(rule.id, {
            dryRun: true,
            ignoreWorkingHours: true,
          });
          setLastTraceResult(res);
          const runList = await api.listAutomationRuns();
          setRuns(runList);
        } catch (err) {
          setBanner({
            kind: 'err',
            text: err instanceof Error ? err.message : 'No se pudo simular la regla.',
          });
        } finally {
          setBusyAction(false);
        }
      })();
    }
  }

  const defaultProjectId = canWriteGlobal ? null : writableProjects[0]?.id ?? null;

  function openNewRuleEditor(tpl?: StarterTemplateItem) {
    if (!catalog) return;
    const baseTrigger = catalog.triggers[0];
    const baseAction = catalog.actions[0];
    startDraft(tpl ? { ...tpl, name: `${tpl.name} (copia)`, projectId: defaultProjectId } : {
      name: '',
      projectId: defaultProjectId,
      trigger: { id: 'trg_1', type: baseTrigger.type, params: baseTrigger.defaultParams },
      conditions: [],
      actions: [{ id: 'act_1', type: baseAction.type, params: baseAction.defaultParams }],
    });
  }

  function startDraft(rule: UpsertAutomationPayload, source = '') {
    const nowIso = new Date().toISOString();
    setDraft({
      id: NEW_DRAFT_ID,
      projectId: rule.projectId ?? null,
      projectName: null,
      projectCode: null,
      name: rule.name,
      description: rule.description ?? '',
      enabled: false,
      isStarter: false,
      starterKey: null,
      respectWorkingHours: rule.respectWorkingHours ?? true,
      trigger: structuredClone(rule.trigger),
      conditions: structuredClone(rule.conditions),
      actions: structuredClone(rule.actions),
      lastRunAt: null,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    setInstruction(source);
    setPromptOpen(false);
    setIsNewDraft(true);
    setDirty(true);
    resetTestOptions();
    setSettingsOpen(false);
    setBanner(null);
    setViewMode('editor');
    window.scrollTo(0, 0);
  }

  function backToGallery() {
    if (dirty && !window.confirm('Tienes cambios sin guardar en esta regla. ¿Volver a la galería?')) {
      return;
    }
    discardDraft();
  }

  function discardDraft() {
    setInstruction('');
    setBanner(null);
    setDraft(null);
    setIsNewDraft(false);
    setDirty(false);
    resetTestOptions();
    setSettingsOpen(false);
    setViewMode('hub');
    window.scrollTo(0, 0);
  }

  function updateDraft(mutator: (next: AutomationRuleItem) => void) {
    if (!draft || !canEdit || busyAction) return;
    const copy = structuredClone(draft);
    mutator(copy);
    if (draft.projectId !== copy.projectId) resetTestOptions();
    setLastTraceResult(null);
    setDraft(copy);
    setDirty(true);
  }

  function rulePayload(rule: AutomationRuleItem) {
    const { description, projectId, enabled, respectWorkingHours, trigger, conditions, actions } = rule;
    return { name: rule.name.trim() || 'Regla personalizada de obra', description, projectId,
      enabled, respectWorkingHours, trigger, conditions, actions };
  }

  async function persistDraft(): Promise<AutomationRuleItem | null> {
    if (!draft || !canEdit) return null;
    if (isNewDraft) {
      const created = await api.createAutomation(rulePayload(draft));
      setRules((prev) => [created, ...prev]);
      setDraft(structuredClone(created));
      setInstruction('');
      setIsNewDraft(false);
      setDirty(false);
      return created;
    }

    const updated = await api.updateAutomation(draft.id, rulePayload(draft));
    setRules(prev => prev.map(r => r.id === updated.id ? updated : r));
    setDraft(structuredClone(updated));
    setDirty(false);
    return updated;
  }

  async function handleSaveRule() {
    if (!draft) return;
    setBusyAction(true);
    setBanner(null);
    try {
      const saved = await persistDraft();
      if (saved) {
        setBanner({ kind: 'ok', text: `Regla "${saved.name}" guardada correctamente.` });
      }
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo guardar la regla.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleRuleInGallery(rule: AutomationRuleItem) {
    if (busyAction) return;
    if (rule.continuous) {
      if (!canManageSupply(currentUser,rule)) return;
      if (!rule.enabled) {
        setSelection({rule,intent:'activate'});
        window.scrollTo(0, 0);
        return;
      }
    }
    setBusyAction(true);
    try {
      const updated = await api.updateAutomation(rule.id, { enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cambiar el estado.',
      });
    } finally { setBusyAction(false); }
  }

  async function handleDeleteCurrentRule() {
    if (!draft) return;
    if (isNewDraft) {
      discardDraft();
      return;
    }
    if (!window.confirm(`¿Eliminar la regla "${draft.name}"?`)) return;
    setBusyAction(true);
    try {
      await api.deleteAutomation(draft.id);
      setRules((prev) => prev.filter((r) => r.id !== draft.id));
      setDraft(null);
      setDirty(false);
      setViewMode('hub');
      setBanner({ kind: 'ok', text: 'Regla eliminada.' });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo eliminar la regla.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleRunCurrentRule(dryRun: boolean) {
    if (!draft || busyAction || (!dryRun && !canExecute)) return;
    setBusyAction(true);
    setBanner(null);
    try {
      const options = {
        projectId: draft.projectId ? undefined : runProjectId || undefined,
        ignoreWorkingHours: ignoreWorkingHoursForTest,
      };
      const res = dryRun
        ? isNewDraft || dirty
          ? await api.previewAutomation(rulePayload(draft), options)
          : await api.runAutomation(draft.id, { dryRun: true, ...options })
        : await api.runAutomation(draft.id, { dryRun: false, autoSimulateReply: autoSimulateReplyOnLive });

      setLastTraceResult(res);

      const [missionList, runList] = await Promise.all([
        api.listMissions(),
        api.listAutomationRuns(),
      ]);
      setMissions(missionList);
      setRuns(runList);

      if (!dryRun && res.missionsCreated > 0) {
        setBanner({
          kind: 'ok',
          text: `${res.summary} Vuelve a "Gestiones en curso" para seguir la escalera de canales.`,
        });
      } else if (res.deferredByWorkingHours && !dryRun) {
        setBanner({
          kind: 'warn',
          text: `${res.summary} Se reintentará en horario laboral.`,
        });
      }
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo ejecutar la regla.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  async function handleAdvanceMission(
    missionId: string,
    action:
      | 'NO_ANSWER_NEXT_CHANNEL'
      | 'SIMULATE_CONTACT_REPLY'
      | 'RETRY_CURRENT_CHANNEL'
      | 'CANCEL',
    replyText?: string,
  ) {
    setBusyAction(true);
    try {
      const updated = await api.advanceMission(missionId, { action, replyText });
      const list = await api.listMissions();
      setMissions(list);
      const fresh = list.find((m) => m.id === missionId) || updated;
      setSelectedMission(fresh || null);
      if (replyText) setCustomReplyDraft('');
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo actualizar la gestión.',
      });
    } finally {
      setBusyAction(false);
    }
  }

  function moveStep<T>(list: T[], index: number, delta: -1 | 1): T[] {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= list.length) return list;
    const copy = [...list];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, item);
    return copy;
  }

  function handleAddFromCatalog(block: CatalogBlockItem) {
    if (!canEdit || !draft || busyAction) return;
    setCatalogOpen(false);
    if (catalogTab === 'triggers') {
      updateDraft((d) => {
        d.trigger = {
          id: d.trigger.id || `trg_${Date.now()}`,
          type: block.type,
          params: structuredClone(block.defaultParams),
        };
        insertedStep.current = d.trigger.id;
      });
      return;
    }
    if (catalogTab === 'conditions') {
      updateDraft((d) => {
        d.conditions.push({
          id: `cnd_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          type: block.type,
          params: structuredClone(block.defaultParams),
        });
        insertedStep.current = d.conditions.at(-1)!.id;
      });
      return;
    }
    updateDraft((d) => {
      d.actions.push({
        id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        type: block.type,
        params: structuredClone(block.defaultParams),
      });
      insertedStep.current = d.actions.at(-1)!.id;
    });
  }

  function renderInlineTokens(
    spec: CatalogBlockItem | undefined,
    step: AutomationStepItem,
    onChangeParam: (key: string, value: unknown) => void,
    isActionBlock = false,
  ) {
    if (!spec) {
      return <span className="text-[14px] text-[#17191C]">{step.type}</span>;
    }

    const isAgenticMission = step.type === 'AGENTIC_CONTACT_MISSION';
    const targetMode = String(step.params.targetMode || 'PO_SUPPLIER_MATCH');

    const fullWidthTextTokens = isActionBlock
      ? spec.tokens.filter(
          (t): t is Extract<typeof t, { kind: 'param' }> =>
            t.kind === 'param' && t.inputType === 'text',
        )
      : [];

    return (
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-[14.5px] leading-8 text-[#17191C]">
          {spec.tokens.map((tok, idx) => {
            if (tok.kind === 'text') {
              return (
                <span key={idx} className="inline-flex items-center">
                  {tok.text}
                </span>
              );
            }

            if (tok.inputType === 'textarea' || tok.inputType === 'ladder') {
              return null;
            }

            if (isActionBlock && tok.inputType === 'text') {
              return null;
            }

            if (isAgenticMission && tok.key === 'contactType' && targetMode !== 'CONTACT_BY_TYPE') {
              return null;
            }
            if (isAgenticMission && tok.key === 'projectRole' && targetMode !== 'PROJECT_ROLE') {
              return null;
            }

            const rawVal = step.params[tok.key] ?? spec.defaultParams[tok.key] ?? '';

            if (tok.inputType === 'select') {
              return (
                <DropdownSelect
                  key={tok.key}
                  variant="pill"
                  disabled={!canEdit}
                  ariaLabel={tok.label}
                  value={String(rawVal)}
                  options={tok.options || []}
                  onChange={(val) => onChangeParam(tok.key, val)}
                />
              );
            }

            if (tok.inputType === 'number') {
              const numVal = Number(rawVal);
              const isMoney = tok.suffix === 'CLP';
              const displaySuffix = formatUnitSuffix(tok.suffix, numVal);
              return (
                <span
                  key={tok.key}
                  className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] font-semibold font-numeric text-[13.5px]"
                >
                  <input
                    type="number"
                    disabled={!canEdit}
                    aria-label={tok.label}
                    min={tok.min}
                    max={tok.max}
                    step={tok.step || 1}
                    value={isMoney ? String(rawVal) : numVal}
                    onChange={(e) => onChangeParam(tok.key, isMoney ? e.target.value : Number(e.target.value))}
                    className={`${isMoney ? 'w-24' : 'w-12'} bg-transparent text-center focus:outline-none`}
                  />
                  {displaySuffix && (
                    <span className="text-[12px] font-medium text-[#1C3D8C]/80">
                      {displaySuffix}
                    </span>
                  )}
                </span>
              );
            }

            return (
              <input
                key={tok.key}
                type="text"
                disabled={!canEdit}
                aria-label={tok.label}
                placeholder={tok.placeholder}
                value={String(rawVal)}
                onChange={(e) => onChangeParam(tok.key, e.target.value)}
                className="h-8 min-w-[200px] px-2.5 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] font-medium text-[13.5px]"
              />
            );
          })}

          {isAgenticMission && targetMode === 'SPECIFIC_CONTACT' && (
            <DropdownSelect
              variant="warn"
              disabled={!canEdit}
              ariaLabel="Contacto específico del directorio"
              placeholder="Seleccionar persona del directorio..."
              value={String(step.params.contactId || '')}
              options={[
                { value: '', label: 'Seleccionar persona del directorio...' },
                ...contacts.map((c) => ({
                  value: c.id,
                  label: `${c.name}${c.company ? ` (${c.company})` : ''} — ${c.contactTypeLabel}`,
                })),
              ]}
              onChange={(val) => onChangeParam('contactId', val)}
            />
          )}
        </div>

        {fullWidthTextTokens.map((tok) => {
          const val = String(step.params[tok.key] ?? spec.defaultParams[tok.key] ?? '');
          return (
            <div key={tok.key} className="space-y-1">
              <label className="block text-[12px] font-semibold text-[#4B525E]">{tok.label}</label>
              <input
                type="text"
                disabled={!canEdit}
                aria-label={tok.label}
                value={val}
                placeholder={tok.placeholder}
                onChange={(e) => onChangeParam(tok.key, e.target.value)}
                className="w-full h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-[#FAF9F6] focus:bg-white focus:border-[#1C3D8C] text-[13.5px] text-[#17191C] focus:outline-none"
              />
            </div>
          );
        })}

        {spec.tokens.some((t) => t.kind === 'param' && t.inputType === 'ladder') && (
          <div className="rounded-[8px] bg-[#F6F5F1] border border-[#E2E0D8] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#4B525E]">
                Escalera automática si no contesta o no confirma
              </span>
              {onOpenContacts && (
                <button
                  type="button"
                  onClick={onOpenContacts}
                  className="text-[12px] text-[#1C3D8C] hover:underline font-medium"
                >
                  Ver directorio
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(() => {
                const currentLadder: MissionChannelType[] = Array.isArray(
                  step.params.channelLadder,
                )
                  ? (step.params.channelLadder as MissionChannelType[])
                  : ['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'];

                return ALL_LADDER_CHANNELS.map((ch) => {
                  const pos = currentLadder.indexOf(ch.value);
                  const active = pos !== -1;
                  return (
                    <button
                      key={ch.value}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => {
                        let next: MissionChannelType[];
                        if (active) {
                          if (currentLadder.length <= 1) return;
                          next = currentLadder.filter((item) => item !== ch.value);
                        } else {
                          next = [...currentLadder, ch.value];
                        }
                        onChangeParam('channelLadder', next);
                      }}
                      className={`h-9 px-3 rounded-[6px] border text-[12.5px] font-medium inline-flex items-center justify-between gap-2 transition-colors ${
                        active
                          ? 'bg-white border-[#1C3D8C] text-[#1C3D8C]'
                          : 'bg-[#EFEDE7] border-[#C8C5BA] text-[#6B7280] line-through'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        <ChannelIcon channel={ch.value} className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{ch.label}</span>
                      </span>
                      {active && (
                        <span className="font-numeric text-[11px] font-semibold px-1.5 py-0.2 rounded bg-[#EBF0FA] text-[#1C3D8C] shrink-0">
                          {pos + 1}°
                        </span>
                      )}
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        )}

        {spec.tokens
          .filter(
            (t): t is Extract<typeof t, { kind: 'param' }> =>
              t.kind === 'param' && t.inputType === 'textarea',
          )
          .map((tok) => {
            const val = String(step.params[tok.key] ?? spec.defaultParams[tok.key] ?? '');
            return (
              <div key={tok.key} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <label className="text-[12px] font-semibold text-[#4B525E]">{tok.label}</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {(catalog?.variables || []).map((v) => (
                      <button
                        key={v.token}
                        type="button"
                        disabled={!canEdit}
                        title={`${v.label} (ej. ${v.example})`}
                        onClick={() => onChangeParam(tok.key, `${val} ${v.token}`.trim())}
                        className="px-1.5 py-0.5 rounded-[4px] bg-[#EBF0FA] hover:bg-[#DCE6F9] border border-[#C5D4F2] text-[#1C3D8C] font-numeric text-[11px]"
                      >
                        {v.token}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  aria-label={tok.label}
                  rows={3}
                  disabled={!canEdit}
                  value={val}
                  placeholder={tok.placeholder}
                  onChange={(e) => onChangeParam(tok.key, e.target.value)}
                  className="w-full p-3 rounded-[6px] border border-[#C8C5BA] bg-[#FAF9F6] focus:bg-white focus:border-[#1C3D8C] text-[13.5px] text-[#17191C] leading-relaxed focus:outline-none"
                />
              </div>
            );
          })}

        {spec.governanceNote && (
          <div className="flex items-center gap-1.5 text-[12px] text-[#6B7280]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#157347] shrink-0" strokeWidth={1.75} />
            <span>{spec.governanceNote}</span>
          </div>
        )}
      </div>
    );
  }

  const filteredCatalogBlocks = useMemo(() => {
    if (!catalog) return [];
    const list =
      catalogTab === 'actions'
        ? catalog.actions
        : catalogTab === 'conditions'
          ? catalog.conditions
          : catalog.triggers;
    return list.filter(b => matchesQuery(catalogSearch, [b.title, b.summary]));
  }, [catalog, catalogTab, catalogSearch]);

  if (loading) {
    return <ViewSkeleton view="automations" label="Cargando automatizaciones y gestiones…" />;
  }

  function syncSupplyRule(saved: AutomationRuleItem) {
    setRules(list => [saved, ...list.filter(r => r.id !== saved.id)]);
    setScope(saved.projectId ?? '');
  }

  if (selection && catalog) return <SupplyRuleEditor {...selection} user={currentUser} projects={projects}
    contacts={contacts} catalog={catalog} onSaved={syncSupplyRule}
    onClose={() => { setSelection(undefined); setHubTab('rules'); window.scrollTo(0,0); }}/>;

  const promptDialog = promptOpen && catalog && canEdit && (
    <AutomationPrompt catalog={catalog} contacts={contacts} projects={writableProjects}
      canWriteGlobal={canWriteGlobal} initialProjectId={draft ? draft.projectId : defaultProjectId}
      instruction={instruction} onDismiss={() => setPromptOpen(false)} onPreview={startDraft} />
  );

  /* =========================================================================
     VISTA B: EDITOR DEDICADO (SIN LISTADO LATERAL DE REGLAS — SOLO ESTE FLUJO)
     ========================================================================= */
  if (viewMode === 'editor' && draft) {
    const theme = getRuleTheme(draft);
    const HeaderIcon = theme.Icon;
    const triggerMeta = getBlockMeta(draft.trigger.type);
    const TriggerIcon = triggerMeta.Icon;
    const selectedScopeProject = draft.projectId ? projectById.get(draft.projectId) : undefined;

    const catalogBody = (
      <>
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2"
            strokeWidth={1.75}
          />
          <input
            ref={catalogInput}
            type="search"
            aria-label="Buscar bloques"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            placeholder="Buscar bloques..."
            className="w-full h-9 pl-9 pr-3 rounded-[6px] border border-[#E2E0D8] bg-[#FAF9F6] focus:bg-white focus:border-[#1C3D8C] text-[13px] text-[#17191C] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-[7px] bg-[#EFEDE7]">
          {(
            [
              { id: 'actions', label: 'Acciones', Icon: Zap },
              { id: 'conditions', label: 'Filtros', Icon: Filter },
              { id: 'triggers', label: 'Cuando', Icon: Clock },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => { setCatalogTab(id); setCatalogSearch(''); }}
              aria-pressed={catalogTab === id}
              className={`h-8 rounded-[5px] text-[12.5px] font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                catalogTab === id
                  ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(23,25,28,0.06)]'
                  : 'text-[#4B525E] hover:text-[#17191C]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="space-y-2 overflow-y-auto pr-0.5" key={catalogTab}>
          {!filteredCatalogBlocks.length && <p role="status">No hay bloques para esta búsqueda.</p>}
          {filteredCatalogBlocks.map((block) => {
            const meta = getBlockMeta(block.type);
            const BlockIcon = meta.Icon;
            const isSelectedTrigger =
              catalogTab === 'triggers' && draft.trigger.type === block.type;
            return (
              <button
                key={block.type}
                type="button"
                disabled={!canEdit || busyAction}
                onClick={() => handleAddFromCatalog(block)}
                className={`w-full text-left p-3 rounded-[8px] border transition-colors flex items-start gap-3 disabled:opacity-50 ${
                  isSelectedTrigger
                    ? 'bg-[#EBF0FA]/60 border-[#1C3D8C]'
                    : 'bg-white border-[#E2E0D8] hover:border-[#1C3D8C] hover:bg-[#FAF9F6]'
                }`}
              >
                <span
                  className="w-8 h-8 rounded-[7px] flex items-center justify-center text-white shrink-0 mt-0.5"
                  style={{ backgroundColor: meta.tone.solidBg }}
                >
                  <BlockIcon className="w-4 h-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[#17191C] leading-snug">
                      {block.title}
                    </span>
                    <Plus className="w-4 h-4 text-[#6B7280] shrink-0 mt-0.5" strokeWidth={2} />
                  </div>
                  <p className="text-[12px] text-[#6B7280] leading-snug mt-0.5">
                    {block.summary}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </>
    );

    return (
      <div className="space-y-4">
        {/* Barra superior única sticky */}
        <div ref={toolbar} data-settings={settingsOpen} className="sticky dx-editor-toolbar z-20 bg-white border border-[#E2E0D8] rounded-[10px] px-4 py-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1 basis-60">
              <button
                type="button"
                disabled={busyAction}
                onClick={backToGallery}
                className="h-9 px-3 rounded-[6px] border border-[#E2E0D8] hover:border-[#C8C5BA] bg-[#FAF9F6] text-[13px] font-medium text-[#17191C] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                Reglas
              </button>

              <div className="h-6 w-px bg-[#E2E0D8] shrink-0 hidden sm:block" />

              <div
                className="w-9 h-9 rounded-[8px] flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: theme.tone.solidBg }}
              >
                <HeaderIcon className="w-4 h-4" strokeWidth={1.75} />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <input
                    disabled={!canEdit}
                    aria-label="Nombre de la regla"
                    maxLength={140}
                    value={draft.name}
                    placeholder="Nombre de la regla"
                    onChange={(e) =>
                      updateDraft((d) => {
                        d.name = e.target.value;
                      })
                    }
                    className="w-full h-8 px-2 -ml-2 rounded-[5px] bg-transparent hover:bg-[#F6F5F1] focus:bg-white border border-transparent focus:border-[#1C3D8C] text-[15.5px] font-semibold text-[#17191C] focus:outline-none"
                  />
                  {canEdit && (
                    <Pencil className="w-3.5 h-3.5 text-[#6B7280] shrink-0" strokeWidth={1.75} />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#6B7280]">
                  <span>{selectedScopeProject ? selectedScopeProject.name : 'Todas las obras'}</span>
                  <span>·</span>
                  <span>
                    {draft.respectWorkingHours ? 'Horario laboral de obra' : 'Activa 24/7'}
                  </span>
                  {isNewDraft && (
                    <span className="px-1.5 py-0.2 rounded bg-[#FDF3EC] border border-[#F5CBB0] text-[#B84A0E] font-semibold text-[11px]">
                      Borrador sin guardar
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Acciones de barra superior */}
            <div className="flex flex-wrap items-center gap-2 w-full min-w-0 lg:w-auto">
              {!isNewDraft && (
                <div className="inline-flex items-center gap-2 px-2.5 h-9 rounded-[6px] border border-[#E2E0D8] bg-[#FAF9F6] text-[12.5px] font-medium text-[#17191C]">
                  <span>{draft.enabled ? 'Activa' : 'Pausada'}</span>
                  <ToggleSwitch
                    checked={draft.enabled}
                    disabled={!canEdit}
                    ariaLabel="Activar o pausar regla"
                    onChange={() =>
                      updateDraft((d) => {
                        d.enabled = !d.enabled;
                      })
                    }
                  />
                </div>
              )}

              <button
                type="button"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((v) => !v)}
                className={`h-9 px-3 rounded-[6px] border text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  settingsOpen
                    ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C]'
                    : 'bg-white border-[#C8C5BA] text-[#17191C] hover:border-[#1C3D8C]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                Ajustes
              </button>

              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleRunCurrentRule(true)}
                className="h-9 px-3.5 rounded-[6px] bg-white border border-[#C8C5BA] hover:border-[#1C3D8C] text-[#17191C] text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <FlaskConical className="w-3.5 h-3.5 text-[#1C3D8C]" strokeWidth={1.75} />
                Simular
              </button>

              {canEdit && (
                <>
                  <button
                    type="button"
                    disabled={busyAction || !canExecute}
                    title={!canExecute ? "Guarda y activa la regla para ejecutar" : undefined}
                    onClick={() => void handleRunCurrentRule(false)}
                    className="h-9 px-3.5 rounded-[6px] bg-[#157347] hover:bg-[#115E3A] disabled:opacity-45 text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {autoSimulateReplyOnLive ? 'Probar respuestas' : 'Ejecutar'}
                  </button>

                  <button
                    type="button"
                    disabled={(!dirty && !isNewDraft) || busyAction}
                    onClick={() => void handleSaveRule()}
                    className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 transition-colors"
                  >
                    <Save className="w-3.5 h-3.5" strokeWidth={1.75} />
                    Guardar
                  </button>

                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleDeleteCurrentRule()}
                    title={isNewDraft ? 'Descartar borrador' : 'Eliminar regla'}
                    className={`h-9 ${instruction ? 'gap-1.5 px-3' : 'w-9'} rounded-[6px] border border-[#E2E0D8] hover:border-[#B42318] text-[#6B7280] hover:text-[#B42318] inline-flex items-center justify-center shrink-0`}
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                    {instruction && 'Descartar'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Panel colapsable de Ajustes (solo aparece cuando el usuario lo abre) */}
          {settingsOpen && (
            <div className="pt-3 border-t border-[#E2E0D8] grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#FAF9F6] -mx-4 px-4 pb-1 rounded-b-[10px]">
              <div>
                <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Obra a vigilar
                </label>
                <DropdownSelect
                  fullWidth
                  disabled={!canEdit}
                  ariaLabel="Obra a vigilar"
                  value={draft.projectId || ''}
                  options={[
                    ...(canWriteGlobal || !draft.projectId ? [{ value: '', label: 'Todas las obras de la constructora' }] : []),
                    ...projects.filter(p => canWrite(p.id) || p.id === draft.projectId).map((p): DropdownOption => ({
                      value: p.id,
                      label: `Solo ${p.name} (${p.code})`,
                    })),
                  ]}
                  onChange={(val) =>
                    updateDraft((d) => {
                      d.projectId = val || null;
                    })
                  }
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Política de horario
                </label>
                <DropdownSelect
                  fullWidth
                  disabled={!canEdit}
                  ariaLabel="Política de horario"
                  value={draft.respectWorkingHours ? 'WORK_HOURS' : 'ALWAYS_247'}
                  options={[
                    { value: 'WORK_HOURS', label: 'Respetar horario laboral de la obra' },
                    { value: 'ALWAYS_247', label: 'Activa 24/7 (Seguridad HSE)' },
                  ]}
                  onChange={(val) =>
                    updateDraft((d) => {
                      d.respectWorkingHours = val === 'WORK_HOURS';
                    })
                  }
                />
              </div>

              <div>
                <label className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Obra para simulación actual
                </label>
                <DropdownSelect
                  fullWidth
                  ariaLabel="Obra para simulación"
                  disabled={!!draft.projectId}
                  value={draft.projectId || runProjectId}
                  options={[
                    { value: '', label: 'Evaluar sobre todas mis obras' },
                    ...projects.map((p): DropdownOption => ({
                      value: p.id,
                      label: `${p.name} (${p.code})`,
                    })),
                  ]}
                  onChange={v => { setRunProjectId(v); setLastTraceResult(null); }}
                />
              </div>

              <label className="md:col-span-3 text-[12px] font-medium text-[#4B525E]">
                Descripción de la regla
                <input type="text" disabled={!canEdit} value={draft.description ?? ''} maxLength={400}
                  onChange={event => updateDraft(d => { d.description = event.target.value; })}
                  className="mt-1 w-full block h-10 px-3 bg-white border border-[#C8C5BA] text-sm" />
              </label>
              <div className="md:col-span-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-[12.5px] text-[#4B525E] py-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignoreWorkingHoursForTest}
                    onChange={(e) => setIgnoreWorkingHoursForTest(e.target.checked)}
                    className="rounded border-[#C8C5BA]"
                  />
                  <span>Omitir horario laboral solo al simular</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSimulateReplyOnLive}
                    onChange={(e) => setAutoSimulateReplyOnLive(e.target.checked)}
                    className="rounded border-[#C8C5BA]"
                  />
                  <span>Probar respuestas sin llamadas, envíos ni tareas reales</span>
                </label>
              </div>
            </div>
          )}
        </div>

        {promptDialog}
        {instruction && (
          <div className="dx-week rounded-lg px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="min-w-0 flex-1 basis-64" role="status">
              <strong>Vista previa editable</strong>
              <p className="text-[var(--dx-muted)]">Puedes ajustar cada paso. La regla se guardará pausada.</p>
            </div>
            <button type="button" disabled={busyAction} onClick={() => setPromptOpen(true)}
              className="inline-flex items-center gap-2 min-h-11 font-semibold text-[#215678]">
              <Pencil size={15} /> Editar instrucción
            </button>
          </div>
        )}

        {/* Banner de resultado de simulación o guardado */}
        {lastTraceResult && (
          <div className="px-4 py-2.5 rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8] text-[#157347] text-[13.5px] flex items-center justify-between gap-3">
            <div>
              <strong>{lastTraceResult.summary}</strong>
              {lastTraceResult.projectRuns?.map(run => (
                <p key={run.projectId} className="mt-1" data-testid="project-run">
                  {run.projectName} · {run.itemsEvaluated} → {run.itemsMatched} · {run.status}
                  {run.mode === 'LIVE' && <> · {run.missionsCreated} gestiones · {run.summary}</>}
                </p>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setLastTraceResult(null)}
              aria-label="Cerrar resumen de simulación"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {banner && (
          <div
            className={`px-4 py-2.5 rounded-[8px] border text-[13.5px] flex items-center justify-between gap-3 ${
              banner.kind === 'ok'
                ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                : banner.kind === 'warn'
                  ? 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]'
                  : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
            }`}
          >
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* CUERPO PRINCIPAL: CANVAS PUNTEADO CENTRAL + CATÁLOGO DERECHO */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Canvas punteado */}
          <div ref={flow} className="xl:col-span-8 destraba-dot-canvas border border-[#E2E0D8] rounded-[12px] p-5 sm:p-8">
            <div className="max-w-[660px] mx-auto">
              {/* 1. TARJETA DE DISPARADOR (CUANDO) */}
              <div data-step={draft.trigger.id} tabIndex={-1} className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)]">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-7 h-7 rounded-[7px] flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: triggerMeta.tone.solidBg }}
                    >
                      <TriggerIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </span>
                    <span className="px-2 py-0.5 rounded-[4px] bg-[#132347] text-white text-[10.5px] font-semibold tracking-wider uppercase">
                      Cuando
                    </span>
                    <span className="text-[13px] font-medium text-[#6B7280] truncate">
                      {triggerSpecByType.get(draft.trigger.type)?.title ||
                        draft.trigger.type}
                    </span>
                  </div>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => browse('triggers')}
                      className="text-[12.5px] font-medium text-[#1C3D8C] hover:underline whitespace-nowrap shrink-0"
                    >
                      Cambiar disparador
                    </button>
                  )}
                </div>

                {renderInlineTokens(
                  triggerSpecByType.get(draft.trigger.type),
                  draft.trigger,
                  (key, val) =>
                    updateDraft((d) => {
                      d.trigger.params[key] = val;
                    }),
                )}

                <StepTraceTray trace={traceByStepId.get(draft.trigger.id)} />
              </div>

              {/* Hilo vertical + separador SI CUMPLE */}
              <div className="flex flex-col items-center">
                <div className="w-px h-4 bg-[#C8C5BA]" />
                <span className="px-3 py-0.5 rounded-full bg-white border border-[#E2E0D8] text-[10.5px] font-semibold tracking-wider uppercase text-[#4B525E]">
                  Si cumple
                </span>
                <div className="w-px h-4 bg-[#C8C5BA]" />
              </div>

              {/* 2. TARJETAS INDIVIDUALES DE CONDICIONES (SIN CAJA CONTENEDORA ANIDADA) */}
              {draft.conditions.length === 0 ? (
                <div className="bg-white/85 border border-dashed border-[#C8C5BA] rounded-[10px] px-4 py-3 text-center text-[13px] text-[#6B7280]">
                  Sin filtros, la regla se aplica a todos los casos.{' '}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => browse('conditions')}
                      className="text-[#1C3D8C] font-medium hover:underline"
                    >
                      Agregar filtro
                    </button>
                  )}
                </div>
              ) : (
                <div>
                  {draft.conditions.map((cond, idx) => {
                    const spec = conditionSpecByType.get(cond.type);
                    const meta = getBlockMeta(cond.type);
                    const CondIcon = meta.Icon;
                    return (
                      <div key={cond.id}>
                        {idx > 0 && (
                          <div className="flex justify-center">
                            <div className="w-px h-4 bg-[#C8C5BA]" />
                          </div>
                        )}
                        <div data-step={cond.id} tabIndex={-1} className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)]">
                          <div className="flex items-center justify-between gap-2 mb-2.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-7 h-7 rounded-[7px] flex items-center justify-center border shrink-0"
                                style={{
                                  backgroundColor: meta.tone.softBg,
                                  borderColor: meta.tone.border,
                                  color: meta.tone.text,
                                }}
                              >
                                <CondIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                              </span>
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EFEDE7] text-[#4B525E] text-[10.5px] font-semibold uppercase tracking-wide">
                                {idx === 0 ? 'Si' : 'Y si'}
                              </span>
                              <span className="text-[13px] font-medium text-[#6B7280] truncate">
                                {spec?.title || cond.type}
                              </span>
                            </div>

                            {canEdit && (
                              <div className="flex items-center gap-0.5 text-[#6B7280] shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() =>
                                    updateDraft((d) => {
                                      d.conditions = moveStep(d.conditions, idx, -1);
                                    })
                                  }
                                  className="p-1 rounded hover:bg-[#F6F5F1] disabled:opacity-30"
                                  title="Subir"
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === draft.conditions.length - 1}
                                  onClick={() =>
                                    updateDraft((d) => {
                                      d.conditions = moveStep(d.conditions, idx, 1);
                                    })
                                  }
                                  className="p-1 rounded hover:bg-[#F6F5F1] disabled:opacity-30"
                                  title="Bajar"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft((d) => {
                                      d.conditions = d.conditions.filter((x) => x.id !== cond.id);
                                    })
                                  }
                                  className="p-1 rounded hover:bg-[#FEF3F2] hover:text-[#B42318]"
                                  title="Quitar condición"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {renderInlineTokens(spec, cond, (key, val) =>
                            updateDraft((d) => {
                              const target = d.conditions.find((x) => x.id === cond.id);
                              if (target) target.params[key] = val;
                            }),
                          )}

                          <StepTraceTray trace={traceByStepId.get(cond.id)} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {canEdit && draft.conditions.length > 0 && (
                <button type="button" className="dx-insert" onClick={() => browse('conditions')}>
                  <Plus size={16} /> Agregar filtro
                </button>
              )}
              {/* Hilo vertical + separador ENTONCES HACER */}
              <div className="flex flex-col items-center">
                <div className="w-px h-4 bg-[#C8C5BA]" />
                <span className="px-3.5 py-0.5 rounded-full bg-[#132347] text-white text-[10.5px] font-semibold tracking-wider uppercase">
                  Entonces hacer
                </span>
                <div className="w-px h-4 bg-[#C8C5BA]" />
              </div>

              {/* 3. TARJETAS INDIVIDUALES DE ACCIONES */}
              <div>
                {draft.actions.map((act, idx) => {
                  const spec = actionSpecByType.get(act.type);
                  const meta = getBlockMeta(act.type);
                  const ActIcon = meta.Icon;
                  return (
                    <div key={act.id}>
                      {idx > 0 && (
                        <div className="flex justify-center">
                          <div className="w-px h-4 bg-[#C8C5BA]" />
                        </div>
                      )}
                      <div data-step={act.id} tabIndex={-1} className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 shadow-[0_1px_2px_rgba(23,25,28,0.04)]">
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-7 h-7 rounded-[7px] flex items-center justify-center text-white shrink-0"
                              style={{ backgroundColor: meta.tone.solidBg }}
                            >
                              <ActIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </span>
                            <span className="text-[12.5px] font-medium text-[#6B7280]">
                              Paso {idx + 1}
                            </span>
                            <span className="text-[13.5px] font-semibold text-[#17191C] truncate">
                              {spec?.title || act.type}
                            </span>
                          </div>

                          {canEdit && (
                            <div className="flex items-center gap-0.5 text-[#6B7280] shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() =>
                                  updateDraft((d) => {
                                    d.actions = moveStep(d.actions, idx, -1);
                                  })
                                }
                                className="p-1 rounded hover:bg-[#F6F5F1] disabled:opacity-30"
                                title="Subir paso"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === draft.actions.length - 1}
                                onClick={() =>
                                  updateDraft((d) => {
                                    d.actions = moveStep(d.actions, idx, 1);
                                  })
                                }
                                className="p-1 rounded hover:bg-[#F6F5F1] disabled:opacity-30"
                                title="Bajar paso"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                              {draft.actions.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft((d) => {
                                      d.actions = d.actions.filter((x) => x.id !== act.id);
                                    })
                                  }
                                  className="p-1 rounded hover:bg-[#FEF3F2] hover:text-[#B42318]"
                                  title="Quitar paso"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {renderInlineTokens(
                          spec,
                          act,
                          (key, val) =>
                            updateDraft((d) => {
                              const target = d.actions.find((x) => x.id === act.id);
                              if (target) target.params[key] = val;
                            }),
                          true,
                        )}

                        <StepTraceTray trace={traceByStepId.get(act.id)} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {canEdit && (
                <button type="button" className="dx-insert" onClick={() => browse('actions')}>
                  <Plus size={16} /> Agregar acción
                </button>
              )}
            </div>
          </div>

          {sideBySide ? (
            <aside className="dx-catalog xl:col-span-4">
              {catalogBody}
            </aside>
          ) : catalogOpen && (
            <WorkspaceDialog className="dx-catalog-sheet" label="Catálogo de bloques" onDismiss={() => setCatalogOpen(false)}>
              <div className="dx-dialog-body dx-catalog">
                <div className="dx-row">
                  <h2>Catálogo de bloques</h2>
                  <button type="button" className="dx-icon" aria-label="Cerrar catálogo" onClick={() => setCatalogOpen(false)}><X size={18} /></button>
                </div>
                {catalogBody}
              </div>
            </WorkspaceDialog>
          )}
        </div>
      </div>
    );
  }

  /* =========================================================================
     VISTA A: GALERÍA DE REGLAS + GESTIONES EN CURSO + PLANTILLAS + HISTORIAL
     ========================================================================= */
  return (
    <div className="space-y-5">
      {/* Encabezado limpio estilo Shortcuts */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h2 className="dx-title">
            Automatizaciones
          </h2>
          <p className="text-[14px] text-[#4B525E] mt-0.5">
            {hubTab === 'demo' ? 'Coordina terreno, bodega, jefatura y proveedor en un ensayo de obra aislado.' :
              'Elige cuándo se activa una regla y qué acciones realiza. Puedes simularla antes de activarla.'}
          </p>
        </div>

        {hubTab !== 'demo' && canEdit && catalog && (
          <div className="flex flex-wrap gap-2 xl:shrink-0 xl:justify-end">
            {projects.some(p => canSchedule(currentUser,p.id)) &&
              <button type="button" onClick={() => setSelection({})}
                className="h-10 px-3 rounded-[6px] border border-[var(--dx-line)] bg-white hover:bg-[var(--dx-soft)] font-semibold inline-flex items-center gap-2">
                <PackageSearch size={16} className="text-[var(--dx-rust)]"/>Coordinar abastecimiento
              </button>}
            <button type="button" onClick={() => setPromptOpen(true)}
              className="h-10 px-3 rounded-[6px] border border-[#C8C5BA] bg-white hover:bg-[#F6F5F1] font-semibold inline-flex items-center gap-2">
              <Sparkles size={16} className="text-[var(--dx-rust)]" />
              Describir regla
            </button>
            <button type="button" onClick={() => openNewRuleEditor()}
              className="h-10 px-3 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white font-medium inline-flex items-center gap-2 transition-colors">
              <Plus size={16} />
              Nueva regla
            </button>
          </div>
        )}
      </div>
      {promptDialog}

      {/* Barra segmentada de pestañas + métricas compactas a la derecha */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="dx-tabs">
          <button
            type="button"
            aria-pressed={hubTab === 'rules'}
            onClick={() => setHubTab('rules')}
            className={`h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors ${
              hubTab === 'rules'
                ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(23,25,28,0.06)]'
                : 'text-[#4B525E] hover:text-[#17191C]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
            Mis reglas ({rules.length})
          </button>

          {allowDemo && <button type="button" aria-pressed={hubTab === 'demo'} onClick={() => setHubTab('demo')}
            className={'h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 ' +
              (hubTab === 'demo' ? 'bg-white' : 'text-[#4B525E]')}>
            <FlaskConical size={15}/>Demo en vivo
          </button>}

          {!!projects.length && <button type="button" aria-pressed={hubTab === 'supply'} onClick={() => setHubTab('supply')}
            className={'h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 ' +
              (hubTab === 'supply' ? 'bg-white' : 'text-[#4B525E]')}>
            <PackageSearch size={15}/>Seguimiento de obra
          </button>}

          <button
            type="button"
            aria-pressed={hubTab === 'missions'}
            onClick={() => setHubTab('missions')}
            className={`h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors ${
              hubTab === 'missions'
                ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(23,25,28,0.06)]'
                : 'text-[#4B525E] hover:text-[#17191C]'
            }`}
          >
            <PhoneCall className="w-3.5 h-3.5" strokeWidth={1.75} />
            Gestiones en curso ({missions.length})
            {stats.inFlightMissions > 0 && (
              <span className="w-2 h-2 rounded-full bg-[#B84A0E]" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={hubTab === 'templates'}
            onClick={() => setHubTab('templates')}
            className={`h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors ${
              hubTab === 'templates'
                ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(23,25,28,0.06)]'
                : 'text-[#4B525E] hover:text-[#17191C]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            Plantillas ({catalog?.templates.length || 0})
          </button>

          <button
            type="button"
            aria-pressed={hubTab === 'runs'}
            onClick={() => setHubTab('runs')}
            className={`h-8 px-3 rounded-[6px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors ${
              hubTab === 'runs'
                ? 'bg-white text-[#17191C] shadow-[0_1px_2px_rgba(23,25,28,0.06)]'
                : 'text-[#4B525E] hover:text-[#17191C]'
            }`}
          >
            <History className="w-3.5 h-3.5" strokeWidth={1.75} />
            Historial ({runs.length})
          </button>
        </div>

        {hubTab !== 'demo' && <div className="flex flex-wrap items-center gap-4 text-[13px] text-[#4B525E]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#157347]" />
            <strong className="font-numeric text-[#17191C]">{stats.activeRules}</strong>{' '}
            {stats.activeRules === 1 ? 'activa' : 'activas'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#6B7280]" strokeWidth={1.75} />
            <strong className="font-numeric text-[#17191C]">{stats.totalExecutions}</strong>{' '}
            {stats.totalExecutions === 1 ? 'ejecución' : 'ejecuciones'}
          </span>
          {stats.achievedMissions > 0 && (
            <span className="inline-flex items-center gap-1.5 text-[#157347]">
              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              <strong className="font-numeric">{stats.achievedMissions}</strong>{' '}
              {stats.achievedMissions === 1 ? 'lograda' : 'logradas'}
            </span>
          )}
        </div>}
      </div>

      {hubTab === 'demo' && <LiveDemo key={currentUser.id}/>}
      {hubTab !== 'demo' && banner && (
        <div
          className={`px-4 py-3 rounded-[8px] border text-[13.5px] flex items-center justify-between gap-3 ${
            banner.kind === 'ok'
              ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
              : banner.kind === 'warn'
                ? 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]'
                : 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {hubTab === 'supply' && activeSite && <>
        <label className="block text-[13px] font-semibold">Obra en seguimiento
          <select value={activeSite.id} onChange={e => setScope(e.target.value)}
            className="mt-1 block w-full max-w-md min-h-11 border border-[var(--dx-line)] bg-white px-3 text-sm">
            {projects.map(p => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
          </select>
        </label>
        <SupplyTracking key={activeSite.id} data={supply} user={currentUser} onPaused={syncSupplyRule}/>
      </>}

      {/* TAB 1: GRILLA DE TARJETAS ESTILO MACOS SHORTCUTS */}
      {hubTab === 'rules' && (
        <div className="dx-rules">
          {rules.map((r) => {
            const { tone, Icon } = getRuleTheme(r);
            const editable = r.continuous ? canManageSupply(currentUser,r) : canWrite(r.projectId);
            const triggerSummary = summarizeTrigger(r.trigger, catalog);
            return (
              <div
                key={r.id}
                onClick={() => openRuleEditor(r, false)}
                className="dx-rule"
              >
                <div className="dx-rule-main">
                  {/* Fila superior: Ícono de categoría + Play rápido + Switch */}
                  <div className="dx-rule-controls">
                    <span
                      className="dx-avatar dx-rule-icon"
                    >
                      <Icon className="w-5 h-5" strokeWidth={1.75} />
                    </span>

                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        title="Simular flujo"
                        disabled={r.continuous && !editable}
                        onClick={(e) => {
                          e.stopPropagation();
                          openRuleEditor(r, true);
                        }}
                        className="w-8 h-8 rounded-full bg-[#F6F5F1] hover:bg-[#EBF0FA] border border-[#E2E0D8] text-[#4B525E] hover:text-[#1C3D8C] inline-flex items-center justify-center transition-colors"
                      >
                        <Play className="w-3.5 h-3.5 ml-0.5" strokeWidth={2} />
                      </button>

                      <ToggleSwitch
                        checked={r.enabled}
                        disabled={!editable || busyAction}
                        ariaLabel={`Activar o pausar ${r.name}`}
                        onChange={() => void handleToggleRuleInGallery(r)}
                      />
                    </div>
                  </div>

                  {/* Título + subtítulo de disparador */}
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-[#17191C] leading-snug">
                      {r.name}
                    </h3>
                    {r.continuous && <p className="mt-1 text-[13px] font-medium text-[var(--dx-rust)]">
                      Seguimiento continuo · Cada minuto en horario laboral
                    </p>}
                    <p className="text-[13px] text-[#6B7280] mt-1 line-clamp-2 leading-relaxed">
                      {triggerSummary}
                    </p>
                  </div>

                  {/* Chips de estructura: 1 disparador · N filtros · M acciones */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span
                      className="px-2 py-0.5 rounded-[5px] text-[11.5px] font-semibold border"
                      style={{
                        backgroundColor: tone.softBg,
                        color: tone.text,
                        borderColor: tone.border,
                      }}
                    >
                      1 disparador
                    </span>
                    {r.conditions.length > 0 && (
                      <span className="px-2 py-0.5 rounded-[5px] bg-[#F6F5F1] border border-[#E2E0D8] text-[#4B525E] text-[11.5px] font-medium">
                        {r.conditions.length} {r.conditions.length === 1 ? 'filtro' : 'filtros'}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-[5px] bg-[#F6F5F1] border border-[#E2E0D8] text-[#4B525E] text-[11.5px] font-medium">
                      {r.actions.length} {r.actions.length === 1 ? 'acción' : 'acciones'}
                    </span>
                  </div>
                </div>

                {/* Pie de tarjeta */}
                <div className="dx-rule-footer">
                  <span className="text-[#6B7280] truncate">
                    {!r.enabled ? 'Pausada' : r.runCount > 0
                      ? `${r.runCount} ${r.runCount === 1 ? 'ejecución' : 'ejecuciones'}`
                      : r.respectWorkingHours
                        ? 'Listo · Horario laboral'
                        : 'Listo · Activa 24/7'}
                  </span>
                  <button type="button" className="font-semibold text-[#17191C] inline-flex items-center gap-1 shrink-0 min-h-11"
                    aria-label={(editable ? 'Editar flujo de ' : 'Ver flujo de ') + r.name}>
                    {editable ? 'Editar flujo' : 'Ver flujo'}
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Tarjeta punteada "+ Crear nueva regla" */}
          {canEdit && (
            <button
              type="button"
              onClick={() => openNewRuleEditor(undefined)}
              className="dx-add-rule"
            >
              <span className="w-10 h-10 rounded-[8px] border border-[#E2E0D8] bg-white text-[#4B525E] inline-flex items-center justify-center">
                <Plus className="w-5 h-5" strokeWidth={1.75} />
              </span>
              <div className="text-[15px] font-semibold text-[#17191C]">Crear nueva regla</div>
              <p className="text-[12.5px] text-[#6B7280] max-w-[220px]">
                Combina disparadores, filtros y escaleras de contacto en segundos
              </p>
            </button>
          )}
        </div>
      )}

      {/* TAB 2: GESTIONES EN CURSO */}
      {hubTab === 'missions' && (
        <div className="space-y-3.5">
          {missions.length === 0 ? (
            <div className="bg-white border border-[#E2E0D8] rounded-[10px] p-10 text-center space-y-2">
              <PhoneCall className="w-8 h-8 text-[#6B7280] mx-auto" strokeWidth={1.5} />
              <div className="text-[15px] font-medium text-[#17191C]">
                Aún no hay gestiones autónomas iniciadas
              </div>
              <p className="text-[13.5px] text-[#4B525E] max-w-md mx-auto">
                Abre una regla en <strong>Mis reglas</strong> y presiona <strong>Ejecutar</strong>{' '}
                para iniciar la escalera de contacto con el proveedor o responsable.
              </p>
            </div>
          ) : (
            missions.map((m) => {
              const st = MISSION_STATUS_STYLE[m.status] || MISSION_STATUS_STYLE.IN_PROGRESS;
              const pending = pendingMessage(m);
              const isOpen = m.status === 'WAITING_REPLY' && !pending && !isContinuous(m);
              return (
                <div
                  key={m.id}
                  className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="px-2 py-0.5 rounded-[4px] text-[11.5px] font-semibold border"
                          style={{
                            color: st.color,
                            backgroundColor: st.bg,
                            borderColor: st.border,
                          }}
                        >
                          {m.simulated && 'Simulación · '}{pending ?? st.label}
                        </span>
                        <span className="text-[15px] font-semibold text-[#17191C]">
                          {m.entityTitle}
                        </span>
                        {m.projectName && (
                          <span className="text-[12.5px] text-[#6B7280]">· {m.projectName}</span>
                        )}
                      </div>

                      <div className="text-[13.5px] text-[#17191C]">
                        Contacto: <strong>{m.targetName}</strong>{' '}
                        <span className="text-[#4B525E]">({m.targetRoleOrType})</span>
                        {m.targetPhone && (
                          <span className="font-numeric text-[12.5px] text-[#6B7280] ml-2">
                            {isContinuous(m) ? maskPhone(m.targetPhone) : m.targetPhone}
                          </span>
                        )}
                        {m.targetEmail && (
                          <span className="font-numeric text-[12.5px] text-[#6B7280] ml-2">
                            {m.targetEmail}
                          </span>
                        )}
                      </div>

                      <p className="text-[13px] text-[#4B525E] max-w-3xl">
                        Objetivo: {m.objectivePrompt}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isOpen && canWrite(m.projectId) && (
                        <>
                          {m.simulated && <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void handleAdvanceMission(m.id, 'SIMULATE_CONTACT_REPLY')
                            }
                            className="h-9 px-3 rounded-[6px] bg-[#EDF7F1] hover:bg-[#DCF1E4] border border-[#B7E1C8] text-[#157347] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                            Simular que responde
                          </button>}
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void handleAdvanceMission(m.id, 'NO_ANSWER_NEXT_CHANNEL')
                            }
                            className="h-9 px-3 rounded-[6px] bg-[#FDF3EC] hover:bg-[#FCE6D6] border border-[#F5CBB0] text-[#B84A0E] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <SkipForward className="w-3.5 h-3.5" strokeWidth={1.75} />
                            No contesta → Siguiente canal
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => { setCustomReplyDraft(''); setSelectedMission(m); }}
                        className="h-9 px-3.5 rounded-[6px] bg-white border border-[#C8C5BA] hover:border-[#1C3D8C] text-[#17191C] text-[13px] font-medium whitespace-nowrap"
                      >
                        Ver detalle ({m.attempts.length})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {m.channelLadder.map((ch, idx) => {
                      const label =
                        ALL_LADDER_CHANNELS.find((x) => x.value === ch)?.label || ch;
                      const isCurrent = idx === m.currentStepIndex && isOpen;
                      const isDoneStep = m.status === 'ACHIEVED' && idx === m.currentStepIndex;
                      const isPastFailed = idx < m.currentStepIndex;

                      return (
                        <div key={`${ch}-${idx}`} className="inline-flex items-center gap-2">
                          <span
                            className={`px-2.5 py-1 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                              isDoneStep
                                ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                                : isCurrent
                                  ? 'bg-[#EBF0FA] border-[#1C3D8C] text-[#1C3D8C] font-semibold'
                                  : isPastFailed
                                    ? 'bg-[#F6F5F1] border-[#C8C5BA] text-[#6B7280]'
                                    : 'bg-white border-[#E2E0D8] text-[#6B7280]'
                            }`}
                          >
                            <ChannelIcon channel={ch} className="w-3.5 h-3.5" />
                            <span>
                              {idx + 1}. {label}
                            </span>
                            {isPastFailed && (
                              <span className="text-[10.5px] text-[#B84A0E]">(sin resp.)</span>
                            )}
                            {isDoneStep && (
                              <span className="text-[10.5px] text-[#157347]">(logrado)</span>
                            )}
                          </span>
                          {idx < m.channelLadder.length - 1 && (
                            <ArrowRight className="w-3.5 h-3.5 text-[#C8C5BA]" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {m.attempts.filter(a => a.status.startsWith('REPORT_')).map(a => (
                    <p key={a.id} className="text-[13px] font-medium">{attemptText(a)}</p>
                  ))}
                  {m.outcomeSummary && (
                    <div
                      className={`rounded-[6px] px-3 py-2 text-[13px] border ${
                        m.status === 'ACHIEVED'
                          ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                          : 'bg-[#F6F5F1] border-[#E2E0D8] text-[#17191C]'
                      }`}
                    >
                      <strong>Resultado:</strong> {m.outcomeSummary}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: PLANTILLAS LISTAS PARA USAR */}
      {hubTab === 'templates' && catalog && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {catalog.templates.map((tpl) => {
            const { tone, Icon } = getRuleTheme(tpl);
            return (
              <div
                key={tpl.key}
                className="bg-white border border-[#E2E0D8] rounded-[10px] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="w-10 h-10 rounded-[9px] flex items-center justify-center text-white"
                      style={{ backgroundColor: tone.solidBg }}
                    >
                      <Icon className="w-5 h-5" strokeWidth={1.75} />
                    </span>
                    <span className="text-[11.5px] font-medium text-[#6B7280]">
                      {tpl.categoryLabel}
                    </span>
                  </div>
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-[#17191C] leading-snug">
                      {tpl.name}
                    </h3>
                    <p className="text-[13px] text-[#4B525E] mt-1 leading-relaxed">
                      {tpl.description}
                    </p>
                  </div>
                </div>

                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openNewRuleEditor(tpl)}
                    className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] hover:bg-[#153070] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    Usar plantilla
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 4: HISTORIAL */}
      {hubTab === 'runs' && (
        <div className="bg-white border border-[#E2E0D8] rounded-[10px] overflow-x-auto">
          {runs.length === 0 ? (
            <div className="p-8 text-center text-[14px] text-[#4B525E]">
              Aún no se registran simulaciones ni ejecuciones.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b border-[#E2E0D8] bg-[#F6F5F1] text-[12.5px] text-[#4B525E]">
                  <th className="py-3 px-4 font-medium">Fecha y hora</th>
                  <th className="py-3 px-4 font-medium">Regla y obra</th>
                  <th className="py-3 px-4 font-medium">Modo</th>
                  <th className="py-3 px-4 font-medium">Evaluados → Coinciden</th>
                  <th className="py-3 px-4 font-medium">Resumen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E0D8]">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4 font-numeric text-[12.5px] text-[#4B525E] whitespace-nowrap">
                      {new Date(r.createdAt).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}
                    </td>
                    <td className="py-3 px-4 font-medium text-[#17191C]">{r.ruleName}<br />{r.projectName || 'Sin obra'} · {r.status}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-medium border whitespace-nowrap ${
                          r.mode === 'LIVE'
                            ? 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]'
                            : 'bg-[#EBF0FA] border-[#C5D4F2] text-[#1C3D8C]'
                        }`}
                      >
                        {r.mode !== 'LIVE' ? 'Simulación' : r.triggerSource === 'SCHEDULED'
                          ? 'Seguimiento continuo' : r.triggerSource === 'EVENT' ? 'Por evento' : 'Manual'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-numeric font-semibold text-[#17191C] whitespace-nowrap">
                      {r.itemsEvaluated} → {r.itemsMatched}
                    </td>
                    <td className="py-3 px-4 text-[#4B525E]">{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* DRAWER DE EVIDENCIA Y CONTROL DE GESTIÓN AGÉNTICA */}
      {selectedMission && (
        <WorkspaceDialog className="dx-mission" label="Detalle de gestión" onDismiss={() => setSelectedMission(null)}>
          <div className="flex flex-col">
            <div className="px-6 py-4 border-b border-[#E2E0D8] flex items-center justify-between sticky top-0 bg-white z-10">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#6B7280]">
                  {selectedMission.ruleName}
                </div>
                <h3 className="text-[17px] font-semibold text-[#17191C] truncate">
                  {selectedMission.entityTitle}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Cerrar detalle"
                onClick={() => setSelectedMission(null)}
                className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#F6F5F1]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 flex-1">
              <div className="rounded-[8px] bg-[#F6F5F1] border border-[#E2E0D8] p-4 space-y-2 text-[13.5px]">
                <div>
                  <span className="text-[#6B7280]">Contacto:</span>{' '}
                  <strong className="text-[#17191C]">{selectedMission.targetName}</strong> (
                  {selectedMission.targetRoleOrType})
                </div>
                <div className="font-numeric text-[12.5px] text-[#4B525E] flex flex-wrap gap-3">
                  {selectedMission.targetPhone && <span>Tel: {isContinuous(selectedMission)
                    ? maskPhone(selectedMission.targetPhone) : selectedMission.targetPhone}</span>}
                  {selectedMission.targetEmail && (
                    <span>Correo: {selectedMission.targetEmail}</span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> Espera: {selectedMission.slaMinutes} min
                  </span>
                </div>
                <div className="pt-1 border-t border-[#E2E0D8] text-[#17191C]">
                  <strong>Objetivo encargado:</strong> {selectedMission.objectivePrompt}
                </div>
              </div>

              {selectedMission.extractedData &&
                Object.keys(selectedMission.extractedData).length > 0 && (
                  <div className="rounded-[8px] bg-[#EDF7F1] border border-[#B7E1C8] p-4 space-y-2">
                    <div className="text-[13px] font-semibold text-[#157347] flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                      {selectedMission.simulated ? 'Datos de la simulación' : 'Datos de la respuesta'}
                    </div>
                    <dl className="grid grid-cols-1 gap-1.5 text-[13px]">
                      {Object.entries(selectedMission.extractedData).map(([k, v]) => (
                        <div
                          key={k}
                          className="flex justify-between gap-3 bg-white/80 px-2.5 py-1.5 rounded-[4px]"
                        >
                          <dt className="font-medium text-[#4B525E]">{k.replace(/_/g, ' ')}</dt>
                          <dd className="font-semibold text-[#17191C] text-right">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

              {pendingMessage(selectedMission) && <p role="status">{pendingMessage(selectedMission)}</p>}
              {selectedMission.status === 'WAITING_REPLY' && !isContinuous(selectedMission) && canWrite(selectedMission.projectId) && (
                  <div className="rounded-[8px] border border-[#C5D4F2] bg-[#EBF0FA]/45 p-4 space-y-3">
                    <div className="text-[13px] font-semibold text-[#1C3D8C]">
                      {selectedMission.simulated ? 'Seguimiento de la simulación' : 'Seguimiento de la gestión'}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleAdvanceMission(selectedMission.id, 'CANCEL')}
                        className="h-9 px-3 rounded-md bg-white border text-[12.5px]"
                      >
                        Cancelar gestión
                      </button>
                      <button
                        type="button"
                        disabled={busyAction || selectedMission.attempts.at(-1)?.status === 'PENDING'}
                        onClick={() =>
                          void handleAdvanceMission(selectedMission.id, 'NO_ANSWER_NEXT_CHANNEL')
                        }
                        className="h-9 px-3 rounded-[6px] bg-[#FDF3EC] hover:bg-[#FCE6D6] border border-[#F5CBB0] text-[#B84A0E] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                        No contesta → Siguiente canal
                      </button>

                      {selectedMission.simulated && <button
                        type="button"
                        disabled={busyAction}
                        onClick={() =>
                          void handleAdvanceMission(selectedMission.id, 'SIMULATE_CONTACT_REPLY')
                        }
                        className="h-9 px-3 rounded-[6px] bg-[#157347] hover:bg-[#115E3A] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Simular respuesta automática
                      </button>}
                    </div>

                    {selectedMission.simulated && <div className="space-y-1.5 pt-1">
                      <label className="block text-[12px] font-medium text-[#4B525E]">
                        O escribe qué responde el contacto en este canal:
                      </label>
                      <div className="flex gap-2">
                        <input
                          value={customReplyDraft}
                          onChange={(e) => setCustomReplyDraft(e.target.value)}
                          placeholder="Ej. Mañana a las 08:30 salen 2.200 kg en camión..."
                          className="flex-1 h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
                        />
                        <button
                          type="button"
                          disabled={busyAction || !customReplyDraft.trim()}
                          onClick={() =>
                            void handleAdvanceMission(
                              selectedMission.id,
                              'SIMULATE_CONTACT_REPLY',
                              customReplyDraft,
                            )
                          }
                          className="h-9 px-3.5 rounded-[6px] bg-[#1C3D8C] text-white text-[12.5px] font-medium disabled:opacity-45 whitespace-nowrap"
                        >
                          Evaluar
                        </button>
                      </div>
                    </div>}
                  </div>
                )}

              <div className="space-y-3">
                <div className="text-[13px] font-semibold text-[#17191C]">
                  Historial paso a paso por canal ({selectedMission.attempts.length})
                </div>

                {selectedMission.attempts.map((att, idx) => (
                  <div
                    key={att.id}
                    className="rounded-[8px] border border-[#E2E0D8] bg-white p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#17191C]">
                        <ChannelIcon channel={att.channel} className="w-4 h-4 text-[#1C3D8C]" />
                        <span>
                          {!att.status.startsWith('REPORT_') && 'Intento ' + (idx + 1) + ' · '}{attemptText(att)}
                        </span>
                      </div>
                      <span className="font-numeric text-[11.5px] text-[#6B7280]">
                        {new Date(att.createdAt).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    <div className="text-[12px] text-[#6B7280] font-numeric">
                      Destinatario: {isContinuous(selectedMission) || att.status.startsWith('REPORT_')
                        ? maskPhone(att.recipient) || 'Interno' : att.recipient}
                    </div>

                    {att.responseSummary && (
                      <div className="text-[13px] text-[#17191C] bg-[#F6F5F1] rounded-[5px] px-2.5 py-1.5">
                        {att.responseSummary}
                      </div>
                    )}

                    {!att.status.startsWith('REPORT_') && att.transcript && att.transcript.length > 0 && (
                      <div className="space-y-1.5 pt-1 border-t border-[#E2E0D8]">
                        {att.transcript.map((turn, tIdx) => (
                          <div
                            key={tIdx}
                            className={`rounded-[6px] px-3 py-2 text-[12.5px] whitespace-pre-wrap ${
                              turn.role === 'assistant'
                                ? 'bg-[#EBF0FA] text-[#17191C]'
                                : 'bg-[#EDF7F1] text-[#17191C]'
                            }`}
                          >
                            <div className="text-[11px] font-semibold text-[#4B525E] mb-0.5">
                              {turn.role === 'assistant' ? 'Destraba' : selectedMission.targetName}
                            </div>
                            {turn.text}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </WorkspaceDialog>
      )}
    </div>
  );
}
