import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneOff,
  Play,
  Pause,
  RefreshCw,
  Sparkles,
  Volume2,
  Plus,
} from 'lucide-react';
import { api, type ProjectItem, type TenantUserItem } from '../lib/api';

interface CallsInboxPanelProps {
  projects: ProjectItem[];
  users: TenantUserItem[];
}

type VoiceStatusData = Awaited<ReturnType<typeof api.voiceStatus>>;
type VoiceCallItem = VoiceStatusData['recentCalls'][number];

function normalizePhoneKey(raw?: string | null): string {
  return (raw || '').replace(/[^\d]/g, '').slice(-9);
}

const WAVEFORM_BARS = [18, 32, 24, 42, 28, 48, 36, 22, 40, 30, 46, 26, 38, 20, 34, 44, 28, 36, 22, 30, 42, 26, 18, 28];

export function CallsInboxPanel({ projects, users }: CallsInboxPanelProps) {
  const [status, setStatus] = useState<VoiceStatusData | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [playingVisual, setPlayingVisual] = useState(false);
  const [showDialer, setShowDialer] = useState(false);
  const [to, setTo] = useState('');
  const [projectId, setProjectId] = useState(projects[0]?.id || '');
  const [objective, setObjective] = useState(
    'Confirmar estado de avance y verificar disponibilidad de materiales en bodega.',
  );
  const [calling, setCalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const data = await api.voiceStatus();
      setStatus(data);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const timer = setInterval(() => void loadStatus(), 4000);
    return () => clearInterval(timer);
  }, [loadStatus]);

  useEffect(() => {
    if (!projectId && projects[0]?.id) setProjectId(projects[0].id);
  }, [projectId, projects]);

  const userByPhone = useMemo(() => {
    const map = new Map<string, TenantUserItem>();
    for (const u of users) {
      const k = normalizePhoneKey(u.phone);
      if (k) map.set(k, u);
    }
    return map;
  }, [users]);

  const calls = status?.recentCalls || [];

  useEffect(() => {
    if (!selectedId && calls.length > 0) {
      setSelectedId(calls[0].id);
    }
  }, [selectedId, calls]);

  useEffect(() => {
    setPlayingVisual(false);
  }, [selectedId]);

  const activeCall: VoiceCallItem | null =
    calls.find((c) => c.id === selectedId) || calls[0] || null;

  function resolveContactLabel(call: VoiceCallItem): { title: string; subtitle: string } {
    const targetPhone = call.direction === 'inbound' ? call.from : call.to;
    const matched = userByPhone.get(normalizePhoneKey(targetPhone));
    if (matched) {
      return { title: matched.fullName, subtitle: targetPhone };
    }
    return {
      title: call.direction === 'inbound' ? 'Llamada entrante' : targetPhone,
      subtitle: call.projectName || targetPhone,
    };
  }

  async function handleStartCall(e: React.FormEvent) {
    e.preventDefault();
    if (!to.trim()) return;
    setCalling(true);
    setError(null);
    try {
      const res = await api.voiceCall({
        to: to.trim(),
        projectId: projectId || undefined,
        objective: objective.trim() || undefined,
      });
      setShowDialer(false);
      await loadStatus();
      setSelectedId(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar la llamada.');
    } finally {
      setCalling(false);
    }
  }

  async function handleHangup(id: string) {
    try {
      await api.voiceHangup(id);
      await loadStatus();
    } catch {
      // ignore
    }
  }

  const estimatedDuration = activeCall
    ? `0:${String(Math.min(59, Math.max(12, (activeCall.transcript?.length || 2) * 8))).padStart(2, '0')}`
    : '0:00';

  return (
    <div className="bg-white overflow-hidden flex flex-col lg:flex-row flex-1 min-h-0 h-full w-full">
      {/* Left Sidebar - Call History */}
      <aside className="w-full lg:w-[330px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#E2E0D8] flex flex-col min-h-0 bg-white max-h-[240px] lg:max-h-none">
        <div className="h-14 px-4 bg-[#132347] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <PhoneCall className="w-5 h-5" />
            <span className="font-semibold text-[15px]">Llamadas de obra</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowDialer((v) => !v)}
              className="h-8 px-2.5 rounded-[6px] bg-[#24407D] hover:bg-[#2F529E] text-[12px] font-medium inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Llamar</span>
            </button>
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="p-1.5 rounded hover:bg-white/10"
              title="Actualizar llamadas"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showDialer && (
          <form
            onSubmit={handleStartCall}
            className="p-3.5 border-b border-[#E2E0D8] bg-[#F8F9FA] space-y-2.5"
          >
            <div>
              <label className="block text-[11px] font-medium text-[#4B525E] mb-1">
                Contacto del equipo o número
              </label>
              <select
                value={to}
                onChange={(e) => setTo(e.target.value)}
                required
                className="w-full h-9 px-2.5 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              >
                <option value="">Selecciona a quién llamar...</option>
                {users
                  .filter((u) => u.phone)
                  .map((u) => (
                    <option key={u.id} value={u.phone || ''}>
                      {u.fullName} ({u.phone})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#4B525E] mb-1">Obra</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full h-9 px-2.5 rounded-[6px] border border-[#C8C5BA] bg-white text-[13px]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#4B525E] mb-1">
                Objetivo
              </label>
              <textarea
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                className="w-full p-2 rounded-[6px] border border-[#C8C5BA] bg-white text-[12px]"
              />
            </div>
            {error && <div className="text-[12px] text-[#B42318]">{error}</div>}
            <button
              type="submit"
              disabled={calling || !to}
              className="w-full h-9 rounded-[6px] bg-[#132347] hover:bg-[#1C3263] disabled:opacity-50 text-white text-[13px] font-medium"
            >
              {calling ? 'Conectando llamada...' : 'Iniciar llamada ahora'}
            </button>
          </form>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-[#F0EFEA]">
          {calls.length === 0 ? (
            <div className="p-5 text-[13px] text-[#6B7280] text-center">
              Aún no hay llamadas registradas.
            </div>
          ) : (
            calls.map((c) => {
              const info = resolveContactLabel(c);
              const selected = activeCall?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full px-3.5 py-3 flex items-start gap-3 text-left transition-colors ${
                    selected ? 'bg-[#EBF0FA]' : 'hover:bg-[#F6F5F1]'
                  }`}
                >
                  <div className="w-9 h-9 rounded-full bg-[#EBF0FA] text-[#132347] flex items-center justify-center shrink-0 mt-0.5">
                    {c.direction === 'inbound' ? (
                      <PhoneIncoming className="w-4 h-4" />
                    ) : (
                      <PhoneOutgoing className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[14px] text-[#17191C] truncate">
                        {info.title}
                      </span>
                      <span className="text-[11px] text-[#6B7280] shrink-0">
                        {new Date(c.createdAt).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#4B525E] truncate">
                      {c.projectName || info.subtitle}
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                          c.status === 'completed'
                            ? 'bg-[#DCFCE7] text-[#166534]'
                            : c.status === 'failed'
                              ? 'bg-[#FEE2E2] text-[#991B1B]'
                              : 'bg-[#FEF3C7] text-[#92400E]'
                        }`}
                      >
                        {c.status === 'completed' ? 'Completada' : c.status}
                      </span>
                      <span className="text-[11px] text-[#6B7280]">
                        {c.transcript?.length || 0} turnos
                      </span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Call Detail & Transcript */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#F6F5F1]">
        {activeCall ? (
          <>
            <header className="px-5 py-3.5 bg-white border-b border-[#E2E0D8] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <div className="font-semibold text-[15px] text-[#17191C]">
                  {resolveContactLabel(activeCall).title}
                </div>
                <div className="text-[12px] text-[#6B7280]">
                  {activeCall.projectName ? `${activeCall.projectName} · ` : ''}
                  {activeCall.to} · {new Date(activeCall.createdAt).toLocaleString('es-CL')}
                </div>
              </div>
              {['initiating', 'queued', 'ringing', 'in-progress'].includes(activeCall.status) && (
                <button
                  type="button"
                  onClick={() => void handleHangup(activeCall.id)}
                  className="h-8 px-3 rounded-[6px] bg-[#FEE2E2] hover:bg-[#FECACA] text-[#991B1B] text-[12px] font-medium inline-flex items-center gap-1.5"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  <span>Colgar</span>
                </button>
              )}
            </header>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Visual Audio Recording Strip (UI icon only, no audio generation) */}
              <div className="bg-white border border-[#E2E0D8] rounded-[8px] px-4 py-3 flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => setPlayingVisual((v) => !v)}
                  className="w-10 h-10 rounded-full bg-[#132347] hover:bg-[#1C3263] text-white flex items-center justify-center shrink-0 transition-colors"
                  aria-label={playingVisual ? 'Pausar grabación' : 'Reproducir grabación'}
                  title="Registro de audio de la llamada"
                >
                  {playingVisual ? (
                    <Pause className="w-4 h-4" />
                  ) : (
                    <Play className="w-4 h-4 ml-0.5" />
                  )}
                </button>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between text-[12px] mb-1">
                    <span className="font-medium text-[#17191C] inline-flex items-center gap-1.5">
                      <Volume2 className="w-3.5 h-3.5 text-[#1C3D8C]" />
                      Audio de la llamada
                    </span>
                    <span className="font-mono text-[11px] text-[#6B7280]">
                      {estimatedDuration}
                    </span>
                  </div>
                  <div className="flex items-end gap-1 h-7">
                    {WAVEFORM_BARS.map((h, i) => (
                      <span
                        key={i}
                        style={{ height: `${Math.round((h / 48) * 100)}%` }}
                        className={`flex-1 rounded-full transition-colors ${
                          playingVisual && i < 12 ? 'bg-[#1C3D8C]' : 'bg-[#CBD5E1]'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* AI Summary */}
              {activeCall.summary && (
                <div className="bg-[#EBF0FA] border border-[#C5D4F2] rounded-[8px] p-4 space-y-1">
                  <div className="text-[12px] font-semibold text-[#132347] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Resumen de la llamada
                  </div>
                  <p className="text-[13.5px] text-[#17191C]">{activeCall.summary}</p>
                  {activeCall.endedReason && (
                    <div className="text-[11.5px] text-[#4B525E]">
                      Cierre: {activeCall.endedReason}
                    </div>
                  )}
                </div>
              )}

              {/* Transcript dialogue */}
              <div className="space-y-2.5">
                <div className="text-[12px] font-semibold uppercase tracking-wide text-[#6B7280]">
                  Transcripción
                </div>
                {!activeCall.transcript?.length ? (
                  <div className="bg-white border border-[#E2E0D8] rounded-[8px] p-4 text-[13px] text-[#6B7280]">
                    Sin transcripción registrada todavía.
                  </div>
                ) : (
                  activeCall.transcript.map((turn, idx) => (
                    <div
                      key={idx}
                      className={`flex ${turn.role === 'assistant' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-[8px] px-3.5 py-2.5 text-[13.5px] leading-snug border ${
                          turn.role === 'assistant'
                            ? 'bg-[#132347] text-white border-[#132347]'
                            : 'bg-white text-[#17191C] border-[#E2E0D8]'
                        }`}
                      >
                        <div
                          className={`text-[11px] font-semibold mb-0.5 ${
                            turn.role === 'assistant' ? 'text-[#93C5FD]' : 'text-[#1C3D8C]'
                          }`}
                        >
                          {turn.role === 'assistant'
                            ? 'Destraba IA'
                            : resolveContactLabel(activeCall).title}
                        </div>
                        <div>{turn.text}</div>
                        <div
                          className={`text-[10.5px] mt-1 text-right ${
                            turn.role === 'assistant' ? 'text-[#9FB0CE]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          {new Date(turn.timestamp).toLocaleTimeString('es-CL', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-[14px] text-[#6B7280]">
            Selecciona una llamada para ver su audio y transcripción.
          </div>
        )}
      </section>
    </div>
  );
}
