import { useCallback, useEffect, useState } from 'react';
import { Activity, History, ChevronRight, PhoneCall, PhoneForwarded, PhoneOff, RefreshCw, CheckCircle2, AlertCircle } from 'lucide-react';
import { api, type ProjectItem } from '../lib/api';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { VoiceAvailability, voiceCallLabel, trialObjective } from './VoiceAvailability';

interface VoicePanelProps {
  projects: ProjectItem[];
  mode: 'sim' | 'real';
}

type VoiceStatusData = Awaited<ReturnType<typeof api.voiceStatus>>;

export function VoicePanel({ projects, mode }: VoicePanelProps) {
  const [status, setStatus] = useState<VoiceStatusData | null>();
  const [trialKey, setTrialKey] = useState('');
  const [to, setTo] = useState('+569');
  const [projectId, setProjectId] = useState<string>(projects[0]?.id || '');
  const [objective, setObjective] = useState(
    'Confirmar estado de avance y verificar si hay bloqueos críticos en obra.',
  );
  const [voice, setVoice] = useState('coral');
  const [calling, setCalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const data = await api.voiceStatus(trialKey);
      setStatus(data);
      if (trialKey && data.requiresTrialKey) {
        setTrialKey('');
        setError('La llave de ensayo no es válida.');
      }
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : 'No se pudo cargar estado de llamadas');
    }
  }, [trialKey]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const hasActive = status?.recentCalls?.some((c) =>
      ['initiating', 'queued', 'ringing', 'in-progress'].includes(c.status),
    );
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [status, loadStatus]);

  async function handleHangup(id: string) {
    try {
      await api.voiceHangup(id, trialKey);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo colgar la llamada');
    }
  }

  const modeChanged = status && mode !== status.transportMode;
  const canCall = !calling && status?.canCall && !modeChanged;

  async function handleCall(e: React.FormEvent) {
    e.preventDefault();
    if (!canCall) return;
    setError(null);
    setSuccessMsg(null);
    setCalling(true);
    try {
      await api.voiceCall({
        requestId: crypto.randomUUID(),
        to,
        transportMode: mode,
        projectId: projectId || undefined,
        objective: objective.trim() || undefined,
        voice,
      }, trialKey);
      setSuccessMsg(mode === 'sim' ? 'Simulación completada.' : 'Solicitud aceptada. Consulta el estado en el historial.');
      await loadStatus();
    } catch (err) {
      setError((err instanceof Error ? err.message : 'No se pudo confirmar la llamada.') + ' Revisa el historial antes de reintentar.');
      await loadStatus();
    } finally {
      setCalling(false);
    }
  }

  return (
    <div className="dx-dev-stack">
      <div className="dx-dev-columns">
        <div className="dx-card dx-dev-panel">
          <div className="dx-panel-heading">
            <div>
              <h2><PhoneCall size={19}/>
                {mode === 'sim' ? 'Simular llamada' : 'Iniciar llamada con GPT Live'}
              </h2>
              <p className="text-[13px] text-[#6B7280] mt-0.5">
                {mode === 'sim' ? 'Simulación de diálogo sin marcar el número.' : 'Llamada por Twilio en español de Chile.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleCall} className="dx-dev-form">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="voice-to" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Número destino (E.164)
                </label>
                <input
                  type="tel"
                  required
                  id="voice-to" value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="+56912345678"
                  className="w-full h-10 px-3 rounded-[6px] border border-[#D4D2C9] text-[14px] focus:outline-none focus:border-[#132347]"
                />
              </div>

              <div>
                <label htmlFor="voice-projectId" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Obra / Proyecto (contexto)
                </label>
                <select
                  id="voice-projectId" value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full h-10 px-3 rounded-[6px] border border-[#D4D2C9] text-[14px] bg-white focus:outline-none focus:border-[#132347]"
                >
                  <option value="">Sin proyecto específico</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="voice-objective" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                Objetivo de la llamada
              </label>
              <textarea
                rows={3}
                id="voice-objective" value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Ej: Consultar por entrega de hormigón en Torre A y si requieren destrabe de permiso."
                className="w-full px-3 py-2 rounded-[6px] border border-[#D4D2C9] text-[14px] focus:outline-none focus:border-[#132347]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <label htmlFor="voice-voice" className="text-[12px] font-medium text-[#4B525E]">Voz IA:</label>
                <select
                  id="voice-voice" value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  className="h-9 px-2.5 rounded-[6px] border border-[#D4D2C9] text-[13px] bg-white"
                >
                  <option value="coral">Coral</option>
                  <option value="alloy">Alloy</option>
                  <option value="ash">Ash</option>
                  <option value="sage">Sage</option>
                  <option value="verse">Verse</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={!canCall}
                className="dx-action"
              >
                <PhoneForwarded className="w-4 h-4" />
                <span>{calling ? 'Llamando...' : 'Llamar ahora'}</span>
              </button>
            </div>

            {modeChanged && <p role="alert">El modo de voz cambió. Recarga la página antes de llamar.</p>}
            {error && (
              <div className="p-3 rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[13px] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {successMsg && (
              <div className="p-3 rounded-[6px] bg-[#F0FDF4] border border-[#BBF7D0] text-[#166534] text-[13px] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
            )}
          </form>
        </div>

        <div className="dx-card dx-dev-panel dx-voice-status">
          <div className="dx-panel-heading">
            <h2><Activity size={19}/>Estado de voz</h2>
            <button
              type="button"
              onClick={loadStatus}
              className="dx-icon"
              title="Actualizar estado"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {status !== undefined && <VoiceAvailability status={status} onTrialKey={value => {
            setError(null);
            setProjectId('');
            setObjective(trialObjective);
            setTrialKey(value);
          }} />}
          {status === undefined ? (
            <ViewSkeleton view="rows" count={3} label="Cargando estado de voz…" />
          ) : !status ? null : status.transportMode === 'sim' ? (
            <p className="text-sm">Simulador activo. Las llamadas de prueba no usan la red telefónica.</p>
          ) : (
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Twilio Voice</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[12px] font-medium ${
                    status?.configured
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#FEE2E2] text-[#991B1B]'
                  }`}
                >
                  {status?.configured ? 'Configurado' : 'Incompleto'}
                </span>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">GPT Live</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[12px] font-medium ${
                    status?.openaiConfigured
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#FEF3C7] text-[#92400E]'
                  }`}
                >
                  {status?.openaiConfigured ? status.realtimeModel : 'Sin configurar'}
                </span>
              </div>

              <div className="pt-2 border-t border-[#ECEAE3] space-y-1.5">
                <div className="text-[12px] text-[#6B7280]">Número activo</div>
                <div className="font-mono text-[13px] font-medium text-[#17191C]">
                  {status?.phoneNumber || 'No visible'}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[12px] text-[#6B7280]">Webhook Entrante (TwiML)</div>
                <div className="font-mono text-[11px] bg-[#F6F5F1] p-2 rounded-[4px] break-all text-[#374151]">
                  {status?.incomingWebhookUrl || 'Origen HTTPS sin configurar'}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="dx-card dx-dev-panel dx-history">
        <div className="dx-panel-heading">
          <h2><History size={19}/>Intentos de llamada, transcripciones y eventos</h2>
          <button
            type="button"
            onClick={loadStatus}
            className="dx-refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Actualizar</span>
          </button>
        </div>
        {status === undefined ? (
          <ViewSkeleton view="rows" count={3} label="Cargando historial de llamadas…" />
        ) : !status ? (
          <p className="text-[13px] text-[#6B7280]">No se pudo consultar el historial de llamadas.</p>
        ) : !status.recentCalls?.length ? (
          <p className="text-[13px] text-[#6B7280]">
            Aún no hay llamadas registradas.
          </p>
        ) : (
          <div className="space-y-3">
            {status.recentCalls.map((c) => (
              <details
                key={c.id}
                className="dx-call"
                open={status.recentCalls[0]?.id === c.id}
              >
                <summary>
                  <ChevronRight size={17} aria-hidden="true"/>
                  <div>
                    <span className="font-medium text-[#17191C]">
                      {c.direction === 'inbound' ? 'Entrante' : c.to}
                      {c.projectName ? ` · ${c.projectName}` : ''}
                    </span>
                    <span className="ml-2 text-[11px] text-[#6B7280]">
                      ({c.transcript?.length || 0} mensajes · {c.logs?.length || 0} eventos)
                    </span>
                    {c.objective && (
                      <div className="text-[12px] text-[#6B7280] mt-0.5">{c.objective}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-right">
                    {['initiating', 'queued', 'ringing', 'in-progress'].includes(c.status) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          void handleHangup(c.id);
                        }}
                        className="px-2.5 py-1 rounded-[5px] min-h-11 bg-[#FEE2E2] hover:bg-[#FECACA] text-[#991B1B] text-[13px] font-medium inline-flex items-center gap-1"
                      >
                        <PhoneOff className="w-3 h-3" />
                        <span>Colgar</span>
                      </button>
                    )}
                    <div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          c.status === 'completed'
                            ? 'bg-[#DCFCE7] text-[#166534]'
                            : c.status === 'failed'
                              ? 'bg-[#FEE2E2] text-[#991B1B]'
                              : 'bg-[#e7f1f8] text-[#245e80]'
                        }`}
                      >
                        {voiceCallLabel(c.status)}
                      </span>
                      <div className="text-[11px] text-[#536b7a] mt-1">
                        {new Date(c.createdAt).toLocaleString('es-CL', { timeZone: 'America/Santiago' })}
                      </div>
                    </div>
                  </div>
                </summary>
                <div className="mt-1 text-xs break-all text-gray-600">Intento {c.id}</div>

                {(c.summary || c.endedReason) && (
                  <div className="mt-3 p-2.5 rounded-[6px] bg-white border border-[#E2E0D8] text-[12px] space-y-1">
                    {c.summary && (
                      <div>
                        <span className="font-semibold text-[#17191C]">Resumen IA: </span>
                        <span className="text-[#374151]">{c.summary}</span>
                      </div>
                    )}
                    {c.endedReason && (
                      <div className="text-[11px] text-[#6B7280]">
                        Cierre: {c.endedReason}
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-3 pt-3 border-t border-[#E2E0D8] grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div>
                    <div className="text-[12px] font-semibold text-[#17191C] mb-2">
                      Transcripción
                    </div>
                    {!c.transcript?.length ? (
                      <div className="text-[12px] text-[#6B7280]">Sin transcripción aún.</div>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {c.transcript.map((t, idx) => (
                          <div
                            key={idx}
                            className={`p-2 rounded-[6px] text-[12px] ${
                              t.role === 'assistant'
                                ? 'bg-[#e7f1f8] text-[#245e80]'
                                : 'bg-white border border-[#E2E0D8] text-[#17191C]'
                            }`}
                          >
                            <div className="text-[10px] font-semibold uppercase opacity-70 mb-0.5">
                              {t.role === 'assistant' ? 'Asistente IA' : 'Contacto'} ·{' '}
                              {new Date(t.timestamp).toLocaleTimeString('es-CL')}
                            </div>
                            <div>{t.text}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="text-[12px] font-semibold text-[#17191C] mb-2">
                      Logs de depuración
                    </div>
                    {!c.logs?.length ? (
                      <div className="text-[12px] text-[#6B7280]">Sin eventos registrados.</div>
                    ) : (
                      <div className="font-mono text-[11px] bg-[#edf5fa] text-[#162e3e] p-2.5 rounded-[6px] max-h-64 overflow-y-auto space-y-1">
                        {c.logs.map((l, idx) => (
                          <div key={idx} className="break-all">
                            <span className="text-[#536b7a]">
                              {new Date(l.timestamp).toLocaleTimeString('es-CL')}
                            </span>{' '}
                            <span className="text-[#245e80]">[{l.source}]</span>{' '}
                            <span className="text-[#a14000]">{l.event}</span>
                            {l.detail ? <span className="text-[#405866]"> — {l.detail}</span> : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
