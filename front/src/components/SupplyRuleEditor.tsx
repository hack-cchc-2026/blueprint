import { ArrowLeft, ClipboardCheck, Clock, FlaskConical, MessageSquare, PackageCheck, PhoneCall, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { WorkspaceDialog } from '../industrial/WorkspaceDialog';
import {
  api, PROJECT_ROLE_TEXT, type AuthUser, type AutomationCatalogResponse, type AutomationRuleItem,
  type ExternalContactItem, type ProjectItem, type UpsertAutomationPayload,
} from '../lib/api';
import { canManageSupply, canSchedule, maskPhone, samePreview, supplyPreset, type SupplyPreview } from '../lib/supply';

export interface SupplySelection {
  rule?: AutomationRuleItem;
  intent?: 'simulate' | 'activate';
}

interface Props extends SupplySelection {
  user: AuthUser;
  projects: ProjectItem[];
  contacts: ExternalContactItem[];
  catalog: AutomationCatalogResponse;
  onSaved: (rule: AutomationRuleItem) => void;
  onClose: () => void;
}

const control = 'mt-1 block min-h-11 w-full border border-[var(--dx-line)] bg-white px-2.5 font-normal text-sm';
const button = 'inline-flex items-center justify-center gap-2 rounded-md border border-[var(--dx-line)] min-h-11 px-3 font-semibold text-[13px]';
const modes = (mode?: string) => mode === 'sim' ? 'Simulado' : mode === 'real' ? 'Real' : 'Modo sin verificar';
const channels: Record<string, string> = { CALL: 'Llamada', WHATSAPP: 'WhatsApp', ESCALATE_INTERNAL: 'Escalamiento interno' };
const dayNames: Record<string, string> = { MON: 'lun', TUE: 'mar', WED: 'mié', THU: 'jue', FRI: 'vie', SAT: 'sáb', SUN: 'dom' };

function schedule(project?: ProjectItem) {
  const { days, start, end, timezone } = project?.workingHoursJson ?? {};
  return [(days ?? ['MON','TUE','WED','THU','FRI']).map(day => dayNames[day]).join(', '),
    (start ?? '08:00') + ' a ' + (end ?? '18:00'), timezone ?? 'America/Santiago'].join(' · ');
}

function Transport({ catalog }: { catalog: AutomationCatalogResponse }) {
  return <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
    {(['CALL','WHATSAPP'] as const).map(key => {
      const mode = catalog.modes?.[key];
      const sender = maskPhone(catalog.senders?.[key]);
      return <span key={key}>
        {channels[key]} · <strong className={mode === 'real' ? 'text-[var(--dx-rust)]' : ''}>{modes(mode)}</strong>
        {sender ? ' desde ' + sender : mode === 'real' && ' · Remitente sin verificar'}
      </span>;
    })}
  </div>;
}

function Recipients({ preview, whatsapp }: { preview: SupplyPreview; whatsapp: boolean }) {
  const { run } = preview;
  return <section aria-label="Destinatarios previstos" className="space-y-2 text-[13px]">
    <h3 className="font-semibold text-sm">Coincidencias actuales ({run.itemsMatched})</h3>
    {run.workingHoursReason && <p className="text-[var(--dx-muted)]">{run.workingHoursReason}</p>}
    {!run.itemsMatched && <p>Sin coincidencias por ahora. La regla activa revisará los próximos casos.</p>}
    {run.supplyPreview?.map((item, i) => (
      <div key={i} className="border-t border-[var(--dx-line)] pt-2 space-y-1.5">
        <p className="font-semibold">{item.title} · {item.remaining} {item.unit === 'unidad' && item.remaining !== 1 ? 'unidades' : item.unit} pendientes</p>
        {item.participants.map((person, j) => (
          <div key={j} className="flex flex-wrap gap-x-2">
            <span>{person.role === 'SUPPLIER' ? 'Proveedor' : PROJECT_ROLE_TEXT[person.role] ?? person.role} · {person.name} {maskPhone(person.phone)}</span>
            <span className="text-[var(--dx-muted)]">{channels[person.channel] ?? person.channel} · {modes(person.mode)}
              {whatsapp && person.role === 'SUPPLIER' && person.channel === 'CALL' &&
                ' · Si no responde, WhatsApp ' + modes(preview.catalog.modes?.WHATSAPP).toLowerCase()}
            </span>
            {person.reason && <p className="basis-full text-[var(--dx-rust)]">{person.reason}</p>}
          </div>
        ))}
      </div>
    ))}
  </section>;
}

function ruleData(rule: AutomationRuleItem): UpsertAutomationPayload {
  const { name, description, projectId, enabled, trigger, conditions, actions } = rule;
  return { name, description, projectId, enabled, trigger, conditions, actions, continuous: true, respectWorkingHours: true };
}

export function SupplyRuleEditor({ user, projects, contacts, catalog, rule, intent, onSaved, onClose }: Props) {
  const sites = projects.filter(p => canSchedule(user, p.id) || rule?.projectId === p.id);
  const [saved, setSaved] = useState(rule);
  const [draft, setDraft] = useState(() => rule ? ruleData(rule) : supplyPreset(sites[0]?.id ?? ''));
  const [dirty, setDirty] = useState(!rule);
  const [preview, setPreview] = useState<SupplyPreview>();
  const previewArea = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const project = sites.find(p => p.id === draft.projectId);
  const canManage = canManageSupply(user, draft);
  const action = draft.actions[0];
  const params = action.params;
  const [directory, setDirectory] = useState<{
    projectId: string; rows: Awaited<ReturnType<typeof api.supplyTeam>>; failed?: boolean;
  }>();
  useEffect(() => {
    const projectId = draft.projectId;
    if (!projectId || !canManage) return;
    let current = true;
    api.supplyTeam(projectId).then(
      rows => { if (current) setDirectory({projectId, rows}); },
      () => { if (current) setDirectory({projectId, rows:[], failed:true}); },
    );
    return () => { current = false; };
  }, [draft.projectId, canManage]);
  const team = directory && directory.projectId === draft.projectId ? directory : undefined;
  const assignees = (params.assignees ?? {}) as Record<string, string>;
  const roles = (['FIELD_WORKER','WAREHOUSE_KEEPER','SITE_CHIEF'] as const)
    .filter(role => role !== 'SITE_CHIEF' || params.notifyChief);
  const teamReady = !!team && !team.failed && roles.every(role => {
    const matches = team.rows.filter(p => p.role === role && (!assignees[role] || p.id === assignees[role]));
    return matches.length === 1 && !matches[0].reason;
  });
  const weekly = draft.trigger.type === 'WEEKLY_PLAN_SHORTAGE';
  const thresholdKey = weekly ? 'minShortageQty' : 'minDelayDays';
  const whatsapp = Array.isArray(params.channelLadder) && params.channelLadder.includes('WHATSAPP');
  const candidates = contacts.filter(c => c.contactType === 'SUPPLIER' && (!c.projectId || c.projectId === draft.projectId));
  const selected = params.targetMode === 'SPECIFIC_CONTACT' ? String(params.contactId ?? '') : '';
  const unavailable = !!selected && !candidates.some(c => c.id === selected);
  const valid = !!project && !unavailable && draft.name.trim().length >= 3 &&
    Number.isInteger(draft.trigger.params[thresholdKey] ?? (weekly ? 1 : 0)) &&
    Number(draft.trigger.params[thresholdKey] ?? (weekly ? 1 : 0)) >= (weekly ? 1 : 0) &&
    Number(draft.trigger.params[thresholdKey] ?? 0) <= (weekly ? 100000 : 60);

  function change(fields: Partial<UpsertAutomationPayload>, changes?: Record<string, unknown>) {
    if (busy || !canManage || saved?.enabled) return;
    setDraft({ ...draft, ...fields, ...(changes && {actions: [{ ...action, params: { ...params, ...changes } }]}) });
    setDirty(true);
    setPreview(undefined);
    setError('');
  }

  async function work(job: () => Promise<void>) {
    if (busy) return;
    setError('');
    setBusy(true);
    try { await job(); }
    catch (err) { setError(err instanceof Error ? err.message : 'No se pudo guardar el seguimiento.'); }
    finally { setBusy(false); }
  }

  function accept(next: AutomationRuleItem) {
    setSaved(next);
    setDraft(ruleData(next));
    setDirty(false);
    setConfirming(false);
    setPreview(undefined);
    onSaved(next);
  }

  async function inspect(): Promise<SupplyPreview> {
    const [current, run, available] = await Promise.all([
      api.automationsCatalog(), api.previewAutomation(draft, { projectId: project?.id }), api.listProjects(),
    ]);
    const site = available.find(p => p.id === draft.projectId);
    if (!site || !current.modes?.CALL || !current.modes.WHATSAPP || !run.supplyPreview) {
      throw new Error('No se pudieron verificar los canales y destinatarios. Actualiza la regla.');
    }
    return { catalog: current, run, project: site };
  }

  const review = (activate: boolean) => work(async () => {
    if (!valid || !canManage || (activate && (dirty || !saved))) return;
    const current = await inspect();
    setPreview(current);
    if (activate && current.catalog.modes?.CALL !== current.catalog.modes?.WHATSAPP) {
      throw new Error('Para activar, configura llamadas y WhatsApp en el mismo modo. Ambos deben ser reales o ambos simulados.');
    }
    setConfirming(activate);
  });

  useEffect(() => {
    if (intent) void review(intent === 'activate');
  }, [intent]);

  useEffect(() => {
    if (!preview || confirming) return;
    previewArea.current?.focus({preventScroll:true});
    previewArea.current?.scrollIntoView({block:'nearest'});
  }, [preview, confirming]);

  const activate = () => work(async () => {
    if (!canManage || dirty || !saved || !preview || saved.enabled) return;
    const fresh = await inspect();
    if (!samePreview(preview, fresh)) {
      setPreview(fresh);
      throw new Error('Cambió el horario, el canal o algún destinatario. Revisa la nueva vista previa.');
    }
    const latest = (await api.listAutomations(saved.projectId ?? undefined)).find(r => r.id === saved.id);
    if (latest?.updatedAt !== saved.updatedAt) throw new Error('La regla cambió. Vuelve a abrirla antes de activar.');
    accept(await api.updateAutomation(saved.id, {enabled:true}));
  });

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button + ' bg-white'} disabled={busy}
        onClick={() => { if (!dirty || window.confirm('¿Descartar los cambios del seguimiento?')) onClose(); }}>
        <ArrowLeft size={16}/> Reglas
      </button>
      <div className="flex-1 basis-52">
        <h2>Seguimiento continuo</h2>
        <p role="status" className="text-[13px] text-[var(--dx-muted)]">
          {!saved ? 'El seguimiento nuevo se guardará en pausa.' : saved.enabled
            ? 'Activo. Pausa la regla para editarla.' : dirty ? 'Cambios sin guardar' : 'Regla pausada'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {canManage && <>
          <button type="button" className={button + ' bg-white'} disabled={busy || !valid} onClick={() => void review(false)}>
            <FlaskConical size={16}/> Simular
          </button>
          <button type="button" className={button} disabled title="La regla se ejecuta automáticamente">Ejecutar</button>
          {!saved?.enabled && <button type="button" className={button + ' dx-submit'} disabled={!valid || !dirty || busy}
            onClick={() => void work(async () => accept(saved
              ? await api.updateAutomation(saved.id,draft) : await api.createAutomation(draft)))}>
            <Save size={16}/> Guardar
          </button>}
          {saved && <button type="button" disabled={dirty || busy || (!saved.enabled && !valid)}
            className={button + (saved.enabled ? ' bg-white' : ' bg-[#287158] text-white')}
            onClick={() => saved.enabled ? void work(async () => accept(await api.updateAutomation(saved.id,{enabled:false})))
              : void review(true)}>
            {saved.enabled ? 'Pausar seguimiento' : 'Activar seguimiento'}
          </button>}
        </>}
      </div>
    </div>
    {error && !confirming && <p role="alert" className="text-red-800">{error}</p>}
    <div className="grid grid-cols-1 lg:grid-cols-2 bg-white border border-[var(--dx-line)] rounded-lg">
      <fieldset disabled={!canManage || busy || saved?.enabled} className="min-w-0 space-y-4 p-4 sm:p-5 text-[13px] font-semibold">
        <label className="block">Nombre de la regla
          <input required minLength={3} maxLength={140} className={control} value={draft.name}
            onChange={e => change({name:e.target.value})}/>
        </label>
        <label className="block">Obra a vigilar
          <select className={control} value={draft.projectId ?? ''} disabled={!!saved}
            onChange={e => change({projectId:e.target.value},{targetMode:'PO_SUPPLIER_MATCH',contactId:'',notifyChief:false,assignees:{}})}>
            {sites.map(p => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
          </select>
        </label>
        <label className="block">Qué revisar cada minuto
          <select className={control} value={draft.trigger.type}
            onChange={e => change({trigger:{id:draft.trigger.id,type:e.target.value,
              params:e.target.value === 'WEEKLY_PLAN_SHORTAGE' ? {minShortageQty:1} : {minDelayDays:0}}})}>
            <option value="WEEKLY_PLAN_SHORTAGE">Faltantes del plan semanal con avisos</option>
            <option value="PO_DELAYED_OR_NO_DISPATCH">Órdenes sin despacho o atrasadas</option>
          </select>
        </label>
        <label className="block">{weekly ? 'Cantidad mínima faltante' : 'Días de retraso mínimo'}
          <input type="number" min={weekly ? 1 : 0} max={weekly ? 100000 : 60} required className={control}
            value={String(draft.trigger.params[thresholdKey] ?? (weekly ? 1 : 0))}
            onChange={e => change({trigger:{...draft.trigger,params:{[thresholdKey]:e.target.value === '' ? '' : Number(e.target.value)}}})}/>
        </label>
        <label className="block">Proveedor a consultar
          <select className={control} value={selected} onChange={e => change({},
            {targetMode:e.target.value ? 'SPECIFIC_CONTACT' : 'PO_SUPPLIER_MATCH',contactId:e.target.value})}>
            <option value="">Proveedor de la orden de compra</option>
            {unavailable && <option value={selected} disabled>Contacto no disponible</option>}
            {candidates.map(c => <option key={c.id} value={c.id}>
              {[c.name, c.company, maskPhone(c.phone)].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>
        {unavailable && <p role="alert" className="text-red-800">Selecciona un proveedor activo de esta obra.</p>}
        <label className="flex items-start gap-2">
          <input type="checkbox" className="size-4 shrink-0" checked={whatsapp} disabled={user.tenantRole === 'MEMBER'}
            onChange={e => change({}, {channelLadder:e.target.checked ? ['CALL','WHATSAPP','ESCALATE_INTERNAL'] : ['CALL','ESCALATE_INTERNAL']})}/>
          Consultar al proveedor por WhatsApp si no contesta la llamada
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="size-4 shrink-0" checked={params.notifyChief === true} disabled={user.tenantRole === 'MEMBER'}
            onChange={e => {
              const next = {...assignees};
              if (!e.target.checked) delete next.SITE_CHIEF;
              change({}, {notifyChief:e.target.checked, assignees:next});
            }}/>
          Avisar al jefe de obra por WhatsApp del resultado o escalamiento
        </label>
        {user.tenantRole === 'MEMBER' && <p className="font-normal">Los envíos por WhatsApp requieren administración de empresa u operaciones.</p>}
        {canManage && <div className="space-y-3 border-t border-[var(--dx-line)] pt-3">
          <h3 className="text-base">Responsables de esta regla</h3>
          <p className="font-normal">Si hay varias personas con el mismo cargo, elige quién recibirá los mensajes.</p>
          {!team ? <p role="status">Consultando equipo…</p> : team.failed
            ? <p role="alert">No se pudo consultar el equipo. Vuelve a abrir la regla.</p>
            : roles.map(role => {
              const options = team.rows.filter(p => p.role === role);
              const id = assignees[role] ?? '';
              const stale = !!id && !options.some(p => p.id === id);
              const issue = stale ? 'El titular ya no está disponible.' : id
                ? options.find(p => p.id === id)?.reason
                : options.length === 1 ? options[0].reason : options.length ? 'Elige un titular.' : 'Asigna el cargo en Equipo y permisos.';
              return <label className="block" key={role}>Titular de {PROJECT_ROLE_TEXT[role]}
                <select className={control} value={id} onChange={e => {
                  const next = {...assignees};
                  if (e.target.value) next[role] = e.target.value;
                  else delete next[role];
                  change({}, {assignees:next});
                }}>
                  <option value="">{options.length === 1 ? 'Automático · ' + options[0].name : 'Seleccionar titular'}</option>
                  {stale && <option value={id} disabled>Titular no disponible</option>}
                  {options.map(p => <option key={p.id} value={p.id} disabled={!!p.reason}>
                    {[p.name, p.phone, p.reason].filter(Boolean).join(' · ')}
                  </option>)}
                </select>
                {issue && <span className="text-[var(--dx-rust)] font-normal">{issue}</span>}
              </label>;
            })}
        </div>}
      </fieldset>
      <div className="min-w-0 space-y-4 border-[var(--dx-line)] border-t lg:border-t-0 lg:border-l p-4 sm:p-5 text-[13px]">
        <h3 className="font-semibold text-base">Cómo se gestiona cada faltante</h3>
        <p className="flex gap-2"><Clock size={17} className="shrink-0"/>{schedule(preview?.project ?? project)}</p>
        <p>La regla activa revisa la obra cada minuto en horario laboral, excepto feriados. Cada caso inicia una sola gestión.</p>
        <Transport catalog={preview?.catalog ?? catalog}/>
        <ol className="dx-supply-steps">
          <li><PackageCheck size={17}/>El obrero confirma qué falta y bodega comprueba existencias y guías pendientes por WhatsApp.</li>
          <li><PhoneCall size={17}/>Si falta material, el agente llama una vez al proveedor para consultar cantidad, fecha y hora.</li>
          {whatsapp && <li><MessageSquare size={17}/>Si la llamada queda sin respuesta, el agente pide los datos por WhatsApp.</li>}
          <li><ClipboardCheck size={17}/>Jefatura revisa el resultado. Adquisiciones valida el compromiso y bodega registra las recepciones.</li>
        </ol>
        <p className="pt-3 text-[var(--dx-muted)]">La consulta no autoriza gastos. Terreno recibe el estado tras la verificación de jefatura.</p>
        {preview && !confirming && <div ref={previewArea} tabIndex={-1} className="scroll-mb-24 scroll-mt-28">
          <Recipients preview={preview} whatsapp={whatsapp}/>
        </div>}
        {busy && !confirming && <p role="status">Actualizando seguimiento…</p>}
      </div>
    </div>
    {confirming && preview && <WorkspaceDialog label="Confirmar seguimiento continuo" className="dx-supply-dialog"
      onDismiss={() => { if (!busy) setConfirming(false); }}>
      <div className="dx-dialog-body space-y-4">
        <h2>Activar seguimiento en {preview.project.name} ({preview.project.code})</h2>
        <p>{schedule(preview.project)}</p>
        {!!preview.project.workingHoursJson.holidays?.length &&
          <p>Feriados excluidos · {preview.project.workingHoursJson.holidays.join(', ')}</p>}
        <p>Se revisarán los registros actuales y futuros cada minuto. Los canales reales pueden contactar a terceros.</p>
        <Transport catalog={preview.catalog}/>
        <Recipients preview={preview} whatsapp={whatsapp}/>
        {error && <p role="alert" className="text-red-800">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button disabled={busy} className={button} onClick={() => setConfirming(false)}>Volver</button>
          {!teamReady && <p role="alert">Revisa los titulares de esta regla antes de activar.</p>}
          <button disabled={busy || !teamReady} className={button + ' dx-submit'} onClick={() => void activate()}>Confirmar activación</button>
        </div>
      </div>
    </WorkspaceDialog>}
  </div>;
}
