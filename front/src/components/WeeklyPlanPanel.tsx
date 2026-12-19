import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  MessageSquare,
  PhoneCall,
  Upload,
  X,
} from 'lucide-react';
import { api, type ProjectItem, type WeeklyUploadRecord } from '../lib/api';

interface WeeklyPlanPanelProps {
  projects: ProjectItem[];
}

export function WeeklyPlanPanel({ projects }: WeeklyPlanPanelProps) {
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploads, setUploads] = useState<WeeklyUploadRecord[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!projectId && projects[0]?.id) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await api.listWeeklyAlerts();
      setUploads(data);
    } catch {
      // ignore initial error
    }
  }, []);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !projectId) return;
    setUploading(true);
    setError(null);
    try {
      await api.uploadWeeklyPlan(projectId, file, true);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadAlerts();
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
    const key = `${alertId}:${action}`;
    setBusyKey(key);
    setError(null);
    try {
      await api.executeWeeklyAlertAction(alertId, action);
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción.');
    } finally {
      setBusyKey(null);
    }
  }

  const latestUpload = uploads[0];

  return (
    <div className="space-y-5 mb-8">
      {/* Slim 1-bar Upload Strip */}
      <form
        onSubmit={handleUpload}
        className="bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-3 flex flex-wrap items-center gap-3"
      >
        <div className="flex items-center gap-2 text-[13px] font-semibold text-[#132347] mr-1">
          <Bot className="w-4 h-4 text-[#1C3D8C]" />
          <span>Plan semanal</span>
        </div>

        <select
          aria-label="Obra"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-9 px-2.5 rounded-[6px] border border-[#D4D2C9] bg-white text-[13px] min-w-[210px]"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </select>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          required
          aria-label="Archivo de planificación semanal"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
          className="h-9 flex-1 min-w-[200px] px-2 py-1 rounded-[6px] border border-[#D4D2C9] bg-[#FAF9F6] text-[12.5px]"
        />

        <button
          type="submit"
          disabled={uploading || !file || !projectId}
          className="h-9 px-4 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{uploading ? 'Agente operando...' : 'Subir plan'}</span>
        </button>
      </form>

      {error && (
        <div className="px-3.5 py-2.5 rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[13px]">
          {error}
        </div>
      )}

      {/* Scannable Preventive Alerts */}
      {latestUpload && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-[12.5px] text-[#4B525E] px-0.5">
            <span>
              <strong className="text-[#17191C]">{latestUpload.projectName}</strong> · Plan v
              {latestUpload.planVersionNumber} · {latestUpload.rowCount} partidas
            </span>
            <span className="font-medium text-[#92400E]">
              {latestUpload.alertCount} traba(s) detectada(s)
            </span>
          </div>

          {latestUpload.alerts.length === 0 ? (
            <div className="bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-3 text-[13px] text-[#157347] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>Sin quiebres de material para esta semana.</span>
            </div>
          ) : (
            <div className="space-y-3">
              {latestUpload.alerts.map((alert) => {
                const callAction = alert.actions.find(
                  (a) => a.action === 'call_warehouse' || a.action === 'call_manager',
                );
                const waAction = alert.actions.find(
                  (a) => a.action === 'whatsapp_manager' && a.targetPhone !== 'Plataforma',
                );
                const status = alert.resolutionStatus || 'PENDING_APPROVAL';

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
                            Faltan {alert.shortageQty} {alert.unit} · {alert.materialName}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[#374151]">
                            Bodega: {alert.availableQty} / {alert.requiredQty}
                          </span>
                          {alert.erpCheck.poNumber ? (
                            <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] font-medium">
                              {alert.erpCheck.poNumber}
                              {alert.erpCheck.dispatchRequested === false
                                ? ' · sin despacho'
                                : ' · en tránsito'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E]">
                              Sin OC en ERP
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded bg-[#F3F4F6] text-[#4B525E]">
                            Inicio {alert.plannedStart}
                          </span>
                        </div>
                      </div>

                      {/* Human-in-the-loop single decision */}
                      <div className="flex items-center gap-2 shrink-0">
                        {status === 'APPROVED' ? (
                          <span className="px-3 py-1.5 rounded-[6px] bg-[#DCFCE7] text-[#166534] text-[12.5px] font-semibold inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Aprobado</span>
                          </span>
                        ) : status === 'DISMISSED' ? (
                          <span className="px-3 py-1.5 rounded-[6px] bg-[#F3F4F6] text-[#6B7280] text-[12.5px] font-medium">
                            Descartada
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busyKey === `${alert.id}:dismiss`}
                              onClick={() => void handleDecision(alert.id, 'dismiss')}
                              className="h-9 px-3 rounded-[6px] border border-[#D4D2C9] hover:bg-[#F3F4F6] text-[#4B525E] text-[12.5px] font-medium inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Descartar</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `${alert.id}:approve`}
                              onClick={() => void handleDecision(alert.id, 'approve')}
                              className="h-9 px-3.5 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Autorizar despacho</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Compact Autonomous Agent Activity Strip */}
                    {(callAction || waAction) && (
                      <div className="pt-2.5 border-t border-[#ECEAE3] grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12.5px]">
                        {callAction && (
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[6px] px-3 py-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#132347] inline-flex items-center gap-1.5">
                                <PhoneCall className="w-3.5 h-3.5 text-[#1C3D8C]" />
                                Bodega · {callAction.targetName}
                              </span>
                              <span className="text-[11px] text-[#157347] font-medium">
                                ✓ Verificado
                              </span>
                            </div>
                            <p className="text-[#374151] line-clamp-2">
                              {callAction.summary || callAction.detail}
                            </p>
                            {callAction.transcript && callAction.transcript.length > 0 && (
                              <details className="text-[11.5px] pt-0.5">
                                <summary className="cursor-pointer text-[#1C3D8C] hover:underline font-medium">
                                  Ver diálogo ({callAction.transcript.length})
                                </summary>
                                <div className="mt-1.5 space-y-1 pl-2 border-l-2 border-[#C5D4F2]">
                                  {callAction.transcript.map((turn, idx) => (
                                    <div key={idx}>
                                      <strong className="text-[#17191C]">
                                        {turn.role === 'assistant' ? 'Destraba' : callAction.targetName}:
                                      </strong>{' '}
                                      <span className="text-[#374151]">{turn.text}</span>
                                    </div>
                                  ))}
                                </div>
                              </details>
                            )}
                          </div>
                        )}

                        {waAction && (
                          <div className="bg-[#F0FDF4] border border-[#BBF7D0] rounded-[6px] px-3 py-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#166534] inline-flex items-center gap-1.5">
                                <MessageSquare className="w-3.5 h-3.5" />
                                WhatsApp · {waAction.targetName}
                              </span>
                              <span className="text-[11px] text-[#157347] font-medium">
                                ✓ Avisado
                              </span>
                            </div>
                            <p className="text-[#14532D] line-clamp-2">
                              {waAction.replyText ? `“${waAction.replyText}”` : waAction.detail}
                            </p>
                          </div>
                        )}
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
