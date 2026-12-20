import { matchesQuery } from '../industrial/FilterField';
import { useInboxDetail } from '../industrial/useInboxDetail';
import { ViewSkeleton } from '../industrial/ViewSkeleton';
import { prefersReducedMotion } from '../industrial/motion';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  User,
} from 'lucide-react';
import { WaMediaAttachment, waDeliveryText } from './WhatsappPanel';
import {
  api,
  PROJECT_ROLE_TEXT,
  type ProjectItem,
  type TenantUserItem,
  type WaMessageItem,
  type WaMediaInfo,
  type WaStatusResponse,
} from '../lib/api';

interface WhatsappWebPanelProps {
  users: TenantUserItem[];
  projects: ProjectItem[];
}

interface ChatBubble {
  id: string;
  direction: 'outbound' | 'inbound';
  text: string;
  timestamp: string;
  senderName: string;
  delivered?: boolean;
  projectCode?: string;
  media?: WaMediaInfo;
}

interface ChatThread {
  key: string;
  phone: string;
  projectId?: string;
  readOnly?: string;
  name: string;
  roleLabel: string;
  messages: ChatBubble[];
  lastTimestamp: string;
  lastPreview: string;
}

const WA_BOLD_SPLIT_RE = /(\*[^*]+\*)/g;
const WHITESPACE_SPLIT_RE = /\s+/;
const OUTBOUND_PREFIX_RE = /^Destraba\s*→\s*/;
const ASTERISK_RE = /\*/g;

function normalizePhoneKey(raw?: string | null): string {
  // Provider LIDs and group IDs are opaque. Only a direct c.us address contains a phone.
  const number = (raw ?? '').trim().replace(/@c\.us$/, '').replace(/[ ()-]/g, '');
  return /^\+?[1-9]\d{7,14}$/.test(number) ? number.replace(/^\+/, '') : '';
}

function renderWaText(text: string) {
  return text.split('\n').map((line, lineIdx) => {
    const parts = line.split(WA_BOLD_SPLIT_RE);
    return (
      <div key={lineIdx} className={line.trim() === '' ? 'h-1.5' : undefined}>
        {parts.map((part, i) =>
          part.startsWith('*') && part.endsWith('*') && part.length > 2 ? (
            <strong key={i} className="font-semibold">
              {part.slice(1, -1)}
            </strong>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </div>
    );
  });
}

function initials(name: string): string {
  return name
    .split(WHITESPACE_SPLIT_RE)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export function WhatsappWebPanel({ users, projects }: WhatsappWebPanelProps) {
  const [messages, setMessages] = useState<WaMessageItem[]>();
  const [status, setStatus] = useState<WaStatusResponse | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [projectByThread, setProjectByThread] = useState<Record<string, string>>({});
  const [messagesError, setMessagesError] = useState(false);
  const [mode, setMode] = useState<WaStatusResponse['transportMode']>();
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingKey, setSendingKey] = useState('');
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const messagesBox = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const previousThread = useRef('');
  const poll = useRef<AbortController | null>(null);
  const send = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    poll.current?.abort();
    const controller = new AbortController();
    poll.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    await Promise.all([
      api.waStatus(signal).then(st => {
        if (controller.signal.aborted) return;
        setStatus(st);
        if (!st.canLink || st.status !== 'QR_READY') setShowLink(false);
        setMode(st.transportMode);
        setStatusError(false);
      }).catch(() => {
        if (controller.signal.aborted) return;
        setStatus(null);
        setStatusError(true);
      }),
      api.waMessages(signal).then(msgs => {
        if (controller.signal.aborted) return;
        setMessages(msgs);
        setMessagesError(false);
      }).catch(() => {
        if (!controller.signal.aborted) setMessagesError(true);
      }),
    ]);
  }, []);

  useEffect(() => {
    let closed = false;
    let timer: number;
    async function refresh() {
      await loadData();
      if (!closed) timer = window.setTimeout(refresh, 5000);
    }
    void refresh();
    const onSse = () => void loadData();
    window.addEventListener('destraba:sse-event', onSse);
    return () => {
      closed = true;
      clearTimeout(timer);
      poll.current?.abort();
      send.current?.abort();
      window.removeEventListener('destraba:sse-event', onSse);
    };
  }, [loadData]);

  // Wait for the channel mode before showing messages or empty team threads.
  const loading = (!status && !statusError) || (!messages && !messagesError);
  const threads = useMemo<ChatThread[]>(() => {
    if (loading) return [];
    const map = new Map<string, ChatThread>();

    // Seed threads from constructora team members with phones
    for (const u of users) {
      if (!u.phone || !u.isActive) continue;
      const key = normalizePhoneKey(u.phone);
      if (!key) continue;
      const roleLabel =
        u.projectRoles[0]
          ? `${PROJECT_ROLE_TEXT[u.projectRoles[0].role] || u.projectRoles[0].role}${u.projectRoles[0].projectName ? ` · ${u.projectRoles[0].projectName}` : ''}`
          : 'Equipo de constructora';
      map.set(key, {
        key,
        phone: u.phone,
        projectId: u.projectRoles.length === 1 ? u.projectRoles[0].projectId : undefined,
        name: u.fullName,
        roleLabel,
        messages: [],
        lastTimestamp: '',
        lastPreview: messages ? 'Sin mensajes todavía' : 'Mensajes no disponibles',
      });
    }

    // Add messages chronologically
    const ordered = (messages ?? []).toSorted(
      (a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime(),
    );

    for (const msg of ordered) {
      const extracted = msg.extractedJson;
      if (mode && !!extracted?.simulated !== (mode === 'sim')) continue;
      const isGroup = msg.channel === 'WHATSAPP_GROUP';
      const isOutbound = extracted?.direction === 'outbound';
      const address = isOutbound ? extracted.to : msg.senderRef;
      const digits = isGroup ? '' : normalizePhoneKey(address);
      const key = isGroup ? 'group:' + (extracted?.chatId || msg.id) : digits || 'unknown:' + address;

      let thread = map.get(key);
      if (!thread) {
        const displayName = isGroup
          ? extracted?.chatName || 'Grupo de WhatsApp'
          : (msg.senderName || '').replace(OUTBOUND_PREFIX_RE, '') || address;
        thread = {
          key,
          phone: digits ? '+' + digits : '',
          readOnly: isGroup ? 'Grupo de solo lectura' : !digits ? 'Número de teléfono desconocido' : undefined,
          name: displayName || 'Contacto WhatsApp',
          roleLabel: isGroup ? 'Grupo de WhatsApp' : 'Contacto externo',
          messages: [],
          lastTimestamp: '',
          lastPreview: '',
        };
        map.set(key, thread);
      }

      if (thread.messages.length === 0) thread.projectId = msg.projectId ?? undefined;
      else if (thread.projectId !== msg.projectId) thread.projectId = undefined;
      thread.messages.push({
        id: msg.id,
        direction: isOutbound ? 'outbound' : 'inbound',
        text: msg.rawText,
        timestamp: msg.capturedAt,
        senderName: isOutbound ? 'Destraba' : msg.senderName || msg.senderRef,
        delivered: extracted?.delivered,
        projectCode: projects.find(p => p.id === msg.projectId)?.code,
        media: extracted?.media,
      });
      thread.lastTimestamp = msg.capturedAt;
      thread.lastPreview = msg.rawText.replace(ASTERISK_RE, '').split('\n')[0] || '';
    }

    return Array.from(map.values()).toSorted((a, b) => {
      if (a.lastTimestamp && !b.lastTimestamp) return -1;
      if (!a.lastTimestamp && b.lastTimestamp) return 1;
      return b.lastTimestamp.localeCompare(a.lastTimestamp);
    });
  }, [loading, users, messages, mode, projects]);

  const deferredSearch = useDeferredValue(search);

  const filteredThreads = useMemo(() => {
    return threads.filter(t => matchesQuery(deferredSearch, [t.name, t.phone, t.roleLabel]));
  }, [threads, deferredSearch]);

  const threadByKey = useMemo(
    () => new Map(threads.map((t) => [t.key, t])),
    [threads],
  );

  const selection = threadByKey.get(selectedKey);
  const inbox = useInboxDetail(selection?.key ?? '');
  const activeThread = selection || threads[0] || null;
  const threadKey = mode + ':' + activeThread?.key;
  const selectedProject = projectByThread[threadKey] ?? activeThread?.projectId ?? (projects.length === 1 ? projects[0].id : '');
  const projectId = projects.some(p => p.id === selectedProject) ? selectedProject : '';
  const draftKey = threadKey + ':' + projectId;
  const draft = drafts[draftKey] ?? '';
  const canSend = status?.readyToSend && !!projectId &&
    !activeThread?.readOnly && !!draft.trim() && !sendingKey;

  const draftThreads = useMemo(() => new Set(Object.keys(drafts).filter(key => drafts[key].trim())
    .map(key => key.slice(0, key.lastIndexOf(':')))), [drafts]);

  // Keep the user's place while they are reading older messages.
  const lastMessage = activeThread?.messages.at(-1);
  useLayoutEffect(() => {
    const box = messagesBox.current;
    const viewKey = threadKey + ':' + inbox.detail;
    const changed = previousThread.current !== viewKey;
    if (!box?.clientHeight) { previousThread.current = ''; return; }
    previousThread.current = viewKey;
    if (changed || pinned.current || lastMessage?.direction === 'outbound') {
      box.scrollTo({ top: box.scrollHeight, behavior: changed || prefersReducedMotion() ? 'instant' : 'smooth' });
    }
  }, [threadKey, lastMessage?.id, inbox.detail]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeThread || !canSend || send.current) return;
    const controller = new AbortController();
    send.current = controller;
    setSendingKey(draftKey);
    const report = (value: string) => setFeedback(old => ({ ...old, [draftKey]: value }));
    report('Esperando confirmación de WhatsApp…');
    let queued = false;
    try {
      const { jobId } = await api.waSend(activeThread.phone, draft.trim(), projectId, mode);
      queued = true;
      report(waDeliveryText({ status: 'PENDING' }));
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
      while (!controller.signal.aborted) {
        const result = await api.waSendStatus(jobId, signal);
        if (result.status === 'PENDING') {
          await new Promise(resolve => window.setTimeout(resolve, 750));
          continue;
        }
        report(waDeliveryText(result, mode));
        if (result.status === 'SENT') {
          setDrafts(old => ({ ...old, [draftKey]: '' }));
          void loadData();
        }
        break;
      }
    } catch (err) {
      if (!controller.signal.aborted) report(!queued && err instanceof Error
        ? err.message : waDeliveryText({ status: 'UNKNOWN' }));
    } finally {
      send.current = null;
      setSendingKey('');
    }
  }

  return (
    <div data-detail={inbox.detail} className="dx-conversations bg-white overflow-hidden flex flex-col lg:flex-row flex-1 min-h-0 h-full w-full">
      {(status?.blockedReason || status?.status === 'QR_READY') && <div className="dx-link-status">
        {status?.blockedReason && <p className="p-3 bg-amber-50 text-sm">{status.blockedReason}</p>}
        {status?.status === 'QR_READY' && (
          <div className="p-3 bg-amber-50 text-sm overflow-y-auto shrink-0">
            <p className="font-semibold">Falta vincular WhatsApp</p>
            {status.canLink && status.qrDataUrl ? <>
              <button type="button" className="underline py-2" onClick={() => setShowLink(!showLink)}>
                {showLink ? 'Ocultar código QR' : 'Vincular WhatsApp'}
              </button>
              {showLink && <>
                <p>Desde Dispositivos vinculados en el teléfono de trabajo, escanea el código.</p>
                <img src={status.qrDataUrl} alt="Código QR para vincular WhatsApp" className="w-64 max-w-full" />
              </>}
            </> : !status.blockedReason && <p>Pide a administración que vincule el teléfono de trabajo.</p>}
          </div>
        )}
      </div>}
      <aside className="w-full lg:w-[320px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#E2E0D8] flex flex-col min-h-0 bg-white">
        <div className="h-14 px-4 dx-channel flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5" />
            <span className="font-semibold text-[15px]">WhatsApp de obra</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[11px] bg-[#E9F5F2] text-[#206849]">
              {statusError ? 'Sin conexión' : status?.status === 'QR_READY' ? 'Vínculo pendiente' : mode === 'sim' ? 'Simulador' :
                status?.status === 'CONNECTED' ? 'En línea' : status ? 'Sin conexión' : 'Cargando…'}
            </span>
            <button
              type="button"
              onClick={() => void loadData()}
              className="p-1 rounded hover:bg-white/10"
              title="Actualizar chats"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-2.5 border-b border-[#ECEAE3] bg-[#F8F9FA]">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Buscar contacto o cargo"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar contacto o cargo"
              className="w-full h-9 pl-9 pr-3 rounded-[8px] bg-white border border-[#E2E0D8] text-[13px] focus:outline-none focus:border-[#008069]"
            />
          </div>
        </div>

        {messagesError && <p role="alert" className="px-3 py-2 text-xs text-red-800">No se pudo actualizar la bandeja.</p>}
        <div className="flex-1 overflow-y-auto divide-y divide-[#F0EFEA]">
          {loading && <ViewSkeleton view="inbox-list" label="Cargando conversaciones…" />}
          {!loading && !search.trim() && !threads.length && !messagesError && (
            <p className="p-4 text-center text-sm">Aún no hay conversaciones.</p>
          )}
          {!loading && search.trim() && !filteredThreads.length && (
            <div className="dx-no-chats">
              <p role="status">No encontramos conversaciones.</p>
              <button type="button" onClick={() => setSearch('')}>Ver todas</button>
            </div>
          )}
          {filteredThreads.map((t) => {
            const selected = activeThread?.key === t.key;
            const hasDraft = draftThreads.has(mode + ':' + t.key);
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={selected}
                onClick={e => {
                  setSelectedKey(t.key);
                  inbox.open(e.currentTarget);
                }}
                className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors ${
                  selected ? 'bg-[#E9F5F2]' : 'hover:bg-[#F6F5F1]'
                }`}
              >
                <div className="w-10 h-10 dx-avatar text-[13px] font-semibold flex items-center justify-center shrink-0">
                  {initials(t.name) || <User className="w-4 h-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[14px] text-[#17191C] truncate">
                      {t.name}
                    </span>
                    {t.lastTimestamp && (
                      <span className="text-[11px] text-[#6B7280] shrink-0">
                        {new Date(t.lastTimestamp).toLocaleTimeString('es-CL', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#008069] truncate">{t.roleLabel}</div>
                  <div className="text-[12px] text-[#6B7280] truncate mt-0.5">
                    {hasDraft && <strong className="text-orange-800">Borrador · </strong>}{t.lastPreview}
                  </div>
                </div>
                <ChevronRight size={16} className="lg:hidden text-slate-400" />
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Chat Canvas */}
      <section ref={inbox.pane} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#EEF4F7]">
        {loading ? (
          <ViewSkeleton view="chat-detail" label="Cargando mensajes…" />
        ) : activeThread ? (
          <>
            <header className="h-14 px-5 bg-white border-b border-[#D9DBD5] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button type="button" aria-label="Volver a chats" className="dx-inbox-back dx-icon" onClick={inbox.back}>
                  <ArrowLeft size={20} />
                </button>
                <div className="w-9 h-9 dx-avatar text-[12px] font-semibold flex items-center justify-center shrink-0">
                  {initials(activeThread.name)}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-[14px] text-[#17191C] truncate">
                    {activeThread.name}
                  </div>
                  <div className="text-[12px] text-[#54656F] truncate">
                    {activeThread.roleLabel}{activeThread.phone && ' · ' + activeThread.phone}
                  </div>
                </div>
              </div>
              {mode === 'sim' && <span className="lg:hidden text-xs font-semibold text-sky-900">Simulador</span>}
            </header>
            {inbox.detail && (messagesError || statusError) && (
              <div role="alert" className="lg:hidden bg-amber-50 px-3 text-xs flex items-center justify-between gap-2">
                {statusError ? 'Sin conexión con WhatsApp.' : 'No se pudieron actualizar los mensajes.'}
                <button type="button" className="underline min-h-11" onClick={() => void loadData()}>Reintentar</button>
              </div>
            )}

            <div ref={messagesBox} className="dx-messages flex-1 overflow-y-auto px-5 py-4 space-y-2.5"
              onScroll={e => {
                const box = e.currentTarget;
                pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 64;
              }}>
              {activeThread.messages.length === 0 ? (
                <div className="h-full flex items-center justify-center">
                  <div className="bg-white/90 px-4 py-2.5 rounded-[8px] text-[13px] text-[#54656F] shadow-xs">
                    {messages ? `Aún no hay mensajes con ${activeThread.name}.` : 'Mensajes no disponibles.'}
                    {messages && status?.readyToSend && !activeThread.readOnly && ' Escribe abajo para iniciar una coordinación.'}
                  </div>
                </div>
              ) : (
                activeThread.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-[8px] px-3.5 py-2 shadow-xs text-[13.5px] leading-snug text-[#111B21] ${
                        m.direction === 'outbound' ? 'bg-[#DFEFE8]' : 'bg-white'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-[#008069] mb-0.5">
                        {m.direction === 'outbound' ? 'Destraba' : m.senderName}
                      </div>
                      <div className="break-words">
                        {m.media ? <WaMediaAttachment eventId={m.id} media={m.media} /> : renderWaText(m.text)}
                      </div>
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10.5px] text-[#667781]">
                        {m.projectCode && <span>{m.projectCode} · </span>}
                        {m.direction === 'outbound' && <span>{mode === 'sim' ? 'Simulado' :
                          m.delivered ? 'Entregado' : 'Enviado · Entrega sin verificar'}</span>}
                        <span>
                          {new Date(m.timestamp).toLocaleTimeString('es-CL', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {feedback[draftKey] && (
              <div role="status" className="px-4 py-2 bg-white border-t text-[12px]">
                {feedback[draftKey]}
              </div>
            )}

            {!activeThread.readOnly && status?.canSend && (
              <label className="flex items-center gap-2 bg-white text-xs px-3 py-1">
                Obra
                <select aria-label="Obra del mensaje" className="flex-1 min-w-0 h-9 rounded border px-2"
                  value={projectId} disabled={!!sendingKey}
                  onChange={e => setProjectByThread({ ...projectByThread, [threadKey]: e.target.value })}>
                  <option value="">Selecciona una obra</option>
                  {projects.map(p => <option value={p.id} key={p.id}>{p.code} · {p.name}</option>)}
                </select>
              </label>
            )}

            {activeThread.readOnly || status?.canSend === false ? (
              <p className="bg-white p-3 text-center text-sm">{activeThread.readOnly || 'Conversación de solo lectura.'}</p>
            ) : <form
              onSubmit={handleSend}
              className="p-3 bg-white border-t border-[#D9DBD5] flex items-center gap-2.5 shrink-0"
            >
              <input
                type="text"
                value={draft}
                maxLength={2000}
                disabled={!mode || !projectId || sendingKey === draftKey}
                onChange={(e) => {
                  const value = e.target.value;
                  setProjectByThread(old => ({ ...old, [threadKey]: projectId }));
                  setSelectedKey(activeThread.key);
                  setDrafts(old => ({ ...old, [draftKey]: value }));
                  setFeedback(old => ({ ...old, [draftKey]: '' }));
                }}
                placeholder={`Escribir a ${activeThread.name}...`}
                className="flex-1 min-w-0 h-10 px-4 rounded-full bg-white border border-[#D9DBD5] text-[14px] focus:outline-none focus:border-[#008069]"
              />
              <button
                type="submit"
                disabled={!canSend}
                className="w-10 h-10 dx-submit disabled:opacity-50 flex items-center justify-center shrink-0 transition-colors"
                aria-label="Enviar mensaje" title="Enviar mensaje"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>}
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-[14px] text-[#54656F]">
            Selecciona una conversación de tu equipo.
          </div>
        )}
      </section>
    </div>
  );
}
