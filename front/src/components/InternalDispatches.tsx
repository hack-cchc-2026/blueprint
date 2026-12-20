import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { api, ApiError, type InternalDispatch, type ProjectItem } from '../lib/api';
import { formatQuantity } from './ProjectEditor';

const button = 'min-h-11 px-3 rounded-md text-white bg-[#1C3D8C] font-medium disabled:opacity-60';
const field = 'mt-1 block w-full min-w-0 rounded-md bg-white border border-[#C8C5BA] h-11 px-2';
const status = { PENDING: 'Pendiente', PARTIAL: 'Parcial', FULFILLED: 'Atendida' };
const stamp = new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' });
const step = (unit: string) => /^(un|ud|uds|unidad|unidades|pieza|piezas)$/i.test(unit) ? 1 : 0.001;

export function InternalDispatches({ project, refresh, busy }: {
  project: ProjectItem; refresh: () => Promise<void>; busy: boolean;
}) {
  const can = project.warehouse;
  const [open, setOpen] = useState(can?.fulfill && !can.catalog);
  const [rows, setRows] = useState<InternalDispatch[]>();
  const [creating, setCreating] = useState(false);
  const [selected, select] = useState('');
  const material = project.resources?.find(item => item.id === selected) ?? project.resources?.[0];
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [revision, reload] = useState(0);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const attempts = useRef(new Map<string, { body: string; key: string }>());
  const disabled = busy || saving;

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setRows(undefined);
    api.internalDispatches(project.id, request.signal)
      .then(data => { if (!request.signal.aborted) setRows(data); })
      .catch(() => { if (!request.signal.aborted) setError('No se pudo cargar la bandeja. Actualiza para reintentar.'); });
    return () => request.abort();
  }, [open, project.id, revision]);

  async function submit(event: FormEvent<HTMLFormElement>, row?: InternalDispatch) {
    event.preventDefault();
    if (submitting.current || disabled || !material) return;
    const data = new FormData(event.currentTarget);
    const quantity = Number(data.get('quantity'));
    const front = String(data.get('front') ?? '').trim();
    const scope = row?.id ?? 'create';
    const body = JSON.stringify([quantity, front, row?.version, row?.resourceId ?? material.id]);
    const previous = attempts.current.get(scope);
    const idempotencyKey = previous?.body === body ? previous.key : crypto.randomUUID();
    attempts.current.set(scope, { body, key: idempotencyKey });
    submitting.current = true;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const result = row
        ? await api.issueMaterial(project.id, row.id, { quantity, unit: row.unit, version: row.version, idempotencyKey })
        : await api.requestFromWarehouse(project.id, { quantity, unit: material.unit, resourceId: material.id, front, idempotencyKey });
      attempts.current.delete(scope);
      if (!row) setCreating(false);
      setFeedback((row ? 'Entrega registrada' : 'Solicitud registrada') + ' · ' + result.folio);
      reload(n => n + 1);
      await refresh().catch(() => setError('Movimiento guardado. Actualiza para ver el saldo de bodega.'));
    } catch (err) {
      if (err instanceof ApiError && err.status && err.status < 500) {
        setError(err.message);
        if (err.status === 409 || err.status === 404) {
          reload(n => n + 1);
          await refresh().catch(() => {});
        }
      } else setError('No pudimos confirmar el movimiento. Reintenta con los mismos datos.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  if (!can?.read) return null;
  const pending = rows?.filter(r => r.status !== 'FULFILLED');
  const completed = rows?.filter(r => r.status === 'FULFILLED');
  function renderRow(row: InternalDispatch) {
    const item = project.resources?.find(item => item.id === row.resourceId);
    return (
      <li key={row.id + '/' + row.version} className="space-y-1 rounded-md bg-white p-3 border border-[#E2E0D8]">
        <div className="flex flex-wrap justify-between gap-1">
          <strong>{row.front}</strong>
          <span className={row.remainingQty ? 'text-amber-800' : 'text-green-800'}>{status[row.status]}</span>
        </div>
        <p>{item?.name} · {item?.sku}</p>
        <p>Entregado {formatQuantity(row.fulfilledQty, row.unit)} de {formatQuantity(row.quantity, row.unit)}</p>
        <p className="text-[#4B525E]">{row.folio} · {stamp.format(new Date(row.updatedAt))}</p>
        {can?.fulfill && row.remainingQty > 0 && (
          <form onSubmit={e => void submit(e, row)} className="flex flex-wrap items-end gap-2 pt-1">
            <label className="min-w-0 flex-1 basis-36">Cantidad a entregar ({row.unit})
              <input className={field} name="quantity" type="number" required disabled={disabled}
                min={step(row.unit)} step={step(row.unit)} max={row.remainingQty} defaultValue={row.remainingQty} />
            </label>
            <button type="submit" disabled={disabled} className={button}>Registrar entrega</button>
          </form>
        )}
      </li>
    );
  }

  return (
    <section aria-label="Despachos internos" className="mt-3 border-t border-[#C8C5BA] pt-2 space-y-2 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-expanded={open} className="min-h-11 font-semibold text-[#1C3D8C]"
          disabled={disabled} onClick={() => setOpen(!open)}>
          Despachos internos{open ? ' ▴' : ' ▾'}
        </button>
        {open && <button type="button" disabled={disabled} className="min-h-11 px-2 text-[#1C3D8C] underline"
          onClick={() => { setError(''); reload(n => n + 1); void refresh().catch(() => setError('No se pudo actualizar el stock.')); }}>
          Actualizar bandeja
        </button>}
      </div>
      {open && <>
        <p>Las entregas descuentan stock local. Las órdenes de compra y los mensajes al proveedor se gestionan aparte.</p>
        {can.request && material && !creating && <button type="button" className={button}
          disabled={disabled} onClick={() => setCreating(true)}>Solicitar a bodega</button>}
        {can.request && !material && <p>Administración debe registrar un material para iniciar una solicitud.</p>}
        {creating && can.request && material && (
          <form className="space-y-2" onSubmit={e => void submit(e)}>
            <fieldset className="min-w-0 grid gap-2" disabled={disabled}>
              <label>Material solicitado
                <select className={field} value={material.id} onChange={e => select(e.target.value)}>
                  {project.resources?.map(r => <option key={r.id} value={r.id}>{r.sku} · {r.name} ({r.unit})</option>)}
                </select>
              </label>
              <label>Frente de trabajo
                <input className={field} name="front" required minLength={2} maxLength={120} placeholder="Edificio Norte, piso 4" />
              </label>
              <label>Cantidad solicitada ({material.unit})
                <input key={material.id} className={field} name="quantity" type="number" required
                  min={step(material.unit)} step={step(material.unit)} max={1000000000} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={button} type="submit">Registrar solicitud</button>
                <button className="min-h-11 px-2" type="button" onClick={() => setCreating(false)}>Cancelar</button>
              </div>
            </fieldset>
          </form>
        )}
        {feedback && <p role="status" className="font-medium text-green-800">{feedback}</p>}
        {error && <p role="alert" className="text-red-800">{error}</p>}
        {!rows && !error && <ViewSkeleton view="dispatches" label="Cargando solicitudes…" count={2} />}
        {pending && (pending.length ? <ul className="space-y-2">{pending.map(renderRow)}</ul> : <p>Sin solicitudes pendientes.</p>)}
        {!!completed?.length && <details>
          <summary className="py-3 cursor-pointer text-[#1C3D8C]">Atendidas ({completed.length})</summary>
          <ul className="space-y-2">{completed.map(renderRow)}</ul>
        </details>}
      </>}
    </section>
  );
}
