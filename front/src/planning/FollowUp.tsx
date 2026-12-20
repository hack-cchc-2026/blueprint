import { useState, type FormEvent } from 'react';
import { api, type AuthUser, type RealPlanningConstraint, type RealPlanningProject, type SupplyCase } from '../lib/api';
import { SupplyProposal } from '../components/SupplyTracking';
import { commitmentFields } from '../lib/supply';
import { supplyLabel } from '../lib/weekly';
export { supplyLabel } from '../lib/weekly';

const field = 'mt-1 block min-h-11 w-full min-w-0 rounded border border-[#D4D2C9] bg-white px-2 text-sm';
const submit = 'min-h-11 rounded-md bg-[#132347] px-3 text-[13px] font-medium text-white disabled:opacity-50';
type Props = { project: RealPlanningProject; reload: () => Promise<void> };

function useSave(reload: Props['reload']) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: FormEvent<HTMLFormElement>, send: (data: FormData) => Promise<unknown>) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await send(new FormData(e.currentTarget));
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la acción.');
    } finally { setBusy(false); }
  }
  return { busy, save, message: error && <p role="alert" className="text-red-800">{error}</p> };
}

export function Estimate({ project, constraint: c, reload }: Props & { constraint: RealPlanningConstraint }) {
  const { busy, save, message } = useSave(reload);
  if (!project.current || !project.canPublish || c.isHardGate || c.supplyState === 'RECEIVED' ||
      project.decisions.some(d => d.constraintId === c.id && d.status === 'APPROVED')) return null;
  return <details className="basis-full min-w-0 text-[13px]">
    <summary className="cursor-pointer py-2 font-medium text-[#1C3D8C]">Vincular partida y ajustar atraso</summary>
    <form className="flex flex-wrap items-end gap-3 rounded-md bg-stone-50 p-3" onSubmit={e => save(e, data =>
      api.estimateImpact(project.id, c.id, { wbsCode: String(data.get('wbs')), slipDays: Number(data.get('days')),
        evidence: String(data.get('evidence')), expectedUpdatedAt: c.updatedAt }))}>
      <label className="min-w-0 flex-1 basis-52">Partida vigente · v{project.current.version}
        <select name="wbs" required className={field} defaultValue={project.taskNames[c.wbsCode] ? c.wbsCode : ''}>
          <option value="">Seleccionar partida</option>
          {project.current.tasks.map(t => <option key={t.wbs} value={t.wbs}>{t.wbs} · {t.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 basis-36">Días de atraso
        <input name="days" className={field} type="number" min={0} max={365} required defaultValue={c.slipKnown === false ? '' : c.slipDays} />
      </label>
      <label className="min-w-0 flex-1 basis-52">Fundamento del plazo
        <input name="evidence" className={field} required minLength={2} maxLength={1000} />
      </label>
      <button className={submit} disabled={busy}>Guardar estimación</button>
      {message}
    </form>
  </details>;
}

export function FollowUp({ user, project, task, proposal, reload }: Props & {
  user: AuthUser; task: RealPlanningProject['actionItems'][number]; proposal?: SupplyCase['proposal'];
}) {
  const { busy, save, message } = useSave(reload);
  // An incoming proposal can prefill untouched fields. Preserve human corrections across live updates.
  const [date, setDate] = useState<string>();
  const [evidence, setEvidence] = useState<string>();
  const c = project.constraints.find(item => item.id === task.constraintId);
  const has = (role: string) => user.projectRoles.some(r => r.projectId === project.id && r.role === role);
  const verify = task.status === 'DONE';
  const owner = task.ownerRole === 'Adquisiciones' ? 'PROCUREMENT' : task.ownerRole === 'Jefe de Obra' ? 'SITE_CHIEF' : task.ownerRole;
  const canAct = has('SITE_ADMIN') || has(verify ? 'SITE_CHIEF' : owner);
  const waiting = c?.supplyState && !['RECEIVED', 'VERIFIED'].includes(c.supplyState);
  const action = verify ? 'verify' : waiting ? 'commit' : 'complete';
  const fields = commitmentFields(action === 'commit' ? proposal : null);
  const label = { commit: 'Registrar compromiso', complete: 'Completar tarea', verify: 'Verificar tarea' }[action];
  return <div className="mt-2 space-y-2 break-words [overflow-wrap:anywhere]">
    {c && <p className="font-medium">{[c.wbsCode, supplyLabel(c.supplyState), c.erpPoNumber,
      waiting && 'Faltan ' + c.shortageQty + ' ' + c.unit].filter(Boolean).join(' · ')}</p>}
    {task.commitment && <p>Entrega comprometida el {task.promisedDate} · {task.commitment}</p>}
    {proposal && action === 'commit' && !task.commitment && <SupplyProposal proposal={proposal}/>}
    {task.receipts?.map(r => <p key={r.folio} className="text-[#24584C]">
      {[r.folio, new Date(r.receivedAt).toLocaleDateString('es-CL'), r.poNumber, r.guide && 'Guía ' + r.guide,
        r.quantity + ' ' + c?.unit + ' aplicados'].filter(Boolean).join(' · ')}
    </p>)}
    {task.completionEvidence && <p>Completada por {task.completedBy} · {task.completionEvidence}</p>}
    {task.verificationEvidence && <p>Verificada por {task.verifiedBy} · {task.verificationEvidence}</p>}
    {verify && c?.isHardGate && <p>Verificación bloqueada por seguridad.</p>}
    {waiting && task.commitment && <p>Para continuar, registra la entrada en bodega o actualiza el saldo del ERP.</p>}
    {canAct && ['DONE','PENDING'].includes(task.status) && !(waiting && (task.commitment || verify)) &&
      !(verify && c?.isHardGate) && <form className="space-y-2" onSubmit={e => save(e, data =>
        api.followUp(project.id, task.id, { action, evidence: String(data.get('evidence')),
          ...(action === 'commit' && { promisedDate: String(data.get('date')) }) }))}>
        {action === 'commit' && <label className="block">Fecha comprometida
          <input name="date" className={field} type="date" required value={date ?? fields.date}
            onChange={e => setDate(e.target.value)}/>
        </label>}
        <label className="block">{verify ? 'Evidencia de verificación' : waiting ? 'Respaldo del compromiso' : 'Evidencia de cumplimiento'}
          <textarea name="evidence" className={field} required minLength={2} maxLength={1000} rows={2}
            value={evidence ?? fields.evidence} onChange={e => setEvidence(e.target.value)}/>
        </label>
        {message}
        <button disabled={busy} className={submit}>{label}</button>
      </form>}
  </div>;
}
