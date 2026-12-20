import { api, type AuthUser, type AutomationRuleItem, type SupplyCase } from './api';
import { maskPhone } from './supply';

export function canTrial(user: AuthUser, rule: AutomationRuleItem | undefined, item: SupplyCase) {
  return user.tenantRole === 'TENANT_ADMIN' && rule?.enabled === true && rule.id === item.ruleId &&
    rule.projectId === item.projectId && item.stage === 'CONTACT_SUPPLIER' && item.trialReady === true &&
    item.simulated === false && !!item.missionId && !!maskPhone(item.trialDestination);
}

function scope(user: AuthUser, rule: AutomationRuleItem | undefined, item: SupplyCase) {
  return JSON.stringify([user.id, user.tenant?.id, rule?.id, item.projectId, item.id, item.missionId,
    item.title, item.remaining, item.unit, item.trialDestination]);
}

// The key is held by a one-use closure only until confirmation or dismissal.
export async function prepareTrial(user: AuthUser, rule: AutomationRuleItem | undefined, item: SupplyCase, key: string) {
  if (!canTrial(user,rule,item) || !key.trim()) throw new Error('El ensayo requiere una gestión habilitada y su llave.');
  const initial = scope(user,rule,item);
  key = key.trim();
  const status = await api.voiceStatus(key).catch(() => undefined);
  if (!status?.configured || !status.canCall || status.requiresTrialKey || status.transportMode !== 'real') {
    throw new Error('No se pudo autorizar el ensayo. Revisa la llave y la configuración de voz real.');
  }
  return async (actor: AuthUser, currentRule: AutomationRuleItem | undefined, current: SupplyCase) => {
    const secret = key;
    key = '';
    if (!secret || !canTrial(actor,currentRule,current) || initial !== scope(actor,currentRule,current)) {
      throw new Error('Cambió la gestión o la autorización. Vuelve a revisar el seguimiento.');
    }
    const result = await api.supplyTrialCall(current.missionId!,secret).catch(() => undefined);
    return result?.missionId === current.missionId && result?.status === 'PENDING' ? 'PENDING' : 'UNKNOWN';
  };
}
