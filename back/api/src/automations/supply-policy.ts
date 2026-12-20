import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  DEFAULT_WORKING_HOURS,
  evaluateWorkingHoursWindow,
  type AutomationRuleDefinition,
  type WorkingHoursPolicy,
} from '@destraba/shared';
import { normalized } from '../common/normalized';
import type { AuthUserContext } from '../common/tenant-context';

export const unitLabel = (quantity: number, unit: string) =>
  quantity !== 1 && normalized(unit) === 'unidad' ? 'unidades' : unit;

export const supplierFields = ['fecha_despacho_iso', 'cantidad_confirmada', 'franja_horaria', 'compromiso'];
export const channels = ['FIELD_WORKER', 'WAREHOUSE_KEEPER', 'SUPPLIER', 'SITE_CHIEF'] as const;
export type Role = (typeof channels)[number];
export type Party = { id: string; name: string; phone: string; reason: string | null };
export type Audience = Record<Role, Party>;
export type Scope = { tenantId: string; projectId: string };
export type Modes = {
  pilot?: boolean;
  trial?: boolean;
  sender?: string;
  caller?: string;
  CALL: 'sim' | 'real';
  WHATSAPP: 'sim' | 'real';
};
export type Proposal = { promisedDate: string; evidence: string; quantity: string; time: string; type: string };
export const masked = (phone?: string | null) => (phone ? '••••' + phone.slice(-4) : null);
export function digits(phone: string) {
  const value = phone.replace(/\D/g, '');
  return /^9\d{8}$/.test(value) ? '56' + value : value;
}
export function uniquePhones(phones: string[]) {
  return new Set(phones.map(digits)).size === phones.length;
}

export function assertManager(ctx: AuthUserContext, projectId: string) {
  if (
    ctx.tenantRole === 'MEMBER' &&
    !ctx.projectRoles.some((r) => r.role === 'SITE_ADMIN' && r.projectId === projectId)
  ) {
    throw new ForbiddenException(
      'El seguimiento requiere administración de obra, operaciones o administración de empresa.',
    );
  }
}

export function checkRule(
  ctx: AuthUserContext,
  rule: Pick<AutomationRuleDefinition, 'projectId' | 'trigger' | 'actions' | 'respectWorkingHours'>,
) {
  if (!rule.projectId) throw new BadRequestException('Elige una obra para el seguimiento continuo.');
  assertManager(ctx, rule.projectId);
  const [action] = rule.actions;
  const p = action?.params;
  const ladder = JSON.stringify(p?.channelLadder);
  if (
    !['PO_DELAYED_OR_NO_DISPATCH', 'WEEKLY_PLAN_SHORTAGE'].includes(rule.trigger.type) ||
    !rule.respectWorkingHours ||
    rule.actions.length !== 1 ||
    action.type !== 'AGENTIC_CONTACT_MISSION' ||
    !['PO_SUPPLIER_MATCH', 'SPECIFIC_CONTACT'].includes(String(p.targetMode)) ||
    (p.targetMode === 'SPECIFIC_CONTACT' && !p.contactId) ||
    !['["CALL","ESCALATE_INTERNAL"]', '["CALL","WHATSAPP","ESCALATE_INTERNAL"]'].includes(ladder)
  ) {
    throw new BadRequestException(
      'Elige una gestión de abastecimiento por obra, con horario laboral, llamada y escalamiento.',
    );
  }
  if (p.notifyChief && ctx.tenantRole === 'MEMBER')
    throw new ForbiddenException('WhatsApp a jefatura requiere operaciones o administración de empresa.');
}

export function fieldReply(text: string, material: string, codes: string[]) {
  const words = normalized(text).match(/[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*/gu) || [];
  const tokens = new Set<string>(words);
  return (
    codes.some((w) => tokens.has(normalized(w))) &&
    normalized(material)
      .split(/\s+/)
      .some((w) => w.length >= 2 && !['de', 'del', 'en', 'la', 'el', 'para'].includes(w) && tokens.has(w))
  );
}

export function checkedModes(modes: Modes) {
  if (modes.CALL !== modes.WHATSAPP)
    throw new ConflictException('El seguimiento continuo requiere ambos canales simulados o ambos reales.');
  return modes;
}

export function assessField(text: string, material: string, codes: string[], expected: number, unit: string) {
  const value = normalized(text);
  if (/\b(no falta|no necesitamos|ya lleg|ya tenemos|cubiert|resuelt|cancel|cambio la necesidad)/.test(value))
    return 'changed';
  // The question already names the material and site. A concise answer can
  // confirm that quantity without repeating the WBS. Never ignore a different
  // item, location, reservation, question or second amount embedded in a reply.
  const concise = value.match(/^(?:(?:faltan?|necesitamos|necesito|confirmo)\s+)?(\d+(?:[.,]\d+)?)\s+([a-z]+[²³23]?)(?:\s+de\s+([a-z ]+))?[.!]?$/);
  if (concise) {
    const [, amount, u, name] = concise;
    const product = normalized(material);
    const matches = (label: string) => label === product || label === product.split(' ')[0];
    if ((sameUnit(u, unit) && (!name || matches(name))) ||
        (!name && sameUnit(unit, 'unidad') && matches(u))) {
      return Number(amount.replace(',', '.')) === expected ? 'confirmed' : 'changed';
    }
  }
  if (
    !fieldReply(value, material, codes) ||
    /[?¿]|\b(no|o|quizas?|aprox|duda|creo|posible|menos|mas|pero)\b/.test(value)
  )
    return 'clarify';
  // Parse only explicit quantities. WBS, floor, purchase order and reference numbers are not stock.
  const amounts = [...value.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*([a-z]+[²³23]?)(?=[.,\s]|$)/g)].filter(
    ([, , u]) => !['en', 'de', 'para', 'faltan', 'falta', 'necesitamos', 'del', 'piso'].includes(u),
  );
  if (amounts.length !== 1) return 'clarify';
  const [, number, found] = amounts[0];
  return Number(number.replace(',', '.')) === expected && sameUnit(found, unit) ? 'confirmed' : 'changed';
}

export function stockReply(raw: string, expected: number, unit: string) {
  const text = normalized(raw.replace(/#D[A-F0-9]{8}\b/gi, ''));
  if (
    /\b(no|pendiente|pendientes|quizas|falta|guia|guias|puede|creo|aprox|menos|mas|casi|sin|reservad\w*|pero)\b|[?¿-]/.test(
      text,
    )
  )
    return 'review';
  const numbers = text.match(/\d+(?:[.,]\d+)?/g);
  if (
    !numbers ||
    numbers.length !== 1 ||
    Number(numbers[0].replace(',', '.')) !== expected ||
    !/\b(stock|existencias|confirmo|tengo|hay|tenemos|disponibles|cuento)\b/.test(text)
  )
    return 'review';
  const after = text
    .split(numbers[0])[1]
    .trim()
    .match(/^[a-z0-9]+/)?.[0];
  return !after || sameUnit(after, unit) ? 'confirmed' : 'review';
}

export function sameUnit(a: string, b: string) {
  const norm = (u: string) =>
    normalized(u)
      .replace(/^(un|und|unid|unidades|unidad|uds|ud|wc|wcs)$/, 'unidad')
      .replace(/^(kilos?|kilogramos?|kgs?)$/, 'kg');
  return norm(a) === norm(b);
}

// Count business minutes, including overnight shifts. Skip whole closed hours
// only up to the next configured start minute, so DST transitions stay local.
export function businessDeadline(now: Date, raw: Partial<WorkingHoursPolicy> | null, minutes: number) {
  let cursor = now.getTime();
  const startMin = Number((raw?.start || DEFAULT_WORKING_HOURS.start).split(':')[1]);
  for (let i = 0; i < 24 * 370 && minutes > 0; i++) {
    const info = evaluateWorkingHoursWindow(new Date(cursor), raw);
    const minute = Number(info.localTime.split(':')[1]);
    const open = info.withinWindow && info.localTime !== (raw?.end || DEFAULT_WORKING_HOURS.end);
    if (open) minutes--;
    cursor += 60_000 * (open ? 1 : (startMin - minute + 60) % 60 || 60);
  }
  if (minutes > 0 || !Number.isFinite(cursor)) throw new Error('Horario de obra inválido');
  return new Date(cursor);
}
