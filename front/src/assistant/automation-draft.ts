import { z } from 'zod';
import type {
  AutomationCatalogResponse,
  AutomationRuleItem,
  CatalogBlockItem,
  ExternalContactItem,
  UpsertAutomationPayload,
} from '../lib/api';
import { findOne } from './tools';
import { destination, labels, recordProject, ref } from './communications-common';

const ruleName = z.string().trim().min(3).max(140);
const params = z
  .record(
    z.union([
      z.string().max(1800),
      z.number().finite(),
      z.boolean(),
      z.array(z.enum(['CALL', 'WHATSAPP', 'EMAIL', 'ESCALATE_INTERNAL'])),
    ]),
  )
  .optional();
const trigger = z
  .object({
    type: z.enum([
      'PO_DELAYED_OR_NO_DISPATCH',
      'WEEKLY_PLAN_SHORTAGE',
      'INBOUND_FIELD_REPORT',
      'OPEN_SCHEDULE_CONSTRAINT',
      'BUDGET_THRESHOLD_EXCEEDED',
      'ACTION_ITEM_OVERDUE',
    ]),
    params: params.describe(
      'minDelayDays, minShortageQty, channelFilter, onlyOpen, minUsagePct o minOverdueHours según tipo',
    ),
  })
  .strict();
const condition = z
  .object({
    type: z.enum([
      'MATERIAL_CONTAINS',
      'PO_WITHOUT_DISPATCH',
      'IS_CRITICAL_PATH',
      'MIN_FINANCIAL_IMPACT_CLP',
      'MIN_SLIP_DAYS',
      'CATEGORY_4M_IS',
      'IS_HSE_CRITICAL',
    ]),
    params: params.describe('keyword, mode, mustBeCritical, minAmountClp, minDays, category4m o mustBeHse'),
  })
  .strict();
const action = z
  .object({
    type: z.enum([
      'AGENTIC_CONTACT_MISSION',
      'NOTIFY_INTERNAL_ROLE',
      'CREATE_ACTION_ITEM',
      'CREATE_HITL_PROPOSAL',
      'EMIT_LIVE_ALERT',
      'RECORD_AUDIT_FOLIO',
    ]),
    params: params.describe(
      'targetMode (SPECIFIC_CONTACT usa contactId por nombre), channelLadder, objectiveTemplate, projectRole, channel, messageTemplate, ownerRole, dueInDays, titleTemplate, proposalTitleTemplate, severity o folioPrefix',
    ),
  })
  .strict();
const ruleFields = {
  name: ruleName.optional(),
  description: z.string().trim().max(400).nullable().optional(),
  trigger: trigger.optional(),
  conditions: z.array(condition).max(10).optional(),
  actions: z.array(action).min(1).max(8).optional(),
  enabled: z.boolean().optional(),
  respectWorkingHours: z.boolean().optional(),
  preview: z.boolean().optional().describe('Solo probar sin guardar'),
};
export const create = z.object({
  project: destination,
  template: ref
    .optional()
    .describe(
      'po-supplier-chase, weekly-shortage-followup, hse-fast-track-247, critical-path-cost-guard o budget-overrun-watch',
    ),
  ...ruleFields,
});
export const edit = z.object({ rule: ref, project: recordProject, moveTo: destination, ...ruleFields });

function step(input: { type: string; params?: Record<string, unknown> }, blocks: CatalogBlockItem[]) {
  const spec = blocks.find((b) => b.type === input.type);
  if (!spec) throw new Error('El bloque no está disponible en el catálogo.');
  const params = structuredClone(spec.defaultParams);
  for (const [key, value] of Object.entries(input.params || {})) {
    const token = spec.tokens.find((t) => t.kind === 'param' && t.key === key);
    if (
      !Object.hasOwn(params, key) ||
      typeof params[key] !== typeof value ||
      Array.isArray(params[key]) !== Array.isArray(value) ||
      (key === 'slaMinutes' && !Number.isInteger(value)) ||
      (Array.isArray(value) && (!value.length || new Set(value).size !== value.length)) ||
      (token?.kind === 'param' &&
        ((token.options && !token.options.some((o) => o.value === value)) ||
          (typeof value === 'number' &&
            (!Number.isFinite(value) || value < (token.min ?? 0) || value > (token.max ?? Infinity)))))
    ) {
      const label = token?.kind === 'param' ? token.label : key;
      throw new Error(`Revisa el valor de ${label} en «${spec.title}».`);
    }
    params[key] = value;
  }
  return { id: crypto.randomUUID(), type: input.type, params };
}

// The assistant and the visual editor share catalog validation and recipient
// resolution. Building a draft never invokes a tool, saves a rule or runs it.
export async function buildRuleDraft(
  args: z.infer<typeof create> | z.infer<typeof edit>,
  catalog: AutomationCatalogResponse,
  projectId: string | null,
  loadContacts: () => Promise<ExternalContactItem[]>,
  current?: AutomationRuleItem,
) {
  const base =
    'template' in args && args.template
      ? findOne(catalog.templates, args.template, (t) => [t.name, t.key], 'plantilla')
      : current;
  const name = args.name || base?.name;
  const trigger = args.trigger ? step(args.trigger, catalog.triggers) : base?.trigger;
  const actions =
    args.actions?.map((a) => step(a, catalog.actions)) ||
    base?.actions.map((a) => ({ ...a, params: { ...a.params } }));
  if (!name || !trigger || !actions?.length)
    throw new Error('Indica una plantilla o especifica nombre, disparador y acciones.');
  const data: UpsertAutomationPayload = {
    name,
    projectId,
    description: args.description === undefined ? base?.description : args.description,
    enabled: args.enabled ?? current?.enabled ?? false,
    respectWorkingHours: args.respectWorkingHours ?? base?.respectWorkingHours ?? true,
    trigger,
    conditions: args.conditions?.map((c) => step(c, catalog.conditions)) ?? base?.conditions ?? [],
    actions,
  };
  const recipients: string[] = [];
  for (const item of actions) {
    if (item.type !== 'AGENTIC_CONTACT_MISSION' || item.params.targetMode !== 'SPECIFIC_CONTACT') continue;
    const reference = String(item.params.contactId || '').trim();
    if (!reference) throw new Error('Indica a qué contacto del directorio dirigir la gestión.');
    const contacts = await loadContacts();
    const recipient = findOne(
      contacts.filter((c) => !c.projectId || c.projectId === projectId),
      reference,
      labels,
      'contacto de la gestión',
    );
    item.params.contactId = recipient.id;
    recipients.push([recipient.name, recipient.phone, recipient.email].filter(Boolean).join(' · '));
  }
  return { data, recipients };
}
