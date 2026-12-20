import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { BuildingLocationFields } from './BuildingLocation';
import { api, ApiError, type DispatchPreview, type DispatchRecipient, type MaterialReceipt, type ProjectItem } from '../lib/api';

export const DAY_LABELS: Record<string, string> = {
  MON: 'Lun',
  TUE: 'Mar',
  WED: 'Mié',
  THU: 'Jue',
  FRI: 'Vie',
  SAT: 'Sáb',
  SUN: 'Dom',
};

const qtyFormat = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 3 });

// Older sites can lack individual fields. Display and edit the same defaults.
export function workingShift(project: ProjectItem) {
  const { days, start, end } = project.workingHoursJson ?? {};
  return {
    days: Array.isArray(days) && days.length ? days : ['MON', 'TUE', 'WED', 'THU', 'FRI'],
    start: start || '08:00',
    end: end || '18:00',
  };
}

export function formatQuantity(quantity: number, unit: string) {
  const label = unit === 'unidad' && quantity !== 1 ? 'unidades' : unit;
  return qtyFormat.format(quantity) + ' ' + label;
}

type Building = ProjectItem['buildings'][number];

export type Editor =
  | { kind: 'project'; project?: ProjectItem }
  | { kind: 'receipt'; project: ProjectItem }
  | { kind: 'dispatch'; project: ProjectItem; order: ProjectItem['purchaseOrders'][number] }
  | { kind: 'hours'; project: ProjectItem }
  | { kind: 'building'; project: ProjectItem; building?: Building }
  | { kind: 'delete'; project: ProjectItem; building: Building };

type ReceiptAttempt = { fingerprint: string; key: string };

async function save(
  editor: Editor, data: FormData, receipt: { current: ReceiptAttempt | null }, recipient?: DispatchRecipient,
) {
  const text = (key: string) => String(data.get(key) ?? '').trim();
  switch (editor.kind) {
    case 'project': {
      const values = { name: text('name'), siteFixedDailyClp: Number(text('daily')) };
      if (editor.project) {
        await api.updateProject(editor.project.id, values, editor.project.updatedAt);
        return 'Obra actualizada.';
      }
      await api.createProject({ ...values, code: text('code') });
      return 'Obra creada correctamente con horario laboral Lunes a Viernes 08:00 a 18:00.';
    }
    case 'building': {
      const values = {
        code: text('code'), name: text('name'), floors: Number(text('floors')),
        location: text('location') || null,
        latitude: text('latitude') ? Number(text('latitude')) : null,
        longitude: text('longitude') ? Number(text('longitude')) : null,
      };
      if (editor.building) {
        await api.updateBuilding(editor.project.id, editor.building.id, values, editor.building.updatedAt);
        return 'Edificio actualizado.';
      }
      await api.addBuilding(editor.project.id, values);
      return 'Edificio agregado a la obra compartiendo presupuesto y bodega.';
    }
    case 'delete':
      await api.deleteBuilding(editor.project.id, editor.building.id, editor.building.updatedAt);
      return 'Edificio eliminado.';
    case 'receipt': {
      const resourceId = text('resourceId');
      const payload: MaterialReceipt = {
        quantity: Number(text('quantity')),
        guide: text('guide') || undefined, purchaseOrderId: text('purchaseOrderId') || undefined,
        material: resourceId
          ? { kind: 'existing', resourceId }
          : { kind: 'new', sku: text('sku'), name: text('name'), unit: text('unit') },
      };
      const fingerprint = JSON.stringify(payload);
      if (receipt.current?.fingerprint !== fingerprint) {
        receipt.current = { fingerprint, key: crypto.randomUUID() };
      }
      const result = await api.receiveMaterial(editor.project.id, payload, receipt.current.key);
      return 'Entrada registrada en la bodega de ' + editor.project.name + ' · ' + result.folio +
        (editor.project.erpReadOnly ? '. Conciliación ERP pendiente.' : '.');
    }
    case 'dispatch': {
      const result = await api.requestDispatch(editor.project.id, editor.order.id, editor.order.remainingQty, recipient);
      switch (result.status) {
        case 'INTERNAL': return 'Solicitud al proveedor registrada para ' + editor.order.poNumber + '. No se envió WhatsApp.';
        case 'SIMULATED': return 'WhatsApp simulado. La orden sigue pendiente y el proveedor no recibió un mensaje real.';
        case 'UNKNOWN': return 'Envío sin confirmar. Revisa WhatsApp antes de volver a contactar al proveedor.';
        case 'PENDING': return 'Solicitud registrada para ' + editor.order.poNumber + '. Consulta el estado de WhatsApp en la orden.';
      }
    }
    case 'hours': {
      const days = data.getAll('days').map(String);
      if (!days.length) throw new Error('Selecciona al menos un día laboral.');
      await api.updateWorkingHours(editor.project.id, {
        days, start: text('start'), end: text('end'),
      }, editor.project.updatedAt);
      return 'Horario laboral de la obra actualizado.';
    }
  }
}

interface Props {
  editor: Editor;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onDirty: () => void;
  onCancel: () => void;
  onSaved: (message: string, trackOrderId?: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  stale?: boolean;
  onReload?: () => void;
}

const field = 'block w-full min-w-0 mt-1 h-9 px-2.5 rounded-[6px] border border-[#C8C5BA] bg-white font-normal';

function ReceiptFields({ project }: { project: ProjectItem }) {
  const catalogOnly = project.warehouse?.catalog === false;
  const receiptField = field + ' max-lg:min-h-11 max-lg:text-base';
  const [resourceId, setResourceId] = useState(catalogOnly ? project.resources?.[0]?.id ?? '' : '');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [order, setOrder] = useState('');
  const orders = project.purchaseOrders.filter(o => o.resource.id === resourceId && o.status === 'OPEN' && o.remainingQty > 0);
  const selected = project.resources?.find(r => r.id === resourceId);
  return (
    <>
      <label className="w-full min-w-0">Material
        <select className={receiptField} name="resourceId" value={resourceId} onChange={e => { setOrder(''); setResourceId(e.target.value); }}>
          {!catalogOnly && <option value="">Nuevo material</option>}
          {project.resources?.map(r => <option key={r.id} value={r.id}>{r.sku} · {r.name} ({r.unit})</option>)}
        </select>
      </label>
      {!catalogOnly && <fieldset disabled={!!selected} className={selected ? 'hidden' : 'contents'}>
          <label className="flex-1 min-w-0 basis-32">Código (SKU)
            <input className={field} name="sku" required maxLength={40} placeholder="CEM-01" />
          </label>
          <label className="flex-1 min-w-0 basis-40">Nombre del material
            <input className={field} name="name" required minLength={2} maxLength={120} placeholder="Cemento" />
          </label>
          <label className="flex-1 min-w-0 basis-24">Unidad
            <input className={field} name="unit" required maxLength={24} placeholder="kg" />
          </label>
      </fieldset>}
      <label className="flex-1 min-w-0 basis-40">Cantidad recibida{selected && ' (' + selected.unit + ')'}
        <input className={receiptField} name="quantity" type="number" required
          value={quantities[resourceId] ?? ''}
          onChange={e => setQuantities({ ...quantities, [resourceId]: e.target.value })}
          min="0.001" step="0.001" max="1000000000" />
      </label>
      {orders.length > 0 && <label className="flex-1 min-w-0 basis-48">Orden de compra
        <select name="purchaseOrderId" className={receiptField} value={order} onChange={e => setOrder(e.target.value)}>
          <option value="">Sin vincular a OC</option>
          {orders.map(o => <option key={o.id} value={o.id}>{o.poNumber} · saldo {o.remainingQty} {selected?.unit}</option>)}
        </select>
      </label>}
      <label className="flex-1 min-w-0 basis-40">Guía de despacho{!order && ' (opcional)'}
        <input key={resourceId} name="guide" maxLength={100} required={!!order} className={receiptField} />
      </label>
      <p className="w-full text-[#4B525E] font-normal">La cantidad{selected && ' de ' + selected.name} se suma al inventario local de {project.name}.
        {project.erpReadOnly && ' El ERP debe confirmar la recepción por separado.'}</p>
    </>
  );
}

export function ProjectEditor({ editor, busy, setBusy, onCancel, onSaved, onDirty, onRefresh, stale, onReload }: Props) {
  const submitting = useRef(false);
  const receipt = useRef<ReceiptAttempt | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<DispatchPreview>();
  const [previewRequest, setPreviewRequest] = useState(0);
  const [delivery, setDelivery] = useState<'internal' | 'whatsapp'>();
  const order = editor.kind === 'dispatch' ? editor.order : null;
  const shift = editor.kind === 'hours' ? workingShift(editor.project) : null;
  const projectId = editor.project?.id;
  useEffect(() => {
    if (!order || !projectId) return;
    let active = true;
    api.dispatchPreview(projectId, order.id)
      .then(result => { if (active) setPreview(result); })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : 'No se pudo consultar la orden.'); });
    return () => { active = false; };
  }, [projectId, order, previewRequest]);
  const recipient = delivery === 'whatsapp' ? preview?.recipient : undefined;
  const blocked = stale || !!order && (!preview || !!preview.recipient && !delivery);
  const deleting = editor.kind === 'delete';
  const editing = (editor.kind === 'project' && editor.project) || (editor.kind === 'building' && editor.building);
  const title = {
    project: editing ? 'Editar obra' : 'Nueva obra',
    hours: 'Cambiar horario',
    building: editing ? 'Editar edificio' : 'Agregar edificio',
    delete: 'Eliminar edificio',
    receipt: 'Entrada de material',
    dispatch: 'Solicitar despacho',
  }[editor.kind];
  const submitLabel = deleting ? 'Eliminar edificio'
    : editor.kind === 'receipt' ? 'Registrar entrada'
    : editor.kind === 'dispatch' ? (!preview || (preview.recipient && !delivery) ? 'Confirmar solicitud'
      : !recipient ? 'Registrar solo en Destraba'
      : recipient.transportMode === 'sim' ? 'Simular WhatsApp' : 'Confirmar y enviar WhatsApp')
    : editor.kind === 'hours' ? 'Guardar horario'
    : editing ? 'Guardar cambios' : 'Guardar';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || busy || blocked) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const message = await save(editor, new FormData(event.currentTarget), receipt, recipient);
      await onSaved(message, recipient?.transportMode === 'real' ? order?.id : undefined);
    } catch (err) {
      const status = err instanceof ApiError ? err.status : undefined;
      const message = err instanceof Error ? err.message : 'No se pudo completar la solicitud.';
      if (order) {
        setPreview(undefined);
        setDelivery(undefined);
        setError(status ? message : 'Envío sin confirmar. Revisa la orden y WhatsApp antes de volver a intentarlo.');
      } else if (editor.kind === 'receipt' && (!status || status >= 500)) {
        setError('No pudimos confirmar la entrada. Reintenta con los mismos datos para evitar duplicarla.');
      } else {
        setError(message);
      }
      if (order || status === 409 || status === 404) await onRefresh().catch(() => {});
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} onChange={order ? undefined : onDirty} aria-busy={busy} aria-label={title}
      className={`rounded-[6px] border p-3 sm:p-3.5 text-[13px] font-medium [overflow-wrap:anywhere] ${deleting
      ? 'border-red-200 bg-red-50' : 'border-[#E2E0D8] bg-[#F6F5F1]'}`}>
      {!order && <h2 className="mb-3">{title}</h2>}
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3 disabled:opacity-60 [&>label]:min-w-0">
        {editor.kind === 'project' && (
          <>
            {!editor.project && (
              <label className="flex-1 basis-32">Código
                <input className={field} name="code" required minLength={2} maxLength={20} placeholder="OBRA-03" />
              </label>
            )}
            <label className="flex-1 basis-56">Nombre de la obra
              <input className={field} name="name" required minLength={2} maxLength={120}
                defaultValue={editor.project?.name} placeholder="Condominio Los Robles" />
            </label>
            <label className="flex-1 basis-44">Gasto fijo diario (CLP)
              <input className={field} name="daily" type="number" required min={0} max={2147483647}
                defaultValue={editor.project?.siteFixedDailyClp ?? 1200000} />
            </label>
          </>
        )}
        {editor.kind === 'receipt' && <ReceiptFields project={editor.project} />}
        {editor.kind === 'dispatch' && (
          <div className="w-full space-y-1 [overflow-wrap:anywhere]">
            <h2>Solicitar despacho de {editor.order.poNumber} · {editor.project.name}</h2>
            <p>{editor.order.supplierName} · {editor.order.resource.name} · {formatQuantity(editor.order.remainingQty, editor.order.resource.unit)}</p>
            {!preview && !error && <ViewSkeleton view="rows" count={1} label="Consultando contacto y conexión de WhatsApp…" />}
            {preview?.reason && <p className="text-amber-800">{preview.reason}</p>}
            {preview?.recipient && (
              <fieldset className="min-w-0 pt-2">
                <legend>¿Cómo quieres solicitar el despacho?</legend>
                <label className="flex items-center gap-2 py-1.5">
                  <input type="radio" name="delivery" checked={delivery === 'internal'}
                    onChange={() => setDelivery('internal')} className="accent-[#1C3D8C]" />
                  Solo registro interno
                </label>
                <label className="flex items-center gap-2 py-1.5">
                  <input type="radio" name="delivery" checked={delivery === 'whatsapp'}
                    onChange={() => setDelivery('whatsapp')} className="accent-[#1C3D8C]" />
                  {preview.recipient.transportMode === 'sim' ? 'Simular contacto por WhatsApp' : 'Enviar por WhatsApp al proveedor'}
                </label>
              </fieldset>
            )}
            {recipient && (
              <div className="mt-2 rounded-md border border-[#C8C5BA] bg-white p-3 space-y-1">
                <p>{recipient.name} · +{recipient.phone}</p>
                <p className="font-normal whitespace-pre-line">{recipient.message}</p>
                {recipient.transportMode === 'sim' && (
                  <p className="text-amber-800">Simulación sin envío externo. La orden seguirá pendiente.</p>
                )}
              </div>
            )}
            {preview && (!preview.recipient || delivery === 'internal') && (
              <p className="font-normal">Solo quedará el registro en la OC. Debes contactar al proveedor por separado.</p>
            )}
          </div>
        )}
        {shift && (
          <>
            <fieldset className="min-w-0 w-full">
              <legend className="mb-1">Días laborales</legend>
              <p className="mb-2 text-xs font-normal text-slate-600">Esta jornada regula las gestiones automáticas. La Gantt mantiene los días corridos.</p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(DAY_LABELS).map(([day, label]) => (
                  <label key={day} className="inline-flex items-center gap-1.5 rounded-md border border-[#C8C5BA] bg-white px-2 py-2 cursor-pointer has-checked:bg-[#EBF0FA] has-checked:border-[#1C3D8C]">
                    <input type="checkbox" className="accent-[#1C3D8C]" name="days" value={day}
                      defaultChecked={shift.days.includes(day)} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>Inicio jornada
              <input className={field} name="start" type="time" required
                defaultValue={shift.start} />
            </label>
            <label>Fin jornada
              <input className={field} name="end" type="time" required
                defaultValue={shift.end} />
            </label>
          </>
        )}
        {editor.kind === 'building' && (
          <>
            <label className="flex-1 basis-32">Código
              <input className={field} name="code" required minLength={2} maxLength={20}
                defaultValue={editor.building?.code} placeholder="ED-C" />
            </label>
            <label className="flex-1 basis-56">Nombre edificio
              <input className={field} name="name" required minLength={2} maxLength={80}
                defaultValue={editor.building?.name} placeholder="Edificio Oriente" />
            </label>
            <label className="flex-1 basis-24">Pisos
              <input className={field} name="floors" type="number" required min={1} max={120}
                defaultValue={editor.building?.floors ?? 7} />
            </label>
            <BuildingLocationFields building={editor.building} project={editor.project}
              field={field} busy={busy} onDirty={onDirty} />
          </>
        )}
        {editor.kind === 'delete' && (
          <div className="flex-1 basis-72 [overflow-wrap:anywhere]">
            <p>¿Eliminar <strong>{editor.building.name} ({editor.building.code})</strong> de {editor.project.name}?</p>
            <p className="font-normal">Esta acción no se puede deshacer. La bodega y el presupuesto de la obra se conservan.</p>
          </div>
        )}
        <div className="dx-form-actions flex min-w-0 flex-wrap gap-2">
          <button type="submit" disabled={busy || blocked} className={`min-h-11 px-3 rounded-[6px] disabled:opacity-50 text-white ${deleting
            ? 'bg-red-700 hover:bg-red-800' : 'bg-[#1C3D8C] hover:bg-[#153070]'}`}>
            {busy ? (deleting ? 'Eliminando…' : 'Guardando…') : submitLabel}
          </button>
          <button type="button" onClick={onCancel} className="h-9 px-3 rounded-[6px] border border-[#C8C5BA] bg-white">
            Cancelar
          </button>
        </div>
      </fieldset>
      {editor.kind === 'project' && editor.project && (
        <p className="mt-2 font-normal text-[#4B525E]">El cambio de gasto diario conserva los valores de los planes ya publicados.</p>
      )}
      {stale ? (
        <div role="alert" className="mt-2 text-amber-800">
          {onReload ? 'Los datos cambiaron. Revisa la versión actual antes de guardar.'
            : 'El registro ya no está disponible. Cancela para volver a la obra.'}
          {onReload && <button type="button" disabled={busy} onClick={onReload}
            className="ml-2 underline">Cargar versión actual</button>}
        </div>
      ) : error && (
        <div role="alert" className="mt-2 text-red-700">
          {error}
          {order && <button type="button" disabled={busy} className="ml-2 underline"
            onClick={() => { setError(''); setPreviewRequest(n => n + 1); }}>Volver a consultar</button>}
        </div>
      )}
    </form>
  );
}
