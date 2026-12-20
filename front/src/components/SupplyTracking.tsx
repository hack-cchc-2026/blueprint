import { Clock, Pause, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type AuthUser, type AutomationRuleItem, type SupplyCase } from '../lib/api';
import { attemptText, canManageSupply, canSchedule, canVerifyReceipt, supplyStages as stages } from '../lib/supply';
import '../industrial/supply.css';
import { SupplyTrial } from './SupplyTrial';

const channels: Record<string, string> = {CALL:'Llamada', WHATSAPP:'WhatsApp', INTERNAL:'Gestión interna'};
const participants: Record<string, string> = {
  FIELD_WORKER:'Obrero', FIELD_CLARIFY:'Obrero', FIELD_CLOSED:'Obrero',
  WAREHOUSE_KEEPER:'Bodega', WAREHOUSE_GUIDE:'Bodega', SUPPLIER_CALL:'Proveedor', SUPPLIER_WHATSAPP:'Proveedor',
};
const control = 'inline-flex items-center justify-center gap-2 rounded-md border border-[var(--dx-line)] min-h-11 px-3 font-semibold';
const dateTime = (value: string) => new Date(value).toLocaleString('es-CL', { dateStyle:'short', timeStyle:'short' });

export function useSupplyCases(projectId?: string, includeRules = false) {
  const [cases, setCases] = useState<SupplyCase[]>([]);
  const [rules, setRules] = useState<AutomationRuleItem[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!projectId) return;
    const id = ++request.current;
    try {
      const [data, list] = await Promise.all([
        api.supplyCases(projectId), includeRules ? api.listAutomations(projectId) : [],
      ]);
      if (id !== request.current) return;
      setCases(data);
      setRules(list);
      setError('');
    } catch {
      if (id === request.current) setError('No se pudo actualizar el seguimiento. Vuelve a intentarlo.');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [projectId, includeRules]);
  useEffect(() => {
    if (!projectId) return;
    setLoading(true);
    setError('');
    void refresh();
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.type === 'mission_updated' && (!detail.projectId || detail.projectId === projectId)) void refresh();
    };
    window.addEventListener('destraba:sse-event', onEvent);
    window.addEventListener('destraba:stream-open', refresh);
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15_000);
    return () => {
      request.current++;
      window.removeEventListener('destraba:sse-event', onEvent);
      window.removeEventListener('destraba:stream-open', refresh);
      window.clearInterval(timer);
    };
  }, [projectId, refresh]);
  return { cases: cases.filter(c => c.projectId === projectId), rules: useMemo(() => rules.filter(r => r.projectId === projectId), [rules, projectId]),
    refresh, error, loading };
}

export function SupplyProposal({ proposal }: { proposal: NonNullable<SupplyCase['proposal']> }) {
  return <div className="border-l-2 border-[var(--dx-accent)] pl-3 text-[13px] [overflow-wrap:anywhere]">
    <p className="font-semibold">{proposal.simulated ? 'Propuesta simulada · Sin compromiso real' : 'Propuesta del proveedor por validar'}</p>
    <p>{[proposal.promisedDate, proposal.time, proposal.quantity].filter(Boolean).join(' · ')}</p>
    <p className="text-[var(--dx-muted)]">{proposal.evidence}</p>
  </div>;
}

function entryText(entry: SupplyCase['steps'][number]) {
  const channelLabel = [participants[entry.stage], channels[entry.channel] ?? entry.channel].filter(Boolean).join(' · ');
  const state = stages[entry.status as SupplyCase['stage']];
  const report = entry.stage.startsWith('REPORT_') && !entry.status.startsWith('REPORT_');
  return state ?? attemptText({channel:entry.channel, channelLabel, status:report ? 'REPORT_' + entry.status : entry.status});
}

type SupplyProps = {
  data: ReturnType<typeof useSupplyCases>;
  user: AuthUser;
  onPaused?: (rule: AutomationRuleItem) => void;
};

export function SupplyTracking({ data: {cases, rules, refresh, error, loading}, user, onPaused }: SupplyProps) {
  const [edit, setEdit] = useState<{id:string; action:'CANCEL'|'RESUME'|'VERIFY_RECEIPT'}>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      await job();
      setEdit(undefined);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'No se pudo cambiar el seguimiento.');
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return <section aria-label="Seguimiento de abastecimiento" className="min-w-0 lg:col-span-2 rounded-lg border border-[var(--dx-line)] bg-white px-4 text-[13px] [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <h3 className="font-semibold text-[15px]">Seguimiento de abastecimiento ({cases.length})</h3>
      <button type="button" disabled={busy || loading} className={control} onClick={() => void refresh()}>
        <RefreshCw size={15}/>Actualizar
      </button>
    </div>
    {(error || failure) && <p role="alert" className="pb-3 text-red-800">{error || failure}</p>}
    {!cases.length && !error && <p role="status" className="pb-4 text-[var(--dx-muted)]">
      {loading ? 'Consultando la obra…' : 'Esta obra todavía no tiene gestiones de abastecimiento.'}
    </p>}
    {cases.map(c => {
      const rule = rules.find(r => r.id === c.ruleId && r.projectId === c.projectId);
      const canReview = canSchedule(user, c.projectId) && c.stage !== 'CLOSED' && c.stage !== 'CANCELLED';
      const canVerify = canVerifyReceipt(user,c);
      const paused = rule?.enabled === false;
      const canConfirm = edit?.action === 'VERIFY_RECEIPT' ? canVerify
        : canReview && (edit?.action !== 'RESUME' || (!paused && c.stage === 'REVIEW'));
      const last = c.steps.at(-1);
      const evidence = c.steps.filter(s => s.evidence).at(-1)?.evidence;
      return <article key={c.id} className="space-y-3 border-t border-[var(--dx-line)] py-4">
        <div className="flex items-start justify-between flex-wrap gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h4 className="font-semibold text-[15px]">{c.simulated && 'Simulación · '}{c.title}</h4>
            <p className="text-[var(--dx-muted)]">{rule?.name}{paused && <strong className="ml-2 text-[var(--dx-rust)]">Regla pausada</strong>}</p>
          </div>
          <p className="tabular-nums">Saldo pendiente <strong className="text-base">{c.remaining} {c.unit === 'unidad' && c.remaining !== 1 ? 'unidades' : c.unit}</strong></p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <strong className={c.stage === 'REVIEW' ? 'text-[var(--dx-rust)]' : ''}>{stages[c.stage]}</strong>
          <span>Responsable · {c.owner}</span>
          {c.folio && <span>Folio · {c.folio}</span>}
          {c.nextCheckAt && !paused && <span className="inline-flex gap-1 items-center">
            <Clock size={14}/> Próxima revisión · {dateTime(c.nextCheckAt)}
          </span>}
        </div>
        {c.priority != null && <p className="text-[var(--dx-muted)]">
          <strong>Prioridad {c.priority}</strong>{c.priorityReason && ' · ' + c.priorityReason}
        </p>}
        <p>{c.detail}</p>
        {evidence && <p><strong>Última evidencia</strong> · {evidence}</p>}
        {c.proposal && c.stage === 'VALIDATE_COMMITMENT' && <SupplyProposal proposal={{...c.proposal,simulated:c.simulated || c.proposal.simulated}}/>}
        {last && <details>
          <summary className="cursor-pointer min-h-10 py-2 font-medium">
            Cronología ({c.steps.length}) · {dateTime(last.createdAt)} · {entryText(last)}
          </summary>
          <ol className="dx-supply-steps">
            {c.steps.map((step,i) => <li key={i}>
              <p><time className="text-[var(--dx-muted)]" dateTime={step.createdAt}>{dateTime(step.createdAt)}</time>
                {' · '}<strong>{entryText(step)}</strong></p>
              <p>{step.detail}</p>
              {step.evidence && <p>Respuesta · {step.evidence}</p>}
            </li>)}
          </ol>
        </details>}
        {user.tenantRole === 'TENANT_ADMIN' && c.missionId &&
          <SupplyTrial key={c.missionId} item={c} rule={rule} user={user}
            disabled={busy || !!error || loading || edit?.id === c.id} refresh={refresh}/>}
        {(canReview || canVerify) && (edit?.id !== c.id ? <div className="flex flex-wrap gap-2">
          {rule?.enabled && canManageSupply(user,rule) && <button className={control} type="button" disabled={busy || !!error}
            title="Pausa todas las gestiones de esta regla" onClick={() => void save(async () => {
              const updated = await api.updateAutomation(rule.id,{enabled:false});
              onPaused?.(updated);
            })}><Pause size={14}/>Pausar regla</button>}
          {canReview && c.stage === 'REVIEW' && !paused && <button className={control + ' dx-submit'} type="button" disabled={busy || !!error}
            onClick={() => setEdit({id:c.id,action:'RESUME'})}>Revisar y reanudar</button>}
          {canVerify && <button className={control + ' dx-submit'} type="button" disabled={busy || !!error}
            onClick={() => setEdit({id:c.id,action:'VERIFY_RECEIPT'})}>Verificar recepción</button>}
          {canReview && <button className={control + ' text-[var(--dx-rust)]'} type="button" disabled={busy || !!error}
            onClick={() => setEdit({id:c.id,action:'CANCEL'})}>Cancelar gestión</button>}
        </div> : <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get('reason')).trim();
          if (!canConfirm) return;
          void save(async () => { await api.supplyAction(c.id, edit.action, reason); });
        }}>
          {edit.action === 'VERIFY_RECEIPT' && <p>Comprueba la guía y la recepción física.
            {c.simulated ? ' El aviso de cierre será simulado.' : ' La regla activa avisará a terreno en horario laboral.'}</p>}
          <label className="block font-medium">
            {edit.action === 'CANCEL' ? 'Motivo de la cancelación de esta gestión' : edit.action === 'VERIFY_RECEIPT'
              ? 'Respaldo de la recepción y guía verificada' : 'Qué se revisó antes de reanudar'}
            <textarea className="block w-full rounded border border-[var(--dx-line)] p-2" name="reason" rows={2} minLength={3} required maxLength={500}/>
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={control} type="button" disabled={busy} onClick={() => setEdit(undefined)}>Volver</button>
            <button className={control + ' dx-submit'} disabled={busy || !!error || !canConfirm}>
              {edit.action === 'CANCEL' ? 'Confirmar cancelación' : edit.action === 'VERIFY_RECEIPT'
                ? 'Confirmar recepción verificada' : 'Confirmar revisión y reanudar'}
            </button>
          </div>
        </form>)}
      </article>;
    })}
  </section>;
}
