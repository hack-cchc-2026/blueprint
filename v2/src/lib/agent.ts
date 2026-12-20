import {
  createDefaultRestrictionCatalog,
  matchCatalogItemsForTask,
  renderAutomationMessage,
  suggestTaskRestrictionsWithAI,
} from './catalog';
import { ensurePlaybooks, matchPlaybookForTask } from './playbooks';
import type {
  AutomationFlow,
  AutomationStep,
  ChecklistItem,
  Contact,
  ErpSnapshot,
  GanttTask,
  LearnedRestrictionTemplate,
  LookaheadTask,
  ProjectState,
  RestrictionCatalogItem,
  WorkerSafetyRecord,
} from './types';

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function matchTaskToGantt(
  title: string,
  plannedDate: string,
  gantt: GanttTask[],
  explicitCode?: string,
): {
  ganttTaskId?: string;
  ganttCode?: string;
  ganttMatchStatus: 'matched' | 'date_mismatch' | 'unmatched';
  ganttMatchNote: string;
  isCriticalPath?: boolean;
} {
  let matched: GanttTask | undefined;

  if (explicitCode) {
    const normCode = normalizeText(explicitCode);
    matched = gantt.find((g) => normalizeText(g.code) === normCode);
  }

  if (!matched) {
    const normTitle = normalizeText(title);
    const titleWords = normTitle.split(/\s+/).filter((w) => w.length >= 4);
    let bestScore = 0;

    for (const g of gantt) {
      const gNorm = normalizeText(g.name);
      let score = 0;
      if (gNorm.includes(normTitle) || normTitle.includes(gNorm)) {
        score += 5;
      }
      for (const word of titleWords) {
        if (gNorm.includes(word)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        matched = g;
      }
    }
    if (bestScore < 1) {
      matched = undefined;
    }
  }

  if (!matched) {
    return {
      ganttMatchStatus: 'unmatched',
      ganttMatchNote: 'No se encontró partida equivalente en la Carta Gantt maestra.',
    };
  }

  const inRange = plannedDate >= matched.startDate && plannedDate <= matched.endDate;
  const critLabel = matched.isCriticalPath ? ' · Ruta Crítica' : '';

  if (!inRange) {
    return {
      ganttTaskId: matched.id,
      ganttCode: matched.code,
      ganttMatchStatus: 'date_mismatch',
      ganttMatchNote: `Asociada a Gantt ${matched.code} (${matched.startDate} a ${matched.endDate}), pero la fecha (${plannedDate}) está fuera de rango${critLabel}.`,
      isCriticalPath: matched.isCriticalPath,
    };
  }

  return {
    ganttTaskId: matched.id,
    ganttCode: matched.code,
    ganttMatchStatus: 'matched',
    ganttMatchNote: `Vinculada a Gantt ${matched.code} (${matched.startDate} – ${matched.endDate})${critLabel}`,
    isCriticalPath: matched.isCriticalPath,
  };
}

function findContactByCategory(
  contacts: Contact[],
  category: Contact['category'],
): Contact {
  return (
    contacts.find((c) => c.category === category) ||
    contacts[0] || {
      id: 'contact-unassigned',
      name: 'Responsable por asignar',
      role: 'Obra',
      phone: '',
      category,
    }
  );
}

function findContactForBlueprint(
  contacts: Contact[],
  category: Contact['category'],
  team?: string,
): Contact {
  if (team) {
    const normTeam = normalizeText(team);
    const byTeam = contacts.find((c) => c.team && normalizeText(c.team) === normTeam);
    if (byTeam) return byTeam;
  }
  return findContactByCategory(contacts, category);
}

export async function generateChecklistForTask(
  task: Pick<
    LookaheadTask,
    'title' | 'zone' | 'plannedDate' | 'assignedContactId' | 'executionMode'
  >,
  erp: ErpSnapshot,
  contacts: Contact[],
  safetyRecords: WorkerSafetyRecord[],
  learnedTemplates: LearnedRestrictionTemplate[] = [],
  useAi = true,
  catalog: RestrictionCatalogItem[] = createDefaultRestrictionCatalog(),
): Promise<ChecklistItem[]> {
  const now = new Date().toISOString();
  const miguel = findContactByCategory(contacts, 'proveedor');
  const claudio = findContactByCategory(contacts, 'jefe_proyecto');
  const assigned =
    contacts.find((c) => c.id === task.assignedContactId) ||
    findContactByCategory(contacts, 'obrero');

  const normTitle = normalizeText(task.title);
  const matchingLearned = learnedTemplates.filter((tpl) =>
    normTitle.includes(normalizeText(tpl.taskKeyword)),
  );

  const items: ChecklistItem[] = [];

  if (task.executionMode === 'subcontrato') {
    items.push({
      id: `chk-${Date.now()}-sub`,
      label: 'Compromiso de subcontratista (llegada el lunes y condiciones)',
      category: 'mano_obra',
      status: 'no_source',
      source: 'sin_fuente',
      detail:
        'Ejecución por subcontratista (sin ERP). Confirmar por WhatsApp/llamada antes del viernes.',
      checkedAt: now,
      responsibleContactId: miguel.id,
      automationBlueprint: {
        channel: 'WHATSAPP',
        targetCategory: 'proveedor',
        targetTeam: 'Proveedores',
        messageTemplate:
          'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas llegada del equipo subcontratista con todo listo?',
        waitHours: 2,
      },
    });
  }

  // 1. Fixed universal + specialty catalog items (each with its linked automation!)
  const catalogMatches = matchCatalogItemsForTask(task.title, catalog);
  catalogMatches.forEach((catItem, idx) => {
    const target = findContactForBlueprint(
      contacts,
      catItem.automation.targetCategory,
      catItem.automation.targetTeam,
    );
    items.push({
      id: `chk-cat-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      label: catItem.label,
      category: catItem.category,
      status: catItem.checkType === 'erp' ? 'ok' : 'no_source',
      source: catItem.checkType === 'erp' ? 'erp_stock' : 'sin_fuente',
      detail:
        catItem.checkType === 'erp'
          ? 'Catálogo fijo · Verificando contra ERP (automatización lista si falta stock).'
          : `Catálogo fijo · Automatización vinculada (${catItem.automation.channel} → ${target.name}).`,
      checkedAt: now,
      responsibleContactId: target.id,
      catalogItemId: catItem.id,
      automationBlueprint: catItem.automation,
    });
  });

  // 2. AI task-specific recommendations (for ANY task, e.g. desmontaje de puertas y ventanas)
  if (useAi) {
    const aiRes = await suggestTaskRestrictionsWithAI({
      taskTitle: task.title,
      zone: task.zone,
      plannedDate: task.plannedDate,
      existingLabels: items.map((i) => i.label),
      erp,
    });
    aiRes.items.slice(0, 3).forEach((sugg, idx) => {
      const target = findContactForBlueprint(
        contacts,
        sugg.automation.targetCategory,
        sugg.automation.targetTeam,
      );
      items.push({
        id: `chk-ai-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        label: sugg.label,
        category: sugg.category,
        status: sugg.checkType === 'erp' ? 'ok' : 'no_source',
        source: sugg.checkType === 'erp' ? 'erp_stock' : 'aprendizaje_ia',
        skuOrRef: sugg.skuOrRef,
        detail: `Recomendación IA · Automatización (${sugg.automation.channel} → ${target.name}).`,
        checkedAt: now,
        responsibleContactId: target.id,
        aiRecommended: true,
        automationBlueprint: sugg.automation,
      });
    });
  }

  // 3. Learned restrictions from previous user additions
  for (const tpl of matchingLearned) {
    const alreadyExists = items.some((i) =>
      normalizeText(i.label).includes(normalizeText(tpl.label).slice(0, 18)),
    );
    if (!alreadyExists) {
      items.push({
        id: `chk-learned-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: tpl.label,
        category: tpl.category,
        status: 'no_source',
        source: 'aprendizaje_ia',
        learnedFromUser: true,
        detail: `Restricción sugerida por aprendizaje previo ("${tpl.taskKeyword}").`,
        checkedAt: now,
        responsibleContactId: claudio.id,
        automationBlueprint: {
          channel: 'WHATSAPP',
          targetCategory: 'jefe_proyecto',
          messageTemplate:
            'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas que está liberado: {{item}}?',
          waitHours: 2,
        },
      });
    }
  }

  return evaluateChecklistAgainstSources(
    items,
    task.plannedDate,
    assigned,
    erp,
    contacts,
    safetyRecords,
  );
}

export function evaluateChecklistAgainstSources(
  checklist: ChecklistItem[],
  plannedDate: string,
  assignedContact: Contact,
  erp: ErpSnapshot,
  contacts: Contact[],
  _safetyRecords?: WorkerSafetyRecord[],
): ChecklistItem[] {
  void plannedDate;
  void contacts;
  void _safetyRecords;
  const now = new Date().toISOString();

  return checklist.map((item) => {
    if (item.source === 'confirmacion_humana' && item.status === 'ok') {
      return item;
    }

    // 1. Prevención de riesgos: Dextraba no almacena fichas ni charlas; se valida vía automatización
    if (item.category === 'prevencion') {
      return {
        ...item,
        status: 'no_source',
        source: 'sin_fuente',
        detail: item.automationBlueprint
          ? `Validación vía ${item.automationBlueprint.channel} con responsable (sin ficha interna).`
          : `Requiere confirmación directa con ${assignedContact.name} (${assignedContact.phone}).`,
        checkedAt: now,
      };
    }

    // 2. Evaluate against live Cordillera ERP
    if (erp.online && (item.source === 'erp_stock' || item.source === 'erp_oc' || item.skuOrRef)) {
      const ref = normalizeText(item.skuOrRef || '');
      const labelNorm = normalizeText(item.label);

      const matchedProduct = erp.products.find(
        (p) =>
          (ref && normalizeText(p.code) === ref) ||
          (p.code && labelNorm.includes(normalizeText(p.code))) ||
          (labelNorm.includes('wc') && normalizeText(p.code).includes('wc')) ||
          ((labelNorm.includes('taladro') || labelNorm.includes('esmeril') || labelNorm.includes('cortador')) &&
            normalizeText(p.code).includes('tal')) ||
          (labelNorm.includes('fierro') && normalizeText(p.code).includes('fierro')),
      );

      const matchedPO = erp.purchaseOrders.find((po) =>
        po.lines.some(
          (l) =>
            (matchedProduct && normalizeText(l.sku) === normalizeText(matchedProduct.code)) ||
            (ref && normalizeText(l.sku) === ref) ||
            (labelNorm.includes('wc') && normalizeText(l.sku).includes('wc')),
        ),
      );

      if (matchedPO) {
        const line = matchedPO.lines.find(
          (l) =>
            (matchedProduct && normalizeText(l.sku) === normalizeText(matchedProduct.code)) ||
            (ref && normalizeText(l.sku) === ref) ||
            (labelNorm.includes('wc') && normalizeText(l.sku).includes('wc')),
        );
        if (line && line.receivedQty < line.orderedQty && matchedPO.status !== 'CERRADO') {
          return {
            ...item,
            status: 'blocker',
            source: 'erp_oc',
            skuOrRef: line.sku,
            detail: `Cordillera ERP: ${matchedPO.series}-${matchedPO.number} (${matchedPO.supplierName}) parcial — ${line.receivedQty}/${line.orderedQty} recibidos.`,
            checkedAt: now,
          };
        }
        if (line && line.receivedQty >= line.orderedQty) {
          return {
            ...item,
            status: 'ok',
            source: 'erp_oc',
            skuOrRef: line.sku,
            detail: `Cordillera ERP: ${matchedPO.series}-${matchedPO.number} recepcionada completa (${line.receivedQty}/${line.orderedQty}).`,
            checkedAt: now,
          };
        }
      }

      if (matchedProduct) {
        if (matchedProduct.availableStock > 0) {
          return {
            ...item,
            status: 'ok',
            source: 'erp_stock',
            skuOrRef: matchedProduct.code,
            detail: `Cordillera ERP (${matchedProduct.code}): ${matchedProduct.availableStock} disponibles en bodega BOD-CORD.`,
            checkedAt: now,
          };
        }
        return {
          ...item,
          status: 'blocker',
          source: 'erp_stock',
          skuOrRef: matchedProduct.code,
          detail: `Cordillera ERP (${matchedProduct.code}): sin stock disponible en BOD-CORD.`,
          checkedAt: now,
        };
      }
    }

    return {
      ...item,
      checkedAt: now,
    };
  });
}

export function ensureAutomationForTask(
  task: LookaheadTask,
  state: ProjectState,
): AutomationFlow | null {
  const issues = task.checklist.filter((c) => c.status === 'blocker' || c.status === 'no_source');
  if (issues.length === 0) return null;

  const existing = state.automations.find((a) => a.taskId === task.id);
  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const miguel = findContactByCategory(state.contacts, 'proveedor');
  const claudio = findContactByCategory(state.contacts, 'jefe_proyecto');

  const steps: AutomationStep[] = [];
  let order = 1;

  if (task.executionMode === 'subcontrato') {
    steps.push({
      id: `step-${task.id}-${order}`,
      order,
      channel: 'WHATSAPP',
      contactId: miguel.id,
      contactName: miguel.name,
      contactRole: `${miguel.role} / Subcontrato`,
      phone: miguel.phone,
      conditionLabel: `Paso ${order} · Confirmar compromiso de subcontratista antes del viernes`,
      message: `Hola ${miguel.name}, para "${task.title}" (${task.zone}, inicio ${task.plannedDate}), ¿confirmas que viene el maestro el lunes con todas las condiciones listas?`,
      waitHours: 2,
      targetChecklistItemIds: issues.map((i) => i.id),
      status: 'pending',
    });
    order++;
  } else {
    // Build executable steps from the matching TaskPlaybook in the Catalog!
    const playbooks = ensurePlaybooks(state);
    const playbook = matchPlaybookForTask(task.title, playbooks);
    const commsSteps = playbook.automationSteps.filter((s) => s.type !== 'ERP_CHECK');

    if (commsSteps.length > 0) {
      const issueSummary = issues.map((i) => i.label).join(', ');
      for (const pbStep of commsSteps) {
        const channel = pbStep.type as AutomationStep['channel'];
        const target = findContactForBlueprint(
          state.contacts,
          pbStep.targetCategory ||
            (channel === 'CALL' ? 'proveedor' : channel === 'ESCALATE' ? 'jefe_proyecto' : 'bodeguero'),
          pbStep.targetTeam,
        );
        const rendered = renderAutomationMessage(
          pbStep.instruction.replace(/\{\{insumos\}\}/gi, '{{item}}'),
          {
            contacto: target.name,
            tarea: task.title,
            zona: task.zone,
            fecha: task.plannedDate,
            item: issueSummary,
            obra: state.project.name,
          },
        );
        steps.push({
          id: `step-${task.id}-${order}`,
          order,
          channel,
          contactId: target.id,
          contactName: target.name,
          contactRole: target.team ? `${target.role} · ${target.team}` : target.role,
          phone: target.phone,
          conditionLabel: `Paso ${order} · ${pbStep.title}`,
          triggerCondition: pbStep.triggerCondition || (channel === 'ESCALATE' ? 'if_still_blocked' : 'always'),
          onSuccessAction: pbStep.onSuccessAction || 'resolve_item',
          onSuccessNextStepOrder: pbStep.onSuccessNextStepOrder,
          onFailureAction: pbStep.onFailureAction || (channel === 'ESCALATE' ? 'escalate' : 'next_step'),
          onFailureNextStepOrder: pbStep.onFailureNextStepOrder,
          message: rendered,
          waitHours: pbStep.waitHours || 2,
          targetChecklistItemIds: issues.map((i) => i.id),
          status: 'pending',
        });
        order++;
      }
    }
  }

  if (!steps.some((s) => s.channel === 'ESCALATE')) {
    steps.push({
      id: `step-${task.id}-${order}`,
      order,
      channel: 'ESCALATE',
      contactId: claudio.id,
      contactName: claudio.name,
      contactRole: claudio.role,
      phone: claudio.phone,
      conditionLabel: `Paso ${order} · Escalar a Jefe de Proyecto antes del viernes`,
      message: `Alerta Dextraba (${state.project.name}): "${task.title}" (${task.ganttCode || 'Lookahead'}) mantiene ${issues.length} restricción(es) abierta(s): ${issues.map((i) => i.label).join(', ')}.`,
      waitHours: 1,
      targetChecklistItemIds: issues.map((i) => i.id),
      status: 'pending',
    });
  }

  const flow: AutomationFlow = {
    id: `auto-${task.id}`,
    taskId: task.id,
    taskTitle: task.title,
    ganttCode: task.ganttCode,
    week: task.week,
    title: `Liberar restricciones: ${task.title}`,
    triggerDescription: `Chequeo previo al viernes detectó ${issues.length} restricción(es) abierta(s): ${issues.map((i) => i.label).join(' · ')}.`,
    status: 'draft',
    autoUpdateChecklist: true,
    steps,
    createdAt: now,
    updatedAt: now,
    logs: [
      {
        timestamp: now,
        text: `Borrador generado automáticamente (${task.executionMode === 'subcontrato' ? 'Subcontratista' : 'Por la casa'}) para liberar ${issues.length} restricción(es).`,
        tone: 'info',
      },
    ],
  };

  state.automations.unshift(flow);
  task.automationId = flow.id;
  return flow;
}

export function runContinuousMonitor(state: ProjectState, erp: ErpSnapshot): {
  updatedTasks: number;
  blockersFound: number;
  noSourceFound: number;
  newDraftsCreated: number;
} {
  const now = new Date().toISOString();
  let blockersFound = 0;
  let noSourceFound = 0;
  let newDraftsCreated = 0;

  for (const task of state.lookahead) {
    const ganttMatch = matchTaskToGantt(task.title, task.plannedDate, state.gantt, task.ganttCode);
    task.ganttTaskId = ganttMatch.ganttTaskId;
    task.ganttCode = ganttMatch.ganttCode || task.ganttCode;
    task.ganttMatchStatus = ganttMatch.ganttMatchStatus;
    task.ganttMatchNote = ganttMatch.ganttMatchNote;

    const assignedContact =
      state.contacts.find((c) => c.id === task.assignedContactId) || state.contacts[0];

    task.checklist = evaluateChecklistAgainstSources(
      task.checklist,
      task.plannedDate,
      assignedContact,
      erp,
      state.contacts,
      state.safetyRecords,
    );

    const taskBlockers = task.checklist.filter((c) => c.status === 'blocker').length;
    const taskNoSource = task.checklist.filter((c) => c.status === 'no_source').length;
    blockersFound += taskBlockers;
    noSourceFound += taskNoSource;

    const hadAuto = state.automations.some((a) => a.taskId === task.id);
    if (taskBlockers > 0 || taskNoSource > 0) {
      const created = ensureAutomationForTask(task, state);
      if (created && !hadAuto) {
        newDraftsCreated++;
      }
    }
  }

  state.lastMonitorRunAt = now;
  if (erp.online) {
    state.lastErpSyncAt = erp.fetchedAt;
  }

  return {
    updatedTasks: state.lookahead.length,
    blockersFound,
    noSourceFound,
    newDraftsCreated,
  };
}
