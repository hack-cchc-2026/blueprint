import { useEffect, useState } from 'react';
import { Radio, ExternalLink, FileText, MessageSquare, Mic, RefreshCw, Send, Sparkles } from 'lucide-react';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { api, type ProjectItem, type WaMediaInfo, type WaMessageItem, type WaStatusResponse } from '../lib/api';

export function waDeliveryText(result: Awaited<ReturnType<typeof api.waSendStatus>>, mode?: 'real' | 'sim') {
  if (result.status === 'PENDING') return 'Mensaje en cola. Esperando confirmación de WhatsApp…';
  if (result.status === 'UNKNOWN') return 'Envío sin confirmar. Revisa WhatsApp antes de repetirlo.';
  if (result.status === 'FAILED') return 'Falló el envío. Revisa el número y la conexión antes de volver a intentar.';
  if (mode === 'sim') return 'Mensaje simulado. Ningún envío real.';
  return result.delivered ? 'Entregado al dispositivo del destinatario.' : 'WhatsApp confirmó el envío. Entrega sin verificar.';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const AI_SECTION_TITLE: Record<WaMediaInfo['kind'], string> = {
  image: 'Descripción IA de imagen',
  audio: 'Transcripción IA de audio',
  document: 'Resumen IA del documento',
};

export function WaMediaAttachment({ eventId, media }: { eventId: string; media: WaMediaInfo }) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(media.kind !== 'document');
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (media.kind === 'document') return;
    const controller = new AbortController();
    let createdUrl: string | null = null;
    setLoading(true);
    setLoadError(false);

    api
      .waMediaBlob(eventId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [eventId, media.kind]);

  async function openDocument() {
    setLoading(true);
    setLoadError(false);
    try {
      const blob = await api.waMediaBlob(eventId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2 pt-1">
      {media.kind === 'image' && (
        <div>
          {loading ? (
            <ViewSkeleton view="image" label="Cargando imagen…" />
          ) : loadError || !objectUrl ? (
            <p className="text-[12px] text-[#B42318]">No se pudo cargar la imagen adjunta.</p>
          ) : (
            <a href={objectUrl} target="_blank" rel="noopener noreferrer" className="inline-block">
              <img
                src={objectUrl}
                alt={media.aiText || media.filename}
                className="max-h-60 max-w-full rounded-[6px] border border-[#E2E0D8] bg-white object-contain"
              />
            </a>
          )}
        </div>
      )}

      {media.kind === 'audio' && (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-[12px] text-[#4B525E]">
            <Mic className="w-3.5 h-3.5 text-[#1C3D8C]" strokeWidth={1.75} />
            <span>{media.filename}</span>
            <span className="font-numeric text-[#6B7280]">({formatBytes(media.filesize)})</span>
          </div>
          {loading ? (
            <ViewSkeleton view="audio" label="Cargando audio…" />
          ) : loadError || !objectUrl ? (
            <p className="text-[12px] text-[#B42318]">No se pudo cargar el audio adjunto.</p>
          ) : (
            <audio controls src={objectUrl} className="w-full h-9" />
          )}
        </div>
      )}

      {media.kind === 'document' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[6px] bg-white border border-[#E2E0D8]">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 shrink-0 text-[#1C3D8C]" strokeWidth={1.75} />
            <span className="text-[13px] font-medium text-[#17191C] truncate">{media.filename}</span>
            <span className="text-[12px] font-numeric text-[#6B7280] shrink-0">
              {formatBytes(media.filesize)}
            </span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={openDocument}
            className="h-8 px-2.5 rounded-[5px] border border-[#C8C5BA] bg-[#F6F5F1] hover:bg-[#EFEDE7] text-[12px] font-medium text-[#17191C] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
            {loading ? 'Abriendo...' : 'Abrir PDF'}
          </button>
          {loadError && (
            <p className="w-full text-[12px] text-[#B42318]">No se pudo abrir el documento PDF.</p>
          )}
        </div>
      )}

      {media.caption && (
        <p className="text-[14px] text-[#17191C] whitespace-pre-wrap break-words">{media.caption}</p>
      )}

      {media.aiText ? (
        <div className="px-3 py-2 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] space-y-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#1C3D8C]">
            <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>{AI_SECTION_TITLE[media.kind]}</span>
          </div>
          <p className="text-[13px] text-[#17191C] whitespace-pre-wrap break-words">{media.aiText}</p>
        </div>
      ) : (
        <p className="text-[12px] text-[#6B7280]">
          {media.aiStatus === 'SKIPPED'
            ? 'Adjunto guardado sin análisis IA (configura OPENAI_API_KEY para habilitar descripciones y transcripciones).'
            : 'Adjunto guardado. No se pudo completar el análisis IA en este momento.'}
        </p>
      )}
    </div>
  );
}

const STATUS_BADGE: Record<string, { label: string; style: string }> = {
  CONNECTED: {
    label: 'WhatsApp conectado',
    style: 'bg-[#EDF7F1] border-[#B7E1C8] text-[#157347]',
  },
  QR_READY: {
    label: 'Falta vincular WhatsApp',
    style: 'bg-[#FDF3EC] border-[#F5CBB0] text-[#B84A0E]',
  },
  STARTING: {
    label: 'Iniciando sesión de WhatsApp...',
    style: 'bg-[#EBF0FA] border-[#C5D4F2] text-[#1C3D8C]',
  },
  AUTHENTICATING: {
    label: 'Confirmando vínculo...',
    style: 'bg-[#EBF0FA] border-[#C5D4F2] text-[#1C3D8C]',
  },
  DISCONNECTED: {
    label: 'Desconectado',
    style: 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]',
  },
  AUTH_FAILURE: {
    label: 'Error de autenticación',
    style: 'bg-[#FEF3F2] border-[#FECDCA] text-[#B42318]',
  },
  NOT_CONFIGURED: {
    label: 'Sin cuenta asignada',
    style: 'bg-[#EFEDE7] border-[#C8C5BA] text-[#4B525E]',
  },
  OFFLINE: {
    label: 'Esperando servicio de WhatsApp',
    style: 'bg-[#EFEDE7] border-[#C8C5BA] text-[#4B525E]',
  },
};

export function WhatsappPanel({ mode, projects }: { mode: 'real' | 'sim'; projects: ProjectItem[] }) {
  const [status, setStatus] = useState<WaStatusResponse | null>(null);
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0].id : '');
  const [messages, setMessages] = useState<WaMessageItem[]>();
  const [to, setTo] = useState('+569');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [refresh, setRefresh] = useState(0);
  const [statusError, setStatusError] = useState(false);
  const [messagesError, setMessagesError] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      await Promise.all([
        api.waStatus(signal).then(value => {
          if (controller.signal.aborted) return;
          setStatus(value);
          setStatusError(false);
        }).catch(() => {
          if (controller.signal.aborted) return;
          setStatus(null);
          setStatusError(true);
        }),
        api.waMessages(signal).then(value => {
          if (controller.signal.aborted) return;
          setMessages(value);
          setMessagesError(false);
        }).catch(() => {
          if (controller.signal.aborted) return;
          setMessagesError(true);
        }),
      ]);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!jobId) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    let timer: number;
    async function check(id: string) {
      try {
        const result = await api.waSendStatus(id, signal);
        if (controller.signal.aborted) return;
        if (result.status === 'PENDING') {
          timer = window.setTimeout(() => check(id), 1500);
          return;
        }
        if (result.status === 'SENT') setBody('');
        setFeedback(waDeliveryText(result, mode));
      } catch {
        if (controller.signal.aborted) return;
        setFeedback(waDeliveryText({ status: 'UNKNOWN' }));
      }
      setJobId(null);
    }
    void check(jobId);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [jobId, mode]);

  const busy = sending || !!jobId;
  const modeChanged = status && mode !== status.transportMode;
  const canSend = status?.readyToSend && projects.some(p => p.id === projectId) && !busy && !modeChanged &&
    /^\+?[0-9 ()-]+$/.test(to.trim()) && /^[1-9]\d{7,14}$/.test(to.replace(/\D/g, '')) && !!body.trim();

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    setSending(true);
    setFeedback(null);
    try {
      const job = await api.waSend(to, body, projectId, mode);
      setJobId(job.jobId);
      setFeedback('Mensaje en cola. Esperando confirmación de WhatsApp…');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  }

  const badge = STATUS_BADGE[status?.status || 'OFFLINE'] || STATUS_BADGE.OFFLINE;

  return (
    <div className="dx-dev-stack">
      <div className="dx-dev-columns dx-wa-columns">
        <div className="dx-card dx-dev-panel">
          <div className="dx-panel-heading">
            <h2><Radio size={19}/>Estado de la conexión</h2>
            <button type="button" className="dx-refresh" onClick={() => setRefresh(value => value + 1)}>
              <RefreshCw size={15} /> Actualizar
            </button>
          </div>
          {status && <div>
            <span className={`px-2.5 py-1 rounded-[4px] border text-[12px] font-medium ${badge.style}`}>
              {status.transportMode === 'sim' ? 'Simulador' : badge.label}
            </span>
          </div>}

          {statusError ? (
            <p role="alert" className="text-[13px] text-[#B42318]">
              No se pudo consultar la conexión. Se volverá a intentar automáticamente.
            </p>
          ) : !status ? (
            <ViewSkeleton view="rows" count={2} label="Cargando conexión de WhatsApp…" />
          ) : status.blockedReason ? (
            <p role="status" className="text-sm">{status.blockedReason}</p>
          ) : status?.canLink && status.qrDataUrl && status.status === 'QR_READY' ? (
            <div className="flex flex-col items-center p-4 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8]">
              <img
                src={status.qrDataUrl}
                alt="Código QR para vincular WhatsApp"
                className="w-80 max-w-full h-auto rounded-[6px] bg-white"
              />
              <p className="text-[13px] text-[#4B525E] mt-3 text-center">
                Abre WhatsApp en tu celular → <strong>Dispositivos vinculados</strong> →{' '}
                <strong>Vincular un dispositivo</strong> y apunta al código.
              </p>
            </div>
          ) : status?.status === 'CONNECTED' ? (
            <div className="p-4 rounded-[6px] bg-[#EDF7F1] border border-[#B7E1C8] text-[14px] text-[#157347]">
              {status.info ? <>Conectado como <strong>{status.info.pushname}</strong></> : 'WhatsApp conectado'}
              {status.info?.number ? (
                <span className="font-numeric"> (+{status.info.number})</span>
              ) : null}
              . La bandeja se actualiza automáticamente.
            </div>
          ) : (
            <div className="p-4 rounded-[6px] bg-[#F6F5F1] border border-[#E2E0D8] text-[13px] text-[#4B525E]">
              {status?.status === 'NOT_CONFIGURED'
                ? 'Esta constructora no tiene una cuenta de WhatsApp configurada.'
                : status?.status === 'QR_READY' && !status.canLink
                  ? 'Pide a un administrador de tu constructora que vincule el teléfono.'
                  : status?.status === 'DISCONNECTED' || status?.status === 'AUTH_FAILURE'
                    ? 'Se está intentando restablecer la conexión. Puede que debas volver a vincular el teléfono.'
                    : 'Esperando la conexión con WhatsApp. Esta vista se actualiza automáticamente.'}
            </div>
          )}

          {status?.canSend && (
            <form onSubmit={handleSend} className="dx-dev-form pt-4 border-t border-[#E2E0D8]">
              <h2>Enviar mensaje de prueba</h2>
              <label htmlFor="wa-project" className="text-xs font-medium text-[#4B525E] -mb-2">Obra del mensaje</label>
              <select id="wa-project" required disabled={busy} value={projectId}
                onChange={event => setProjectId(event.target.value)} className="w-full h-10 border rounded text-sm">
                <option value="">Selecciona la obra del mensaje</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
              </select>
              {modeChanged && <p role="alert">El modo de WhatsApp cambió. Recarga la página antes de enviar.</p>}
              {feedback && (
                <div role="status" className="px-3 py-2 rounded-[6px] bg-[#EBF0FA] border border-[#C5D4F2] text-[#1C3D8C] text-[13px]">
                  {feedback}
                </div>
              )}
              <div>
                <label htmlFor="wa-to" className="block text-[12px] font-medium text-[#4B525E] mb-1">
                  Número con código de país
                </label>
                <input
                  id="wa-to"
                  type="tel"
                  maxLength={40}
                  disabled={busy}
                  required
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="+56912345678"
                  className="w-full h-10 px-3 rounded-[6px] border border-[#C8C5BA] font-numeric"
                />
              </div>
              <div>
                <label htmlFor="wa-message" className="block text-[12px] font-medium text-[#4B525E] mb-1">Mensaje</label>
                <textarea
                  id="wa-message"
                  maxLength={2000}
                  disabled={busy}
                  required
                  rows={3}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Hola bodega, ¿llegaron los 15 WC de la OC-412?"
                  className="w-full p-3 rounded-[6px] border border-[#C8C5BA] text-[14px]"
                />
              </div>
              <button
                type="submit"
                disabled={!canSend}
                className="dx-action"
              >
                <Send className="w-4 h-4" strokeWidth={1.75} />
                {busy ? 'Enviando...' : 'Enviar por WhatsApp'}
              </button>
            </form>
          )}
        </div>

        <div className="dx-card dx-dev-panel">
          <div className="dx-panel-heading">
            <h2><MessageSquare size={19}/>Últimos mensajes recibidos{messages && ` (${messages.length})`}</h2>
          </div>
          {messagesError && (
            <p role="alert" className="text-[13px] text-[#B42318]">No se pudo actualizar la bandeja de mensajes.</p>
          )}
          {!messages && !messagesError ? (
            <ViewSkeleton view="rows" label="Cargando mensajes…" />
          ) : !messagesError && messages?.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-[13px] text-[#6B7280] py-10">
              No hay mensajes de WhatsApp disponibles para tu cuenta.
            </div>
          ) : (
            <div className="dx-dev-messages">
              {messages?.map((m) => (
                <div
                  key={m.id}
                  className="space-y-1"
                >
                  <div className="flex flex-wrap gap-2 items-center justify-between text-[12px] text-[#4B525E]">
                    <span className="font-medium text-[#17191C]">
                      {m.senderName || m.senderRef}
                      {m.channel === 'WHATSAPP_GROUP' && m.extractedJson?.chatName && (
                        <span className="font-normal"> · {m.extractedJson.chatName}</span>
                      )}
                    </span>
                    <span className="font-numeric">
                      {new Date(m.capturedAt).toLocaleString('es-CL')}
                    </span>
                  </div>
                  {m.extractedJson?.media ? (
                    <WaMediaAttachment eventId={m.id} media={m.extractedJson.media} />
                  ) : (
                    <p className="text-[14px] text-[#17191C] whitespace-pre-wrap break-words">{m.rawText}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
