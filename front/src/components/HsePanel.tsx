import { reveal } from '../industrial/motion';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import type { AuthUser, ProjectItem, TenantUserItem } from '../lib/api';
import { canReportHse, canResolveHse, hseApi, type HseAlert, type HseDraft } from '../lib/hse';

const time = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const at = (iso: string) => time.format(new Date(iso));
const label = { OPEN: 'Pendiente de acuse', ACKNOWLEDGED: 'Recibida', RESOLVED: 'Resuelta' };
const primary = 'min-h-11 inline-flex items-center justify-center gap-2 rounded-md bg-[#991B1B] hover:bg-[#7F1D1D] text-white font-medium px-4 py-2 disabled:opacity-50';
const secondary = 'min-h-11 inline-flex items-center justify-center gap-1 rounded-md border border-[#C8C5BA] bg-white text-[#132347] px-3 py-2 disabled:opacity-50';
const field = 'block mt-1 p-2 w-full min-w-0 min-h-11 text-base text-[#17191C] border border-[#C8C5BA] rounded-md bg-white';
const failure = (err: unknown) => err instanceof Error ? err.message : 'No se pudo guardar. Reintenta la operación.';

interface Team {
  user: AuthUser;
  projects: ProjectItem[];
  users: TenantUserItem[];
}

function ReportDialog({ projects, users, draft, onCancel, onSaved }: Pick<Team, 'projects' | 'users'> & {
  draft: HseDraft; onCancel: () => void; onSaved: (alert: HseAlert) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [projectId, select] = useState(draft.projectId ?? (projects.length === 1 ? projects[0].id : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const last = useRef<{ payload: string; requestId: string } | null>(null);
  const recipients = users.filter(u => u.isActive &&
    u.projectRoles.some(r => r.projectId === projectId && r.role !== 'AUDITOR_ITO'));

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const cleanup = reveal(node, 'sheet');
    return () => {
      cleanup();
      node.close();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const body = {
      projectId, constraintId: draft.constraintId, lookaheadConstraintId: draft.lookaheadConstraintId, front: String(data.get('front')).trim(),
      description: String(data.get('description')).trim(), assigneeId: String(data.get('assigneeId')),
    };
    if (!body.front || !body.description) {
      setError('Completa el frente y la descripción.');
      return;
    }
    const payload = JSON.stringify(body);
    if (last.current?.payload !== payload) last.current = { payload, requestId: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      onSaved(await hseApi.publish({ ...body, requestId: last.current.requestId }));
    } catch (err) {
      setBusy(false);
      setError(failure(err));
    }
  }

  return (
    <dialog ref={dialog} aria-label="Reportar urgencia" onCancel={event => {
      event.preventDefault();
      if (!busy) onCancel();
    }} className="m-auto w-[min(94vw,480px)] max-h-[92dvh] overflow-auto rounded-lg bg-white shadow-xl backdrop:bg-black/50">
      <form onSubmit={submit} className="p-4 sm:p-5">
        <h2 className="text-lg font-semibold text-[#991B1B]">Reportar urgencia de seguridad</h2>
        <p className="mt-1 text-sm text-[#4B525E]">Se publicará en Trabas y Decisiones para el equipo de la obra.</p>
        <fieldset disabled={busy} className="mt-4 grid gap-3 min-w-0">
          <label>Obra
            <select required className={field} disabled={!!draft.constraintId || !!draft.lookaheadConstraintId} value={projectId} onChange={event => select(event.target.value)}>
              <option value="">Selecciona una obra</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </select>
          </label>
          <label>Frente
            <input name="front" required maxLength={160} className={field} defaultValue={draft.front}
              placeholder="Torre, piso o sector" />
          </label>
          <label>Descripción
            <textarea name="description" required maxLength={2000} rows={3} className={field} defaultValue={draft.description} />
          </label>
          <label>Responsable
            <select key={projectId} required name="assigneeId" className={field} defaultValue="">
              <option value="">Selecciona responsable</option>
              {recipients.map(u => <option key={u.id} value={u.id}>{u.fullName}</option>)}
            </select>
          </label>
          {projectId && !recipients.length && <p>Falta asignar un responsable activo a la obra.</p>}
          {error && <p role="alert" className="text-[#991B1B]">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button className={secondary} type="button" onClick={onCancel}>Cancelar</button>
            <button className={primary} disabled={!recipients.length} type="submit">
              {busy ? 'Publicando…' : 'Publicar urgencia'}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}

function AlertCard({ item, user, onChange }: { item: HseAlert; user: AuthUser; onChange: (alert: HseAlert) => void }) {
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const manager = canReportHse(user, item.projectId);
  const linked = Boolean(item.constraintId || item.lookaheadConstraintId);
  const assigned = item.assigneeId === user.id && user.projectRoles.some(
    r => r.projectId === item.projectId && r.role !== 'AUDITOR_ITO');

  async function change(reason?: string) {
    if (busy) return;
    if (reason !== undefined && !reason.trim()) {
      setError('Escribe el motivo de cierre.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      onChange(await (reason === undefined ? hseApi.acknowledge(item.id) : hseApi.resolve(item.id, reason.trim())));
      setClosing(false);
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article data-hse-id={item.id} className="min-w-0 rounded-md border border-[#E2E0D8] p-3 bg-white space-y-2">
      <div className="flex flex-wrap gap-2 items-center">
        <strong>{item.folio} · {item.projectName ?? 'Sin obra asignada'}</strong>
        <span className={item.status === 'OPEN' ? 'text-[#991B1B] font-semibold' : 'text-[#245D46] font-medium'}>
          {label[item.status]}
        </span>
      </div>
      <p className="font-semibold">{item.front}</p>
      {linked && item.status !== 'RESOLVED' &&
        <p className="font-semibold text-[#991B1B]">Partida bloqueada hasta el cierre por Prevención o Administración de la obra.</p>}
      <p className="whitespace-pre-wrap">{item.description}</p>
      <p>Responsable · {item.assigneeName ?? 'Administración'}</p>
      <div className="text-[13px] text-[#4B525E] space-y-1">
        <p>Publicado por {item.reporterName} · {at(item.createdAt)}</p>
        {item.acknowledgedAt && <p>Recibido por {item.acknowledgedByName} · {at(item.acknowledgedAt)}</p>}
        {item.resolvedAt && <p>Cerrado por {item.resolvedByName} · {at(item.resolvedAt)} · {item.resolution}</p>}
      </div>
      {item.status === 'OPEN' && (manager || assigned) &&
        <button type="button" className={secondary} disabled={busy} onClick={() => void change()}>Acusar recibo</button>}
      {item.status === 'ACKNOWLEDGED' && canResolveHse(user, item) && (closing ? (
        <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          void change(String(new FormData(event.currentTarget).get('reason')));
        }}>
          <label>Motivo de cierre
            <textarea name="reason" required maxLength={1000} rows={2} className={field}
              placeholder={linked ? 'Describe la corrección y cómo verificaste la seguridad de la partida.' : undefined} />
          </label>
          <div className="flex gap-2 flex-wrap">
            <button type="submit" disabled={busy} className={primary}>Confirmar cierre</button>
            <button type="button" disabled={busy} className={secondary} onClick={() => setClosing(false)}>Cancelar</button>
          </div>
        </form>
      ) : <button type="button" className={secondary} onClick={() => setClosing(true)}>Resolver</button>)}
      {error && <p className="text-[#991B1B]" role="alert">{error}</p>}
    </article>
  );
}

export function HsePanel({ actionSlot, user, projects, users, decisions, quickAction, onDecisions }: Team & {
  actionSlot: HTMLElement | null; decisions: boolean; quickAction: boolean; onDecisions: () => void;
}) {
  const [alerts, setAlerts] = useState<HseAlert[]>();
  const [draft, setDraft] = useState<HseDraft | null>(null);
  const [hidden, hide] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const serial = useRef(0);
  const allowed = projects.filter(p => canReportHse(user, p.id));

  const sync = useCallback(async () => {
    const current = ++serial.current;
    try {
      const list = await hseApi.list();
      if (serial.current !== current) return;
      setAlerts(list);
      setError(false);
    } catch {
      if (serial.current === current) setError(true);
    }
  }, []);

  useEffect(() => {
    const onEvent = (event: Event) => {
      if ((event as CustomEvent).detail?.type === 'hse_alert') void sync();
    };
    const onReport = (event: Event) => {
      const detail = (event as CustomEvent<HseDraft>).detail;
      if (canReportHse(user, detail.projectId)) setDraft(detail);
    };
    window.addEventListener('destraba:sse-event', onEvent);
    window.addEventListener('destraba:report-hse', onReport);
    window.addEventListener('destraba:stream-open', sync);
    window.addEventListener('online', sync);
    // Also recover from a missed cross-replica publish when the stream itself stays open.
    const polling = window.setInterval(sync, 30000);
    void sync();
    return () => {
      serial.current++;
      window.clearInterval(polling);
      window.removeEventListener('destraba:sse-event', onEvent);
      window.removeEventListener('destraba:report-hse', onReport);
      window.removeEventListener('destraba:stream-open', sync);
      window.removeEventListener('online', sync);
    };
  }, [user, sync]);

  function saved(alert: HseAlert) {
    setDraft(null);
    setAlerts((previous = []) => [alert, ...previous.filter(item => item.id !== alert.id)]);
    void sync();
    window.scrollTo(0, 0);
  }

  const pending = alerts?.filter(a => a.status !== 'RESOLVED') ?? [];
  const closed = alerts?.filter(a => a.status === 'RESOLVED') ?? [];
  const banner = pending.find(a => a.status === 'OPEN' && !hidden.includes(a.id)) ?? pending.find(a => !hidden.includes(a.id));
  const showReport = quickAction && allowed.length > 0;

  return (
    <div className="shrink-0 text-sm text-[#17191C] wrap-anywhere">
      {error && <div role="alert" className="px-3 text-[#991B1B] bg-[#FEF2F2]">
        Urgencias sin sincronizar. <button type="button" className="min-h-11 underline" onClick={() => void sync()}>Reintentar</button>
      </div>}
      {banner && !decisions && (
        <div role="alert" className="dx-hse-banner px-3 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <strong>{banner.folio} · {label[banner.status]} · {banner.projectName ?? 'Sin obra asignada'}</strong>
            <p className="line-clamp-2">{banner.description}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="min-h-11 px-3 rounded bg-white/15" onClick={onDecisions}>Ver urgencias ({pending.length})</button>
            <button type="button" aria-label="Ocultar aviso" className="inline-grid place-items-center w-11 h-11 rounded bg-white/15"
              onClick={() => hide([...hidden, banner.id])}><X size={18} /></button>
          </div>
        </div>
      )}
      {showReport && actionSlot && createPortal(
        <button type="button" aria-label="Reportar urgencia" className="dx-urgent" onClick={() => setDraft({})}>
          <ShieldAlert size={18} /><span><span className="dx-verb">Reportar </span>urgencia</span>
        </button>, actionSlot
      )}
      {decisions && (showReport || !!alerts?.length) && (
        <section aria-label="Seguridad en terreno" className="px-3 sm:px-6 lg:px-8 pt-3 max-w-[1280px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-base">Urgencias de seguridad{alerts && ` · ${pending.length} activas`}</h2>
          </div>
          <div className="mt-2 space-y-2">
              {!alerts && !error && <ViewSkeleton view="rows" label="Cargando urgencias de seguridad…" count={1} />}
              <div aria-live="polite" className="space-y-2">
                {pending.map(a => <AlertCard key={a.id} item={a} user={user} onChange={saved} />)}
              </div>
              {closed.length > 0 && <details className="space-y-2">
                <summary className="cursor-pointer font-semibold py-3">Últimas urgencias resueltas ({closed.length})</summary>
                {closed.map(a => <AlertCard key={a.id} item={a} user={user} onChange={saved} />)}
              </details>}
          </div>
        </section>
      )}
      {draft && <ReportDialog draft={draft} projects={allowed} users={users} onCancel={() => setDraft(null)} onSaved={saved} />}
    </div>
  );
}
