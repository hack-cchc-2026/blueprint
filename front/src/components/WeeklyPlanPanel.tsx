import { describeRecipients } from '../lib/weekly';
import { proposalFor } from '../lib/supply';
import { SupplyProposal, useSupplyCases } from './SupplyTracking';
import { supplyLabel } from '../planning/FollowUp';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import {
  AlertTriangle,
  Paperclip,
  CalendarDays,
  Check,
  CheckCircle2,
  CloudRain,
  MessageSquare,
  Package,
  PhoneCall,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  api,
  type ProjectItem,
  type WeeklyCheckCategory,
  type WeeklyUploadRecord,
} from '../lib/api';

const CHECK_CATEGORY_META: Record<
  WeeklyCheckCategory,
  { label: string; Icon: typeof Package }
> = {
  MATERIALES: { label: 'Materiales', Icon: Package },
  HERRAMIENTAS: { label: 'Herramientas', Icon: Wrench },
  PERSONAL: { label: 'Personal', Icon: Users },
  CLIMA: { label: 'Clima', Icon: CloudRain },
  CALENDARIO: { label: 'Calendario', Icon: CalendarDays },
};

const CHECK_ORDER: WeeklyCheckCategory[] = [
  'MATERIALES',
  'HERRAMIENTAS',
  'PERSONAL',
  'CLIMA',
  'CALENDARIO',
];

interface WeeklyPlanPanelProps {
  projects: ProjectItem[];
  decisionProjects: string[];
  onChanged?: () => void;
  onReady?: () => void;
}

export function WeeklyPlanPanel(props: WeeklyPlanPanelProps) {
  const [selected, selectProject] = useState('');
  const projectId = props.projects.find(p => p.id === selected)?.id ?? props.projects[0]?.id;
  if (!projectId) return null;
  // A new project starts with no prior file, actions or pending responses.
  return <WeeklyProject key={projectId} {...props} projectId={projectId} selectProject={selectProject} />;
}

function WeeklyProject({ projects, projectId, selectProject, decisionProjects, onChanged, onReady }: WeeklyPlanPanelProps & {
  projectId: string;
  selectProject: (id: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  // Undefined until the first read settles. Null means there is no upload to show.
  const [latestUpload, setLatestUpload] = useState<WeeklyUploadRecord | null>();
  const supply = useSupplyCases(latestUpload?.alerts.length ? projectId : undefined);
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const request = useRef(0);
  const [review, setReview] = useState<Awaited<ReturnType<typeof api.weeklyReview>>>();
  const [recipients, setRecipients] = useState('');
  const [notify, setNotify] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const busy = uploading || deciding || reviewing;
  const canNotify = decisionProjects.includes(projectId);
  function selectFile(next: File | null) {
    setFile(next);
    setReview(undefined);
    setNotify(false);
    setRecipients('');
  }
  async function preview() {
    if (!file || busy) return;
    setReviewing(true);
    setNotify(false);
    setError(null);
    try {
      setReview(await api.weeklyReview(projectId, file));
      if (canNotify) setRecipients(describeRecipients(await api.weeklyRecipients(projectId)));
    } catch (err) {
      setRecipients('');
      setError(err instanceof Error ? err.message : 'No se pudo revisar la carga.');
    } finally { setReviewing(false); }
  }
  const erpName = projects.find(p => p.id === projectId)?.erpName;

  const loadAlerts = useCallback(async () => {
    const serial = ++request.current;
    try {
      const data = await api.listWeeklyAlerts(projectId);
      if (request.current === serial) setLatestUpload(data.find(u => u.projectId === projectId) ?? null);
    } catch (err) {
      if (request.current !== serial) return;
      setLatestUpload(null);
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los avisos de esta obra.');
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    void loadAlerts().then(() => {
      if (active) onReady?.();
    });
    return () => { active = false; };
  }, [loadAlerts, onReady]);

  useEffect(() => {
    const onSse = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (['hse_alert','mission_updated'].includes(detail?.type) && detail.projectId === projectId) void loadAlerts();
    };
    window.addEventListener('destraba:sse-event', onSse);
    window.addEventListener('destraba:stream-open', loadAlerts);
    return () => {
      window.removeEventListener('destraba:sse-event', onSse);
      window.removeEventListener('destraba:stream-open', loadAlerts);
    };
  }, [loadAlerts, projectId]);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || busy) return;
    setUploading(true);
    setError(null);
    try {
      if (notify && (!canNotify || !recipients || describeRecipients(await api.weeklyRecipients(projectId)) !== recipients)) {
        setNotify(false);
        throw new Error('Los destinatarios cambiaron. Vuelve a revisar el archivo.');
      }
      const upload = await api.uploadWeeklyPlan(projectId, file, notify);
      request.current++;
      setLatestUpload(upload);
      selectFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el archivo.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDecision(
    alertId: string,
    action: 'approve' | 'dismiss' | 'call_manager',
  ) {
    if (busy || !latestUpload?.alerts.some(a => a.id === alertId)) return;
    setDeciding(true);
    setError(null);
    try {
      const alert = latestUpload?.alerts.find(item => item.id === alertId);
      await api.executeWeeklyAlertAction(alertId, action, alert?.liveShortageQty ?? alert?.shortageQty);
      await loadAlerts();
      onChanged?.();
    } catch (err) {
      await loadAlerts();
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
    } finally {
      setDeciding(false);
    }
  }

  return (
    <div className="space-y-5 mb-8">
      {/* Slim 1-bar Upload Strip */}
      <form
        onSubmit={handleUpload}
        className="bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-3 flex flex-wrap items-center gap-3"
      >
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#132347] mr-1">
          <CalendarDays className="w-4 h-4 text-[#1C3D8C]" />
          <span>Plan semanal</span>
        </div>

        <select
          aria-label="Obra"
          value={projectId}
          disabled={busy}
          onChange={(e) => selectProject(e.target.value)}
          className="min-h-11 px-2.5 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px] min-w-0 max-w-full"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>

        <div className="flex min-w-0 flex-1 basis-[224px] items-center gap-1">
          <label className="relative flex items-center gap-2 min-w-0 flex-1 min-h-11 rounded-md border border-dashed border-slate-400 px-3 text-sm focus-within:outline-2 focus-within:outline-sky-700">
            <Paperclip size={16} className="shrink-0" />
            <span className="truncate">{file?.name ?? 'Adjuntar Excel o CSV'}</span>
            <input
              ref={fileInputRef}
              type="file"
              disabled={busy}
              accept=".xlsx,.xls,.csv"
              required
              aria-label="Archivo de planificación semanal"
              onChange={(e) => selectFile(e.target.files?.[0] || null)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </label>
          {file && <button type="button" className="dx-icon" aria-label="Quitar archivo" disabled={busy}
            onClick={() => {
              selectFile(null);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}>
            <X size={17} />
          </button>}
        </div>

        {file && <button type="button" disabled={busy} onClick={() => void preview()}
          className="min-h-11 rounded-md border border-slate-300 px-3 text-[13px] font-medium text-[#132347]">
          {reviewing ? 'Revisando…' : 'Revisar archivo'}
        </button>}
        <button
          type="submit"
          disabled={busy || !file}
          className="min-h-11 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{uploading ? 'Procesando…' : 'Subir plan'}</span>
        </button>
        {file && <div className="basis-full min-w-0 space-y-2 text-[13px] text-[#4B525E]">
          <p>Subir plan publica la semana. {notify ? 'Se activarán los avisos autorizados.' : 'Sin avisos ni automatizaciones.'}</p>
          {review && <>
            <div className="max-h-48 overflow-auto rounded border border-slate-200 p-2">
              <strong>Revisión previa · sin publicar</strong>
              {review.map(r => <p key={r.wbs}>{r.wbs} · {r.material || 'Sin material'} · {r.shortage == null
                ? 'Sin verificar' : r.shortage ? 'Faltan ' + r.shortage + ' ' + r.unit : 'Cubierta'}</p>)}
            </div>
            {canNotify && recipients && <>
              <p>{recipients}</p>
              <label className="flex min-h-11 items-center gap-2 font-medium text-[#132347]">
                <input type="checkbox" checked={notify} disabled={busy} onChange={e => setNotify(e.target.checked)} />
                Autorizar avisos y automatizaciones de esta carga
              </label>
            </>}
          </>}
        </div>}
        {erpName && (
          <p className="basis-full text-[12.5px] text-[#4B525E]">
            Al subir el plan se consultan las existencias y órdenes de compra de {erpName}.
          </p>
        )}
      </form>

      {error && (
        <div role="alert" className="px-3.5 py-2.5 rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[13px]">
          {error}
        </div>
      )}

      {/* Scannable Preventive Alerts */}
      {latestUpload === undefined && (
        <ViewSkeleton view="rows" count={2} label="Cargando alertas del plan semanal…" />
      )}
      {latestUpload && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1 items-center justify-between text-[12.5px] text-[#4B525E] px-0.5">
            <span>
              <strong className="text-[#17191C]">{latestUpload.projectName}</strong> · Plan v
              {latestUpload.planVersionNumber} · {latestUpload.rowCount} partidas
            </span>
            <span className="font-medium text-[#92400E]">
              {latestUpload.alertCount === 1 ? '1 traba detectada' : `${latestUpload.alertCount} trabas detectadas`}
            </span>
          </div>

          {latestUpload.erp && (
            <div className="space-y-1 text-[12.5px] text-[#4B525E]">
              <p>Consulta a {latestUpload.erp.source} · {new Date(latestUpload.erp.queriedAt).toLocaleString('es-CL')}</p>
              {latestUpload.erp.unmatched.length > 0 && (
                <div role="status" className="rounded-md bg-amber-50 p-3 text-amber-900 wrap-anywhere">
                  <p className="font-medium">Materiales sin coincidencia en el ERP</p>
                  <p>Estas partidas quedaron sin verificar. Revisa el SKU o el nombre y vuelve a subir el plan.</p>
                  <ul>{latestUpload.erp.unmatched.map(item => (
                    <li key={item.wbsCode}>{item.wbsCode} · {item.materialName}</li>
                  ))}</ul>
                </div>
              )}
            </div>
          )}

          {/* 5-Dimension Pre-Commitment Validation Matrix */}
          {latestUpload.validationChecks && latestUpload.validationChecks.length > 0 && (
            <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13.5px] font-semibold text-[#132347]">
                  Validación previa antes de comprometer la semana (5 dimensiones)
                </h3>
                <span className="text-[11.5px] text-[#6B7280]">
                  Cruce automático: bodega, equipos, cuadrillas, clima y feriados oficiales
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                {CHECK_ORDER.map((cat) => {
                  const meta = CHECK_CATEGORY_META[cat];
                  const Icon = meta.Icon;
                  const items = (latestUpload.validationChecks || []).filter(
                    (c) => c.category === cat,
                  );
                  const hasBlocker = items.some((c) => c.status === 'BLOCKER');
                  const hasWarning = items.some((c) => c.status === 'WARNING');
                  const isSimulated = items.some((c) => c.simulated);
                  const primary = items.find((c) => c.status !== 'OK') || items[0];
                  const cardTone = hasBlocker
                    ? 'bg-[#FEF2F2] border-[#FECACA]'
                    : hasWarning
                      ? 'bg-[#FFFBEB] border-[#FDE68A]'
                      : 'bg-[#F0FDF4] border-[#BBF7D0]';
                  const badgeTone = hasBlocker
                    ? 'text-[#B42318]'
                    : hasWarning
                      ? 'text-[#92400E]'
                      : 'text-[#157347]';

                  return (
                    <div
                      key={cat}
                      className={`rounded-[6px] border p-2.5 space-y-1 text-[12px] ${cardTone}`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className={`font-semibold inline-flex items-center gap-1 ${badgeTone}`}>
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          {meta.label}
                        </span>
                        <span className={`text-[10.5px] font-semibold ${badgeTone}`}>
                          {hasBlocker ? 'Bloqueo' : hasWarning ? 'Alerta' : 'OK'}
                        </span>
                      </div>
                      {primary && (
                        <>
                          <div className="font-medium text-[#17191C] leading-snug">
                            {primary.title}
                          </div>
                          <p className="text-[11px] text-[#4B525E] leading-snug line-clamp-3">
                            {primary.detail}
                          </p>
                        </>
                      )}
                      {items.length > 1 && (
                        <div className="text-[10.5px] font-medium text-[#6B7280]">
                          +{items.length - 1} hallazgo(s) adicional(es)
                        </div>
                      )}
                      {isSimulated && (
                        <div className="text-[10px] text-[#6B7280] italic">
                          Dato simulado declarado
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {!!latestUpload.unverifiedWbs?.length && (
            <p role="status" className="rounded-md bg-amber-50 p-3 text-[13px] text-amber-900">
              Sin verificar · {latestUpload.unverifiedWbs.join(', ')}. Revisa SKU, material, cantidad y unidad.
            </p>
          )}
          {latestUpload.checkedCount === 0 && !latestUpload.unverifiedWbs?.length && (
            <p className="text-[13px] text-amber-900">Sin demanda activa para verificar en esta carga.</p>
          )}
          {latestUpload.checkedCount !== 0 && latestUpload.alerts.length === 0 && !latestUpload.erp?.unmatched.length && !latestUpload.unverifiedWbs?.length && (
            <div className="bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-3 text-[13px] text-[#157347] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Sin quiebres de material para esta semana.</span>
            </div>
          )}
          {latestUpload.alerts.length > 0 && (
            <div className="space-y-3">
              {latestUpload.alerts.map((alert) => {
                const visibleActions = alert.actions.filter(
                  (a) => a.targetPhone !== 'Plataforma',
                );
                const shortage = alert.liveShortageQty ?? alert.shortageQty;
                const unit = alert.unit === 'unidad' && shortage !== 1 ? 'unidades' : alert.unit;
                const status = alert.resolutionStatus || 'PENDING_APPROVAL';
                const proposal = proposalFor(supply.cases, projectId, alert.constraintId);

                return (
                  <div
                    key={alert.id}
                    className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 space-y-3"
                  >
                    {/* Header: Title + Scannable Metric Chips */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 ${
                              alert.severity === 'HIGH' ? 'text-[#B42318]' : 'text-[#B84A0E]'
                            }`}
                          />
                          <h3 className="font-semibold text-[15px] text-[#17191C] truncate">
                            {alert.wbsCode} · {alert.taskName}
                          </h3>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                          <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B42318] font-semibold">
                            {shortage ? (shortage === 1 ? 'Falta ' : 'Faltan ') + shortage + ' ' + unit : 'Cubierto'} · {alert.materialName}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[#374151]">
                            Bodega: {alert.liveAvailableQty ?? alert.availableQty} / {alert.requiredQty}
                          </span>
                          {alert.erpCheck.poNumber ? (
                            <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] font-medium">
                              {alert.erpCheck.poNumber}
                              {alert.erpCheck.dispatchRequested === undefined
                                ? ' · despacho por confirmar'
                                : alert.erpCheck.dispatchRequested ? ' · en tránsito' : ' · sin despacho'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E]">
                              Sin OC en ERP
                            </span>
                          )}
                          {alert.plannedStart && <span className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[#4B525E]">
                            Inicio {alert.plannedStart}
                          </span>}
                        </div>
                        {proposal && shortage > 0 && <SupplyProposal proposal={proposal}/>}
                      </div>

                      {/* Human-in-the-loop single decision */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {alert.isHardGate && <span className="text-[13px] font-semibold text-[#991B1B]">Gestión bloqueada por seguridad</span>}
                        {status === 'APPROVED' ? (
                          <span className="px-3 py-1.5 rounded-[6px] bg-[#DCFCE7] text-[#166534] text-[12.5px] font-semibold inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{supplyLabel(alert.liveSupplyState) || 'Gestión autorizada'}</span>
                          </span>
                        ) : status === 'COVERED' ? (
                          <span className="text-[12.5px] text-[#157347]">Cubierta por existencias · {supplyLabel(alert.liveSupplyState)}</span>
                        ) : status === 'DISMISSED' ? (
                          <span className="px-3 py-1.5 rounded-[6px] bg-[#F3F4F6] text-[#6B7280] text-[12.5px] font-medium">
                            Descartada
                          </span>
                        ) : decisionProjects.includes(latestUpload.projectId) && (
                          <>
                            <button
                              type="button"
                              disabled={busy || alert.isHardGate}
                              onClick={() => void handleDecision(alert.id, 'dismiss')}
                              className="min-h-11 px-3 rounded-[6px] border border-[#D4D2C9] hover:bg-[#F3F4F6] text-[#4B525E] text-[12.5px] font-medium inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Descartar</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy || alert.isHardGate}
                              onClick={() => void handleDecision(alert.id, 'approve')}
                              className="min-h-11 px-3.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Autorizar despacho</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {alert.notificationNote && (
                      <p role="status" className="text-[12.5px] text-[#92400E]">{alert.notificationNote}</p>
                    )}
                    {visibleActions.length > 0 && (
                      <div className="pt-2.5 border-t border-[#ECEAE3] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[12.5px]">
                        {visibleActions.map((act) => {
                          const isCall =
                            act.action === 'call_warehouse' || act.action === 'call_manager';
                          const state = act.deliveryState;
                          const failed = act.status === 'error' || state === 'FAILED';
                          const badge = failed ? 'Error' : state === 'SIMULATED' ? 'Simulación'
                            : state === 'UNKNOWN' ? 'Sin confirmar' : state === 'PENDING' ? 'En cola'
                            : state === 'DELIVERED' ? 'Entregado' : state === 'SENT' ? 'Enviado'
                            : isCall ? (act.summary ? 'Completada' : 'Iniciada')
                            : act.replyText ? 'Respondido' : 'Sin confirmar';
                          const tone = failed ? 'bg-red-50 border-red-200 text-red-800'
                            : state === 'DELIVERED' ? 'bg-green-50 border-green-200 text-green-800'
                            : 'bg-slate-50 border-slate-200 text-slate-800';
                          return isCall ? (
                            <div
                              key={act.id}
                              className={tone + " border min-w-0 rounded-[6px] px-3 py-2 space-y-1"}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[#132347] inline-flex items-center gap-1.5">
                                  <PhoneCall className="w-3.5 h-3.5 text-[#1C3D8C] shrink-0" />
                                  Llamada · {act.targetName}
                                  {act.detail?.toLowerCase().includes('simul') && (
                                    <span className="px-1.5 py-0.2 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-medium">
                                      Simulada
                                    </span>
                                  )}
                                </span>
                                <span className="text-[11px] font-semibold whitespace-nowrap">
                                  {badge}
                                </span>
                              </div>
                              <p className="text-[#374151] line-clamp-2">
                                {act.summary || act.detail}
                              </p>
                              {act.transcript && act.transcript.length > 0 && (
                                <details className="text-[11.5px] pt-0.5">
                                  <summary className="cursor-pointer text-[#1C3D8C] hover:underline font-medium">
                                    Ver diálogo ({act.transcript.length})
                                  </summary>
                                  <div className="mt-1.5 space-y-1 pl-2 border-l-2 border-[#C5D4F2]">
                                    {act.transcript.map((turn, idx) => (
                                      <div key={idx}>
                                        <strong className="text-[#17191C]">
                                          {turn.role === 'assistant' ? 'Destraba' : act.targetName}:
                                        </strong>{' '}
                                        <span className="text-[#374151]">{turn.text}</span>
                                      </div>
                                    ))}
                                  </div>
                                </details>
                              )}
                            </div>
                          ) : (
                            <div
                              key={act.id}
                              className={tone + " border min-w-0 rounded-[6px] px-3 py-2 space-y-1"}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold inline-flex items-center gap-1.5">
                                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                                  WhatsApp · {act.targetName}
                                </span>
                                <span className="text-[11px] font-semibold whitespace-nowrap">
                                  {badge}
                                </span>
                              </div>
                              <p className="line-clamp-2">
                                {act.replyText ? `“${act.replyText}”` : act.detail}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
