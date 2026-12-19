import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCheck,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  User,
} from 'lucide-react';
import {
  api,
  PROJECT_ROLE_TEXT,
  type TenantUserItem,
  type WaMessageItem,
} from '../lib/api';

interface WhatsappWebPanelProps {
  users: TenantUserItem[];
}

interface ChatBubble {
  id: string;
  direction: 'outbound' | 'inbound';
  text: string;
  timestamp: string;
  senderName: string;
}

interface ChatThread {
  key: string;
  phone: string;
  name: string;
  roleLabel: string;
  messages: ChatBubble[];
  lastTimestamp: string;
  lastPreview: string;
}

function normalizePhoneKey(raw?: string | null): string {
  return (raw || '').replace(/[^\d]/g, '').slice(-9);
}

function renderWaText(text: string) {
  return text.split('\n').map((line, lineIdx) => {
    const parts = line.split(/(\*[^*]+\*)/g);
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
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export function WhatsappWebPanel({ users }: WhatsappWebPanelProps) {
  const [messages, setMessages] = useState<WaMessageItem[]>([]);
  const [waStatus, setWaStatus] = useState<string>('LOADING');
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const userPickedRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const loadData = useCallback(async () => {
    try {
      const [st, msgs] = await Promise.all([api.waStatus(), api.waMessages()]);
      setWaStatus(st.status);
      setMessages(msgs);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadData();
    const timer = setInterval(() => void loadData(), 5000);
    return () => clearInterval(timer);
  }, [loadData]);

  const threads = useMemo<ChatThread[]>(() => {
    const map = new Map<string, ChatThread>();

    // Seed threads from constructora team members with phones
    for (const u of users) {
      if (!u.phone) continue;
      const key = normalizePhoneKey(u.phone);
      if (!key) continue;
      const roleLabel =
        u.projectRoles[0]
          ? `${PROJECT_ROLE_TEXT[u.projectRoles[0].role] || u.projectRoles[0].role}${u.projectRoles[0].projectName ? ` · ${u.projectRoles[0].projectName}` : ''}`
          : 'Equipo de constructora';
      map.set(key, {
        key,
        phone: u.phone,
        name: u.fullName,
        roleLabel,
        messages: [],
        lastTimestamp: '',
        lastPreview: 'Sin mensajes todavía',
      });
    }

    // Add messages chronologically
    const ordered = [...messages].sort(
      (a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime(),
    );

    for (const msg of ordered) {
      const extracted = (msg.extractedJson || {}) as {
        direction?: 'outbound' | 'inbound';
        to?: string;
        chatName?: string;
      };
      const isOutbound =
        extracted.direction === 'outbound' || msg.senderRef.includes('Saliente');
      const phoneRaw = isOutbound ? extracted.to || msg.senderRef : msg.senderRef;
      const key = normalizePhoneKey(phoneRaw) || phoneRaw;

      let thread = map.get(key);
      if (!thread) {
        const displayName =
          extracted.chatName ||
          (isOutbound ? (msg.senderName || '').replace(/^Destraba\s*→\s*/, '') : msg.senderName) ||
          phoneRaw;
        thread = {
          key,
          phone: phoneRaw,
          name: displayName || 'Contacto WhatsApp',
          roleLabel: 'Contacto externo',
          messages: [],
          lastTimestamp: '',
          lastPreview: '',
        };
        map.set(key, thread);
      }

      thread.messages.push({
        id: msg.id,
        direction: isOutbound ? 'outbound' : 'inbound',
        text: msg.rawText,
        timestamp: msg.capturedAt,
        senderName: isOutbound ? 'Destraba' : thread.name,
      });
      thread.lastTimestamp = msg.capturedAt;
      thread.lastPreview = msg.rawText.replace(/\*/g, '').split('\n')[0] || '';
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.lastTimestamp && !b.lastTimestamp) return -1;
      if (!a.lastTimestamp && b.lastTimestamp) return 1;
      return b.lastTimestamp.localeCompare(a.lastTimestamp);
    });
  }, [users, messages]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        t.roleLabel.toLowerCase().includes(q),
    );
  }, [threads, search]);

  useEffect(() => {
    if (threads.length === 0) return;
    if (!selectedKey || (!userPickedRef.current && threads[0].lastTimestamp && selectedKey !== threads[0].key)) {
      setSelectedKey(threads[0].key);
    }
  }, [selectedKey, threads]);

  const activeThread = threads.find((t) => t.key === selectedKey) || threads[0] || null;
  const activeCount = activeThread?.messages.length || 0;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selectedKey, activeCount]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeThread || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      await api.waSend(activeThread.phone, draft.trim());
      setDraft('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el mensaje.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="bg-white overflow-hidden flex flex-col lg:flex-row flex-1 min-h-0 h-full w-full">
      {/* Left Sidebar - WhatsApp Web style */}
      <aside className="w-full lg:w-[320px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#E2E0D8] flex flex-col min-h-0 bg-white max-h-[240px] lg:max-h-none">
        <div className="h-14 px-4 bg-[#008069] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5" />
            <span className="font-semibold text-[15px]">WhatsApp de obra</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[11px] bg-white/15">
              {waStatus === 'CONNECTED' ? 'En línea' : waStatus}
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
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar contacto o cargo..."
              className="w-full h-9 pl-9 pr-3 rounded-[8px] bg-white border border-[#E2E0D8] text-[13px] focus:outline-none focus:border-[#008069]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#F0EFEA]">
          {filteredThreads.map((t) => {
            const selected = activeThread?.key === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  userPickedRef.current = true;
                  setSelectedKey(t.key);
                }}
                className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors ${
                  selected ? 'bg-[#E9F5F2]' : 'hover:bg-[#F6F5F1]'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#132347] text-white text-[13px] font-semibold flex items-center justify-center shrink-0">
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
                    {t.lastPreview}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Chat Canvas */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#EFEAE2]">
        {activeThread ? (
          <>
            <header className="h-14 px-5 bg-[#F0F2F5] border-b border-[#D9DBD5] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#132347] text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
                  {initials(activeThread.name)}
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-[14px] text-[#17191C] truncate">
                    {activeThread.name}
                  </div>
                  <div className="text-[12px] text-[#54656F] truncate">
                    {activeThread.roleLabel} · {activeThread.phone}
                  </div>
                </div>
              </div>
            </header>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
              {activeThread.messages.length === 0 ? (
                <div className="h-full flex items-center justify-center">
                  <div className="bg-white/90 px-4 py-2.5 rounded-[8px] text-[13px] text-[#54656F] shadow-xs">
                    Aún no hay mensajes con {activeThread.name}. Escribe abajo para iniciar una coordinación.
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
                        m.direction === 'outbound' ? 'bg-[#D9FDD3]' : 'bg-white'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-[#008069] mb-0.5">
                        {m.direction === 'outbound' ? 'Destraba' : m.senderName}
                      </div>
                      <div className="break-words">{renderWaText(m.text)}</div>
                      <div className="flex items-center justify-end gap-1 mt-1 text-[10.5px] text-[#667781]">
                        <span>
                          {new Date(m.timestamp).toLocaleTimeString('es-CL', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {m.direction === 'outbound' && (
                          <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB]" />
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>

            {error && (
              <div className="px-4 py-2 bg-[#FEF2F2] border-t border-[#FECACA] text-[#991B1B] text-[12px]">
                {error}
              </div>
            )}

            <form
              onSubmit={handleSend}
              className="p-3 bg-[#F0F2F5] border-t border-[#D9DBD5] flex items-center gap-2.5 shrink-0"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`Escribir a ${activeThread.name}...`}
                className="flex-1 h-10 px-4 rounded-full bg-white border border-[#D9DBD5] text-[14px] focus:outline-none focus:border-[#008069]"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="w-10 h-10 rounded-full bg-[#008069] hover:bg-[#006B58] disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors"
                title="Enviar mensaje"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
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
