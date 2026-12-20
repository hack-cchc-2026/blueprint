import { DEFAULT_WORKING_HOURS, PROJECT_ROLE_LABELS, type WorkingHoursPolicy } from '../index';
import {
  AUTOMATION_ACTIONS,
  AUTOMATION_CONDITIONS,
  AUTOMATION_TRIGGERS,
} from './catalog';
import {
  CONTACT_TYPE_LABELS,
  MISSION_CHANNEL_LABELS,
  type AutomationActionStep,
  type AutomationConditionStep,
  type AutomationRuleDefinition,
  type ContactType,
  type MissionChannel,
  type PipelineEvaluationResult,
  type SiteWorkingItem,
  type StepExecutionTrace,
  type TraceSampleItem,
} from './types';

const WEEKDAY_MAP: Record<string, WorkingHoursPolicy['days'][number]> = {
  Mon: 'MON',
  Tue: 'TUE',
  Wed: 'WED',
  Thu: 'THU',
  Fri: 'FRI',
  Sat: 'SAT',
  Sun: 'SUN',
};

const DAY_LABEL_ES: Record<WorkingHoursPolicy['days'][number], string> = {
  MON: 'Lun',
  TUE: 'Mar',
  WED: 'Mié',
  THU: 'Jue',
  FRI: 'Vie',
  SAT: 'Sáb',
  SUN: 'Dom',
};

function formatDaysEs(days: WorkingHoursPolicy['days']): string {
  if (
    days.length === 5 &&
    days[0] === 'MON' &&
    days[1] === 'TUE' &&
    days[2] === 'WED' &&
    days[3] === 'THU' &&
    days[4] === 'FRI'
  ) {
    return 'Lun–Vie';
  }
  return days.map((d) => DAY_LABEL_ES[d] || d).join(', ');
}

function truncateClean(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function normalizeSearch(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((v) => Number(v) || 0);
  return h * 60 + m;
}

export function evaluateWorkingHoursWindow(
  referenceDate: Date,
  rawPolicy?: Partial<WorkingHoursPolicy> | null,
): {
  withinWindow: boolean;
  localDate: string;
  localTime: string;
  localDay: string;
  reason: string;
} {
  const policy: WorkingHoursPolicy = {
    timezone: rawPolicy?.timezone || DEFAULT_WORKING_HOURS.timezone,
    days:
      Array.isArray(rawPolicy?.days) && rawPolicy.days.length > 0
        ? rawPolicy.days
        : DEFAULT_WORKING_HOURS.days,
    start: rawPolicy?.start || DEFAULT_WORKING_HOURS.start,
    end: rawPolicy?.end || DEFAULT_WORKING_HOURS.end,
    holidays: Array.isArray(rawPolicy?.holidays) ? rawPolicy.holidays : [],
  };

  let weekdayShort = 'Mon';
  let localDate = referenceDate.toISOString().slice(0, 10);
  let localTime = '09:00';

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: policy.timezone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(referenceDate);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
    weekdayShort = get('weekday') || 'Mon';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hour = get('hour') === '24' ? '00' : get('hour');
    const minute = get('minute');
    if (year && month && day) localDate = `${year}-${month}-${day}`;
    if (hour && minute) localTime = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  } catch {
    return { withinWindow: false, localDate, localTime: '', localDay: '',
      reason: 'Zona horaria de obra no válida. Revisa la configuración.' };
  }

  const localDay = WEEKDAY_MAP[weekdayShort] || 'MON';
  const nowMin = toMinutes(localTime);
  const startMin = toMinutes(policy.start);
  const endMin = toMinutes(policy.end);
  // A Monday 22:00–06:00 shift includes early Tuesday, not early Monday.
  const afterMidnight = startMin > endMin && nowMin <= endMin;
  const shiftDate = afterMidnight
    ? new Date(Date.parse(localDate) - 86_400_000).toISOString().slice(0, 10)
    : localDate;
  const days = Object.values(WEEKDAY_MAP);
  const shiftDay = afterMidnight ? days[(days.indexOf(localDay) + 6) % 7] : localDay;

  if (policy.holidays.includes(localDate) || policy.holidays.includes(shiftDate)) {
    return {
      withinWindow: false,
      localDate,
      localTime,
      localDay,
      reason: `Feriado configurado en obra (${localDate}). Se pospone al siguiente día hábil a las ${policy.start}.`,
    };
  }

  if (!policy.days.includes(shiftDay)) {
    return {
      withinWindow: false,
      localDate,
      localTime,
      localDay,
      reason: `Fuera de días hábiles (${DAY_LABEL_ES[localDay] || localDay} ${localTime}). Horario de obra: ${formatDaysEs(policy.days)} ${policy.start}–${policy.end}.`,
    };
  }

  const within =
    startMin <= endMin
      ? nowMin >= startMin && nowMin <= endMin
      : nowMin >= startMin || nowMin <= endMin;

  if (!within) {
    return {
      withinWindow: false,
      localDate,
      localTime,
      localDay,
      reason: `Fuera de horario laboral (${DAY_LABEL_ES[localDay] || localDay} ${localTime}). Mensajes y llamadas se envían entre ${policy.start} y ${policy.end}.`,
    };
  }

  return {
    withinWindow: true,
    localDate,
    localTime,
    localDay,
    reason: `Dentro de horario laboral (${DAY_LABEL_ES[localDay] || localDay} ${localTime}, ventana ${policy.start}–${policy.end}).`,
  };
}

export function interpolateTemplate(template: string, item: SiteWorkingItem): string {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = item.vars[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val);
    }
    return 'por confirmar';
  });
}

function toSample(items: SiteWorkingItem[], limit = 4): TraceSampleItem[] {
  return items.slice(0, limit).map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    badge:
      item.amountClp != null
        ? `$${BigInt(item.amountClp).toLocaleString('es-CL')}`
        : item.poNumber || item.wbsCode || undefined,
  }));
}

export function filterTriggerCandidates(
  items: SiteWorkingItem[],
  rule: AutomationRuleDefinition,
): { matched: SiteWorkingItem[]; detail: string } {
  const { type, params } = rule.trigger;

  switch (type) {
    case 'PO_DELAYED_OR_NO_DISPATCH': {
      const minDelay = Math.max(0, Number(params.minDelayDays ?? 0) || 0);
      const matched = items.filter(
        (i) =>
          i.entityType === 'PURCHASE_ORDER' &&
          (i.poDispatchRequested === false || (i.poDelayDays > 0 && i.poDelayDays >= minDelay)),
      );
      return {
        matched,
        detail: `${matched.length} de ${items.length} órdenes abiertas cumplen criterio (sin despacho o atraso ≥ ${minDelay} días).`,
      };
    }
    case 'WEEKLY_PLAN_SHORTAGE': {
      const minQty = Math.max(0, Number(params.minShortageQty ?? 1) || 0);
      const matched = items.filter(
        (i) =>
          (i.entityType === 'STOCK_SHORTAGE' ||
            (i.entityType === 'CONSTRAINT' && i.shortageQty > 0)) &&
          i.shortageQty >= minQty,
      );
      return {
        matched,
        detail: `${matched.length} partidas presentan faltante ≥ ${minQty} unidades frente a bodega.`,
      };
    }
    case 'INBOUND_FIELD_REPORT': {
      const channelFilter = String(params.channelFilter || 'ANY');
      const matched = items.filter((i) => {
        if (i.entityType !== 'SITE_EVENT') return false;
        if (channelFilter === 'ANY') return true;
        const ch = String(i.vars.canal || '').toUpperCase();
        if (channelFilter === 'WHATSAPP') return ch.includes('WHATSAPP');
        return ch === channelFilter;
      });
      return {
        matched,
        detail: `${matched.length} avisos de terreno encontrados (${channelFilter === 'ANY' ? 'todos los canales' : channelFilter}).`,
      };
    }
    case 'OPEN_SCHEDULE_CONSTRAINT': {
      const matched = items.filter((i) => i.entityType === 'CONSTRAINT');
      return {
        matched,
        detail: `${matched.length} trabas abiertas activas en cronograma.`,
      };
    }
    case 'BUDGET_THRESHOLD_EXCEEDED': {
      const minPct = Math.max(0, Number(params.minUsagePct ?? 85) || 85);
      const matched = items.filter(
        (i) => i.entityType === 'BUDGET_ACCOUNT' && i.budgetUsagePct >= minPct,
      );
      return {
        matched,
        detail: `${matched.length} cuentas presupuestarias superan el ${minPct}% utilizado.`,
      };
    }
    case 'ACTION_ITEM_OVERDUE': {
      const minHours = Math.max(0, Number(params.minOverdueHours ?? 0) || 0);
      const matched = items.filter(
        (i) => i.entityType === 'ACTION_ITEM' && i.overdueHours >= minHours,
      );
      return {
        matched,
        detail: `${matched.length} tareas abiertas superan ${minHours} horas sin cierre.`,
      };
    }
    default:
      return { matched: items, detail: `${items.length} registros evaluados.` };
  }
}

export function evaluateConditionStep(
  items: SiteWorkingItem[],
  step: AutomationConditionStep,
): { matched: SiteWorkingItem[]; detail: string } {
  const { type, params } = step;

  switch (type) {
    case 'MATERIAL_CONTAINS': {
      const kw = normalizeSearch(params.keyword);
      if (!kw) {
        return { matched: items, detail: 'Sin filtro de texto (pasan todos).' };
      }
      const matched = items.filter((i) => {
        const haystack = normalizeSearch(
          `${i.title} ${i.subtitle} ${i.materialName || ''} ${i.supplierName || ''} ${i.poNumber || ''}`,
        );
        return haystack.includes(kw);
      });
      return {
        matched,
        detail: `Filtro por texto "${params.keyword}": ${matched.length} de ${items.length} coinciden.`,
      };
    }
    case 'PO_WITHOUT_DISPATCH': {
      const mode = String(params.mode || 'NO_DISPATCH_OR_LATE');
      const matched = items.filter((i) => {
        if (mode === 'NO_DISPATCH_REQUESTED') return i.poDispatchRequested === false;
        if (mode === 'PAST_PROMISED_DATE') return i.poDelayDays > 0;
        return i.poDispatchRequested === false || i.poDelayDays > 0;
      });
      return {
        matched,
        detail: `${matched.length} de ${items.length} tienen despacho pendiente o fecha vencida.`,
      };
    }
    case 'IS_CRITICAL_PATH': {
      const wantCritical = String(params.mustBeCritical ?? 'true') !== 'false';
      const matched = items.filter((i) => i.isCriticalPath === wantCritical);
      return {
        matched,
        detail: `${matched.length} de ${items.length} ${wantCritical ? 'están en ruta crítica' : 'tienen holgura'}.`,
      };
    }
    case 'MIN_FINANCIAL_IMPACT_CLP': {
      const raw = String(params.minAmountClp ?? 0).trim();
      if (!/^\d+$/.test(raw)) return { matched: [], detail: 'El umbral debe ser un monto entero en CLP.' };
      const minClp = BigInt(raw);
      const matched = items.filter(i => i.amountClp != null && BigInt(i.amountClp) >= minClp);
      return {
        matched,
        detail: `${matched.length} de ${items.length} alcanzan $${minClp.toLocaleString('es-CL')} CLP. Se excluyen montos sin cálculo.`,
      };
    }
    case 'MIN_SLIP_DAYS': {
      const minDays = Math.max(0, Number(params.minDays ?? 1));
      const matched = items.filter((i) => i.slipDays != null && i.slipDays >= minDays);
      return {
        matched,
        detail: `${matched.length} de ${items.length} proyectan ≥ ${minDays} días de atraso.`,
      };
    }
    case 'CATEGORY_4M_IS': {
      const cat = String(params.category4m || 'MATERIALES');
      const matched = items.filter((i) => i.category4m === cat);
      return {
        matched,
        detail: `${matched.length} de ${items.length} pertenecen a ${cat}.`,
      };
    }
    case 'IS_HSE_CRITICAL': {
      const wantHse = String(params.mustBeHse ?? 'true') !== 'false';
      const matched = items.filter((i) => i.isHseCritical === wantHse);
      return {
        matched,
        detail: `${matched.length} de ${items.length} ${wantHse ? 'presentan riesgo crítico de seguridad' : 'son operativos sin riesgo vital'}.`,
      };
    }
    default:
      return { matched: items, detail: `${items.length} registros continúan.` };
  }
}

export function previewActionStep(items: SiteWorkingItem[], step: AutomationActionStep): string[] {
  const { type, params } = step;
  return items.slice(0, 3).map((item) => {
    switch (type) {
      case 'AGENTIC_CONTACT_MISSION': {
        const ladderRaw = Array.isArray(params.channelLadder)
          ? (params.channelLadder as MissionChannel[])
          : (['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'] as MissionChannel[]);
        const ladderText = ladderRaw.map((c) => MISSION_CHANNEL_LABELS[c] || c).join(' → ');
        const who =
          item.matchedContactName ||
          (params.targetMode === 'PROJECT_ROLE'
            ? PROJECT_ROLE_LABELS[params.projectRole as keyof typeof PROJECT_ROLE_LABELS] ||
              String(params.projectRole)
            : CONTACT_TYPE_LABELS[params.contactType as ContactType] || 'Contacto asignado');
        const goal = interpolateTemplate(String(params.objectiveTemplate || ''), item);
        return `Contacto: ${who} · Escalera (${params.slaMinutes ?? 30} min): ${ladderText} · Objetivo: "${truncateClean(goal, 190)}"`;
      }
      case 'NOTIFY_INTERNAL_ROLE': {
        const roleLabel = item.matchedContactName ||
          PROJECT_ROLE_LABELS[params.projectRole as keyof typeof PROJECT_ROLE_LABELS] ||
          String(params.projectRole || 'Jefe de Obra');
        const ch = params.channel === 'CALL' ? 'Llamada' : 'WhatsApp';
        const msg = interpolateTemplate(String(params.messageTemplate || ''), item);
        return `${ch} a ${roleLabel}: "${truncateClean(msg, 170)}"`;
      }
      case 'CREATE_ACTION_ITEM': {
        const title = interpolateTemplate(String(params.titleTemplate || ''), item);
        return `Tarea para ${params.ownerRole || 'Adquisiciones'} (+${params.dueInDays ?? 1}d): "${title}"`;
      }
      case 'CREATE_HITL_PROPOSAL': {
        const title = interpolateTemplate(String(params.proposalTitleTemplate || ''), item);
        return `Propuesta en Por aprobar: "${title}"`;
      }
      case 'EMIT_LIVE_ALERT': {
        const level = params.severity === 'HSE_URGENT' ? 'Urgente Seguridad' : 'Operativa';
        return `Banner en vivo (${level}): ${item.title}`;
      }
      case 'RECORD_AUDIT_FOLIO': {
        return `Folio firmado ${params.folioPrefix || 'AUT'}-XXX en bitácora SHA-256 para ${item.title}`;
      }
      default:
        return item.title;
    }
  });
}

export function evaluateAutomationPipeline(params: {
  rule: AutomationRuleDefinition;
  candidateItems: SiteWorkingItem[];
  referenceDate?: Date;
  projectWorkingHours?: Partial<WorkingHoursPolicy> | null;
}): PipelineEvaluationResult {
  const { rule, candidateItems } = params;
  const referenceDate = params.referenceDate ?? new Date();
  const traces: StepExecutionTrace[] = [];

  const triggerSpec = AUTOMATION_TRIGGERS[rule.trigger.type];
  const trgEval = filterTriggerCandidates(candidateItems, rule);
  traces.push({
    stepId: rule.trigger.id || 'trigger',
    stepKind: 'TRIGGER',
    stepType: rule.trigger.type,
    label: triggerSpec?.title || rule.trigger.type,
    countBefore: candidateItems.length,
    countAfter: trgEval.matched.length,
    passed: trgEval.matched.length > 0,
    detail: trgEval.detail,
    sampleItems: toSample(trgEval.matched),
  });

  let current = trgEval.matched;

  for (const cond of rule.conditions) {
    const spec = AUTOMATION_CONDITIONS[cond.type];
    const before = current.length;
    const res = evaluateConditionStep(current, cond);
    current = res.matched;
    traces.push({
      stepId: cond.id,
      stepKind: 'CONDITION',
      stepType: cond.type,
      label: spec?.title || cond.type,
      countBefore: before,
      countAfter: current.length,
      passed: current.length > 0,
      detail: res.detail,
      sampleItems: toSample(current),
    });
  }

  const hasHse = current.length > 0 && current.every(i => i.isHseCritical);

  const whCheck = evaluateWorkingHoursWindow(referenceDate, params.projectWorkingHours);
  const deferredByWorkingHours =
    current.length > 0 && rule.respectWorkingHours && !hasHse && !whCheck.withinWindow;

  for (const act of rule.actions) {
    const spec = AUTOMATION_ACTIONS[act.type];
    const previews = current.length > 0 ? previewActionStep(current, act) : [];
    traces.push({
      stepId: act.id,
      stepKind: 'ACTION',
      stepType: act.type,
      label: spec?.title || act.type,
      countBefore: current.length,
      countAfter: current.length,
      passed: current.length > 0 && !deferredByWorkingHours,
      detail:
        current.length === 0
          ? 'No se ejecuta porque ningún registro pasó las condiciones.'
          : deferredByWorkingHours
            ? `En espera de horario laboral (${whCheck.reason})`
            : `Listo para ejecutar sobre ${current.length} registro(s).`,
      sampleItems: toSample(current),
      simulatedPreviews: previews,
    });
  }

  return {
    deferredByWorkingHours,
    workingHoursReason: whCheck.reason,
    bypassedWorkingHoursForHse: hasHse && !whCheck.withinWindow,
    initialCount: candidateItems.length,
    matchedItems: current,
    traces,
  };
}
