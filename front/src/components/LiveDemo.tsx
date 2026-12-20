import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarDays,
  Check,
  CheckCheck,
  MessageCircle,
  MessagesSquare,
  Sparkles,
  Terminal,
  AudioLines,
  Truck,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  Phone,
  PhoneCall,
  PhoneOff,
  Printer,
  RefreshCw,
  RotateCcw,
  Warehouse,
  ClipboardCheck,
} from 'lucide-react';
import { WorkspaceDialog } from '../industrial/WorkspaceDialog';
import {
  demoOperator,
  demoRequest,
  setDemoOperator,
  type DemoStatus,
  type DemoStep,
  type DemoAction,
  type DemoReply,
} from '../lib/live-demo';
import '../industrial/supply.css';
import '../industrial/live-demo.css';

const time = (at: string) =>
  new Date(at).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit' });
const date = (at: string) =>
  new Date(at).toLocaleDateString('es-CL', { timeZone: 'America/Santiago', day: 'numeric', month: 'short' });
const actions = {
  start: 'Crear empresa y activar seguimiento',
  pause: 'Finalizar seguimiento',
  reset: 'Reiniciar ensayo',
  'retry-busy': 'Reintentar llamada',
};
const labels: Record<string, string> = {
  CHIEF: 'Jefatura',
  CHIEF_DECISION: 'Decisión de jefatura',
  CHIEF_PLAN: 'Decisión de jefatura',
  REPORT_REVIEW: 'Aviso a jefatura',
  BOTH: 'Revisar stock y faltante',
  FIELD: 'Revisar el faltante del plan',
  STOCK: 'Revisar el stock de bodega',
  DRAFT: 'Evaluar una propuesta interna',
  PAUSE: 'Dejar en pausa',
  MANUAL: 'Sin decisión concluyente',
  WAREHOUSE_KEEPER: 'Existencias en bodega',
  WAREHOUSE_RECOUNT: 'Nuevo conteo',
  SUPPLIER_CALL: 'Consulta al proveedor',
  SUPPLIER_CALL_RETRY: 'Segundo intento',
  AVAILABILITY_REQUEST: 'Consulta de disponibilidad',
  REVIEW: 'En revisión',
  CHECK_STOCK: 'Verificación de stock',
  CONTACT_SUPPLIER: 'Consulta al proveedor',
  REPLIED: 'Respuesta recibida',
  SENT: 'Enviado',
  DELIVERED: 'Entregado',
  QUEUED: 'En cola',
  FAILED: 'Falló el envío',
  UNKNOWN: 'Sin confirmar',
  SENDING: 'Enviando',
  PENDING: 'Pendiente',
  NO_REPLY: 'Plazo agotado sin respuesta',
  NO_ANSWER: 'Sin respuesta',
  initiating: 'Marcando',
  queued: 'En cola',
  ringing: 'Llamando',
  failed: 'Llamada fallida',
  canceled: 'Cancelada',
  rejected: 'Rechazada',
  'no-answer': 'Sin respuesta',
  busy: 'Línea ocupada',
  completed: 'Finalizada',
  'in-progress': 'En curso',
  WAREHOUSE: 'Bodega',
};
function label(stage: string): string {
  if (stage.endsWith('_ACK')) return 'Acuse · ' + label(stage.slice(0, -4));
  if (/_CLARIFY(_2)?$/.test(stage)) return 'Aclaración · ' + label(stage.replace(/_CLARIFY(_2)?$/, ''));
  return labels[stage] ?? stage.replaceAll('_', ' ').toLowerCase();
}
function participant(role: string) {
  if (role.startsWith('CHIEF_') || role === 'REPORT_REVIEW') return 'chief';
  return role.startsWith('WAREHOUSE_') ? 'store' : 'supplier';
}
const chats = ['store', 'chief'] as const;
const icons = { store: Warehouse, chief: ClipboardCheck, supplier: Truck };
const secondary =
  'inline-flex items-center justify-center gap-2 border border-[var(--dx-line)] rounded-md px-3 min-h-10 font-semibold bg-white hover:bg-[var(--dx-soft)]';
const primary = 'dx-submit inline-flex items-center justify-center gap-2 px-4 min-h-10';

type DemoFeed = { steps: DemoStep[]; replies: DemoReply[]; people: DemoStatus['people'] };

function useFollowLatest(visible: boolean, revision: number) {
  const ref = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const list = ref.current;
    if (visible && list && follow.current) list.scrollTop = list.scrollHeight;
  }, [revision, visible]);
  return {
    ref,
    onScroll() {
      const list = ref.current;
      if (list && visible) follow.current = list.scrollHeight - list.clientHeight - list.scrollTop < 24;
    },
  };
}

function WhatsAppPhone({
  steps,
  replies,
  people,
  closed,
  visible,
  who,
}: DemoFeed & { closed: boolean; visible: boolean; who: (typeof chats)[number] }) {
  const [name, role] = people[who].split(' · ');
  const Icon = icons[who];
  // The report can be a step ahead of the status snapshot. Keep those replies visible too.
  const messages: { stage: string; step?: DemoStep; reply?: DemoReply }[] = steps
    .filter((s) => s.channel === 'WHATSAPP' && participant(s.stage) === who)
    .map((step) => ({ stage: step.stage, step }));
  for (const reply of replies) {
    if (participant(reply.role) !== who) continue;
    const message = messages.find((m) => m.stage === reply.role);
    if (message) message.reply = reply;
    else messages.push({ stage: reply.role, reply });
  }

  // Older rounds stored the greeting on every outbound message.
  const firstSent = messages.find((m) => m.step?.message)?.stage;
  // Follow new bubbles in this phone only, unless the reader scrolled back.
  const bubbleCount = messages.reduce((count, m) => count + Number(!!m.step?.message) + Number(!!m.reply), 0);
  const [initial] = useState(
    () =>
      new Set(messages.flatMap(({ stage, step, reply }) => [step?.message && 'out-' + stage, reply && 'in-' + stage])),
  );
  const thread = useFollowLatest(visible, bubbleCount);

  return (
    <section className="dx-demo-phone dx-demo-chat" aria-label={people[who]} data-role={who}>
      <header>
        <Icon size={36} />
        <div>
          <h3>{name}</h3>
          <span>{role}</span>
        </div>
      </header>
      {!messages.length && (
        <p className="dx-demo-empty">
          <MessagesSquare size={28} />
          {closed ? 'Sin mensajes en este ensayo' : 'Sin mensajes todavía'}
        </p>
      )}
      <ol {...thread} aria-label={`Mensajes de ${name}`}>
        {messages.map(({ stage, step, reply }) => {
          return (
            <li key={stage}>
              {step?.message ? (
                <div className="dx-demo-bubble dx-demo-out" data-new={!initial.has('out-' + stage)}>
                  <p>
                    {step.message.text
                      .replace(
                        /^(👋 Hola [^\n]+, soy el asistente de Dextraba\.)(?: Prueba de coordinación, sin pedido real\.)?\n\n/,
                        stage === firstSent ? '$1\n\n' : '',
                      )
                      .split(/(\*[^*\n]+\*)/)
                      .map((part, i) => (i % 2 ? <strong key={i}>{part.slice(1, -1)}</strong> : part))}
                  </p>
                  <small>
                    <time dateTime={step.message.at}>{time(step.message.at)}</time>
                    {step.message.delivered || reply || step.status === 'DELIVERED' ? (
                      <CheckCheck size={15} aria-label="Entregado" />
                    ) : (
                      <Check size={15} aria-label="Enviado" />
                    )}
                  </small>
                </div>
              ) : (
                step && (
                  <small className="dx-demo-message-state">
                    {label(step.status)}
                    {['SENT', 'DELIVERED', 'REPLIED'].includes(step.status) && ' · Texto no disponible'}
                  </small>
                )
              )}
              {reply && (
                <div className="dx-demo-bubble" data-new={!initial.has('in-' + stage)}>
                  <p>{reply.text}</p>
                  {reply.quantity && (
                    <small>
                      Registrado · {reply.quantity.label}
                      {reply.quantity.comparable ? '' : ' · Equivalencia pendiente'}
                    </small>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type DemoCall = DemoStatus['calls'][number];
function isCalling(call?: DemoCall) {
  return !!call && !call.ended && ['initiating', 'queued', 'ringing', 'in-progress'].includes(call.status);
}

function CallDuration({ start, end }: { start: string; end?: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  const seconds = Math.max(0, Math.floor(((end ? Date.parse(end) : now) - Date.parse(start)) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <time role="timer">
      {pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
    </time>
  );
}

function CallPhone({
  supplier,
  calls,
  replies,
  closed,
  visible,
}: {
  supplier: string;
  calls: DemoCall[];
  replies: DemoReply[];
  closed: boolean;
  visible: boolean;
}) {
  const [name, role] = supplier.split(' · ');
  const [call, ...previous] = calls;
  const live = isCalling(call);
  const connected = live && call.status === 'in-progress';
  const Icon = connected ? AudioLines : live ? PhoneCall : call ? PhoneOff : Phone;
  const turns = call?.transcript ?? [];
  // The voice service extends earlier turns in place as more words arrive.
  const thread = useFollowLatest(
    visible,
    turns.reduce((length, turn) => length + turn.text.length, call?.summary?.length ?? 0),
  );
  const status = call ? label(call.status) : closed ? 'Sin llamada en este ensayo' : 'Llamada pendiente';
  return (
    <section className="dx-demo-phone dx-demo-call" aria-label={supplier} data-live={live}>
      <header>
        <Truck size={36} />
        <div>
          <h3>{name}</h3>
          <span>{role}</span>
        </div>
        {call && <time dateTime={call.at}>{time(call.at)}</time>}
      </header>
      <div className="dx-demo-call-status">
        <Icon size={20} />
        <span role="status">{status}</span>
        {call?.connectedAt && (connected || call.ended) && <CallDuration start={call.connectedAt} end={call.ended} />}
      </div>
      <ol {...thread} aria-label={`Transcripción de la llamada con ${name}`} aria-live="polite">
        {previous.map((attempt) => (
          <li key={attempt.at}>
            {time(attempt.at)} · {label(attempt.status)}
          </li>
        ))}
        {turns.map((turn, index) => (
          <li key={index} data-speaker={turn.role}>
            <b>{turn.role === 'assistant' ? 'Agente Dextraba' : name}</b>
            <p>{turn.text}</p>
          </li>
        ))}
        {connected && !turns.length && <li>Esperando transcripción…</li>}
        {!live && call?.summary && (
          <li>
            <b>Resumen</b>
            <p>{call.summary}</p>
          </li>
        )}
        {!turns.length &&
          replies.map((reply) => (
            <li key={reply.role} data-speaker="user">
              <b>{name}</b>
              <p>{reply.text}</p>
            </li>
          ))}
        {call && !live && !turns.length && !replies.length && !call.summary && (
          <li>{call.reply ? 'Respuesta registrada' : 'Sin respuesta registrada'}</li>
        )}
      </ol>
    </section>
  );
}

const roles = ['store', 'supplier', 'chief'] as const;
type Participant = (typeof roles)[number];
type Activity = { id: string; role: Participant; kind: 'sent' | 'reply' | 'call' };

function AgentConnections({ activity, liveCall }: { activity: Activity[]; liveCall?: string }) {
  const layer = useRef<HTMLDivElement>(null);
  const [routes, setRoutes] = useState<string[]>([]);
  // On opening a run, only ongoing calls are live. Stable event keys keep
  // subsequent polls and status changes from replaying an earlier message.
  const seen = useRef(new Set(activity.map((a) => a.id)));
  const [flights, setFlights] = useState<(Activity & { delay: number })[]>([]);
  useLayoutEffect(() => {
    const delays = new Map<Participant, number>();
    const incoming: typeof flights = [];
    for (const item of activity) {
      if (seen.current.has(item.id)) continue;
      seen.current.add(item.id);
      if (item.id === liveCall) continue;
      const delay = delays.get(item.role) ?? 0;
      delays.set(item.role, delay + 0.55);
      incoming.push({ ...item, delay });
    }
    if (incoming.length) setFlights((current) => [...current, ...incoming]);
  }, [activity, liveCall]);

  useLayoutEffect(() => {
    const overlay = layer.current!;
    const cards = Array.from(overlay.parentElement!.querySelectorAll<HTMLElement>('.dx-demo-person'));
    function measure() {
      const start = overlay.clientWidth / 2;
      setRoutes(
        cards.map((card) => {
          const x = card.offsetLeft + card.offsetWidth / 2;
          const y = card.offsetTop;
          return `M ${start} 0 C ${start} 22, ${x} ${y - 26}, ${x} ${y}`;
        }),
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(overlay);
    cards.forEach((card) => observer.observe(card));
    measure();
    return () => observer.disconnect();
  }, []);

  const visible = liveCall
    ? [...flights, { id: liveCall, role: 'supplier' as const, kind: 'call' as const, delay: 0 }]
    : flights;
  return (
    <div className="dx-demo-links" ref={layer} aria-hidden="true">
      <svg width="100%" height="100%">
        {routes.map((path, i) => (
          <path key={roles[i]} d={path} data-calling={!!liveCall && roles[i] === 'supplier'} />
        ))}
      </svg>
      {visible.map(({ id, role, kind, delay }) => {
        const path = routes[roles.indexOf(role)];
        if (!path) return null;
        return (
          <span
            key={id}
            className="dx-demo-flight"
            data-kind={kind}
            data-role={role}
            data-live={id === liveCall}
            onAnimationEnd={() => setFlights((current) => current.filter((item) => item.id !== id))}
            style={{ offsetPath: `path("${path}")`, animationDelay: `${delay}s` }}
          >
            {kind === 'call' ? <PhoneCall size={14} /> : <MessageCircle size={15} />}
          </span>
        );
      })}
    </div>
  );
}

function AgentMap({ steps, replies, people, calls }: DemoFeed & { calls: DemoStatus['calls'] }) {
  const latest = calls[0];
  const calling = isCalling(latest);
  const activity: Activity[] = [];
  for (const step of steps) {
    if (step.channel !== 'WHATSAPP' || !step.message) continue;
    const role = participant(step.stage);
    activity.push({ id: 'out-' + step.stage, role, kind: 'sent' });
  }
  for (const reply of replies) {
    const role = participant(reply.role);
    if (role !== 'supplier') activity.push({ id: 'in-' + reply.role, role, kind: 'reply' });
  }
  for (const call of calls) {
    activity.push({ id: call.at, role: 'supplier', kind: 'call' });
  }
  const answered = new Set(replies.map((r) => participant(r.role)));
  if (calls.some((call) => call.reply)) answered.add('supplier');
  return (
    <section className="dx-demo-map">
      <div className="dx-demo-map-heading">
        <h2>Participantes</h2>
        <span>
          {answered.size}/{roles.length} respondieron
        </span>
      </div>
      <div className="dx-demo-agent">
        <Sparkles size={17} /> Agente Dextraba
      </div>
      <div className="dx-demo-network">
        <AgentConnections activity={activity} liveCall={calling ? latest.at : undefined} />
        <ul>
          {roles.map((role) => {
            const voice = role === 'supplier';
            const Icon = icons[role];
            const last = steps.findLast(
              (s) => s.channel === (voice ? 'CALL' : 'WHATSAPP') && participant(s.stage) === role,
            );
            const status = voice ? (calls[0]?.status ?? last?.status) : last?.status;
            return (
              <li key={role} className="dx-demo-person" data-calling={voice && calling}>
                <b>
                  <Icon size={16} /> {people[role].split(' · ')[0]}
                </b>
                <small>{people[role].split(' · ')[1]}</small>
                <span>
                  {voice ? <PhoneCall size={13} /> : <MessageCircle size={14} />}
                  {voice ? 'Twilio' : 'WhatsApp'}
                  {voice && calling && <AudioLines size={16} />}
                </span>
                <span>
                  {voice && calling
                    ? label(latest.status)
                    : answered.has(role)
                      ? 'Respondió'
                      : status
                        ? label(status)
                        : 'Pendiente'}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

const ganttStates = {
  done: 'Terminada',
  active: 'En curso',
  planned: 'Programada',
  shortage: 'Falta material',
};

function WorkPlan({ work, count }: { work: DemoStatus['work']; count: number | null }) {
  const plan = work.schedule;
  if (!plan) return null;
  const start = Date.parse(plan.start);
  const offset = 7 + ((new Date(start).getUTCDay() + 6) % 7);
  const day = (i: number) => new Date(start + (i - offset) * 86400000);
  const range = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const available = count ?? work.stock;
  const missing = Math.max(0, work.required - available);
  const after = offset + plan.durationDays;
  // Only the featured task and its material balance come from the round.
  // The surrounding activities are illustrative and never enter the project.
  const rows: [string, string, number, number, keyof typeof ganttStates][] = [
    ['OBR-01', 'Tabiquería interior', 0, 4, 'done'],
    ['INS-01', 'Redes sanitarias', 1, 4, 'done'],
    ['INS-02', 'Canalización eléctrica', 2, 4, 'done'],
    ['TER-01', 'Nivelación de pisos', 4, offset - 5, 'active'],
    ['REV-01', 'Impermeabilización de baños', offset - 3, 3, 'active'],
    [plan.wbs, work.task, offset, plan.durationDays, missing ? 'shortage' : 'planned'],
    ['REV-03', 'Fraguado y sellos', after, 2, 'planned'],
    ['SAN-01', 'Instalación de artefactos', after + 2, 2, 'planned'],
    ['TER-02', 'Pintura y terminaciones', after, 4, 'planned'],
    ['ENT-01', 'Inspección final', after + 4, 1, 'planned'],
  ];
  return (
    <section className="dx-work-plan" aria-label="Planificación de obra">
      <header>
        <div>
          <h2>Carta Gantt</h2>
          <p>Plan de ejemplo · {range.formatRange(day(0), day(20))}</p>
        </div>
        <ul aria-label="Estados de las partidas">
          {Object.entries(ganttStates).map(([key, text]) => (
            <li key={key} data-state={key}>
              {text}
            </li>
          ))}
        </ul>
      </header>
      <div role="region" aria-label="Cronograma de tres semanas">
        <div className="dx-gantt">
          <div className="dx-gantt-head">
            <b>Partidas</b>
            {[0, 7, 14].map((first) => (
              <div key={first}>
                <strong>
                  {range.format(day(first))} – {range.format(day(first + 6))}
                </strong>
                <small>
                  Sem. {1 + first / 7}
                  <b>{range.format(day(first))}</b>
                </small>
                {Array.from({ length: 7 }, (_, i) => {
                  const date = day(first + i);
                  return (
                    <time key={i} dateTime={date.toISOString().slice(0, 10)}>
                      {'LMXJVSD'[i]}
                      <b>{date.getUTCDate()}</b>
                    </time>
                  );
                })}
              </div>
            ))}
          </div>
          <ol>
            {rows.map(([code, name, first, days, state]) => {
              const dates = range.formatRange(day(first), day(first + days - 1));
              const duration = days + (days === 1 ? ' día' : ' días');
              return (
                <li key={code} data-state={state} data-featured={code === plan.wbs}>
                  <div>
                    <small>
                      {code}
                      <em> · {duration}</em>
                    </small>
                    <b>{name}</b>
                  </div>
                  <div>
                    <span
                      style={{ gridColumn: first + 1 + ' / span ' + days }}
                      title={name + ' · ' + dates + ' · ' + ganttStates[state]}
                      aria-label={dates + ' · ' + duration + ' · ' + ganttStates[state]}
                      role="img"
                    >
                      {days > 1 ? duration : '1 d'}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <footer>
        <div>
          <small>
            {plan.wbs} · {range.formatRange(day(offset), day(after - 1))}
          </small>
          <h3>{work.material}</h3>
        </div>
        <div className="dx-work-coverage">
          <div>
            <small>Cobertura según {count === null ? 'registro' : 'conteo físico'}</small>
            <b>
              {Math.min(available, work.required)} de {work.required} unidades
            </b>
          </div>
          <progress value={Math.min(available, work.required)} max={work.required} aria-label="Cobertura de material" />
        </div>
        <b data-missing={!!missing}>
          {missing ? missing + (missing === 1 ? ' unidad' : ' unidades') + ' por cubrir' : 'Material suficiente'}
        </b>
      </footer>
    </section>
  );
}

export function LiveDemo() {
  const [showPlan, setShowPlan] = useState(false);
  const [key, setKey] = useState(demoOperator);
  const [snapshot, setSnapshot] = useState<{ data: DemoStatus; replies: DemoReply[]; updated: string }>();
  const [error, setError] = useState('');
  const [action, setAction] = useState<DemoAction>();
  const [operationError, setOperationError] = useState('');
  const [pending, setPending] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!key || pending || action) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const began = Date.now();
    async function read() {
      let delay = 4000;
      try {
        const data = await demoRequest(key, 'status', signal);
        const replies = data.cases.some((c) => c.steps.some((s) => s.evidence && s.status === 'REPLIED'))
          ? await demoRequest(key, 'report', signal)
          : [];
        if (signal.aborted) return;
        setDemoOperator(key);
        setRestarting(false);
        setSnapshot({ data, replies, updated: new Date().toISOString() });
        setError('');
        const calling = isCalling(data.calls[0]);
        if (data.closed && !calling) return;
        if (!document.hidden && (data.enabled || calling)) delay = calling ? 800 : 1500;
      } catch (e) {
        if (signal.aborted) return;
        if (restarting && Date.now() - began < 15000) {
          timer = window.setTimeout(read, 800);
          return;
        }
        setError(
          e instanceof Error && e.message.startsWith('Llave')
            ? e.message
            : 'No se pudo actualizar la demo. Comprueba la conexión e inténtalo de nuevo.',
        );
        if (e instanceof Error && e.message.startsWith('Llave')) {
          lock();
          return;
        }
      }
      if (!signal.aborted) timer = window.setTimeout(read, delay);
    }
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [key, pending, revision, restarting, action]);

  function lock() {
    setDemoOperator('');
    setOperationError('');
    setRestarting(false);
    setKey('');
    setSnapshot(undefined);
    setAction(undefined);
  }
  async function confirm() {
    if (!action || pending || !snapshot) return;
    setOperationError('');
    setPending(true);
    try {
      await demoRequest(key, action, snapshot.data.runId);
      if (action === 'reset') {
        setSnapshot(undefined);
        setRestarting(true);
      }
      setAction(undefined);
    } catch {
      setOperationError('No se pudo confirmar la operación. Verifica el registro antes de repetirla.');
      setAction(undefined);
    } finally {
      setPending(false);
    }
  }
  const warning = error && (
    <p role="alert" className="text-[#a14000]">
      {error}
    </p>
  );
  if (!key)
    return (
      <form
        className="dx-demo dx-demo-access"
        onSubmit={(event) => {
          event.preventDefault();
          setError('');
          setKey(String(new FormData(event.currentTarget).get('operator')).trim());
          event.currentTarget.reset();
        }}
      >
        <KeyRound size={22} />
        <div>
          <h2>Acceso a la demo en vivo</h2>
          <p>Abre el acceso privado o ingresa la llave del operador para consultar el ensayo de obra.</p>
          <label>
            Llave del operador
            <input
              name="operator"
              type="password"
              required
              autoComplete="off"
              pattern="[a-f0-9]{64}"
              title="Ingresa la llave de 64 caracteres"
            />
          </label>
          {warning}
          <button className={primary}>Abrir demo</button>
        </div>
      </form>
    );
  if (!snapshot)
    return (
      <div className="dx-demo dx-demo-access">
        {warning || <p role="status">{restarting ? 'Preparando el nuevo ensayo…' : 'Consultando la obra…'}</p>}
      </div>
    );
  const { data: d, updated } = snapshot;
  const { work } = d;
  const planning = showPlan && !!work.schedule;
  const ready = d.skipField && d.followup && !!d.people.chief;
  const people = { ...d.people, chief: d.people.chief || 'Jefatura' };
  const inDemo = (stage: string) => /^(WAREHOUSE_|CHIEF_|REPORT_REVIEW|SUPPLIER_CALL)/.test(stage);
  const steps = (d.cases[0]?.steps ?? []).filter((step) => inDemo(step.stage));
  const replies = snapshot.replies.filter((reply) => inDemo(reply.role));
  const voiceReplies = replies.filter((r) => participant(r.role) === 'supplier');
  const active = !d.closed && !d.finished;
  const stock = replies.findLast((r) => participant(r.role) === 'store' && r.quantity)?.quantity;
  const shortage = stock?.comparable ? Math.max(0, work.required - stock.value) : null;
  const delta = stock?.comparable ? stock.value - work.stock : null;
  const phase = d.enabled
    ? label(d.cases[0]?.stage || 'CHECK_STOCK')
    : d.connected
      ? 'Listo para iniciar'
      : 'Vinculación pendiente';
  const canRetry =
    ready &&
    d.enabled &&
    d.calls.length === 1 &&
    d.calls[0].status === 'busy' &&
    steps.some((s) => s.stage === 'SUPPLIER_CALL' && s.status === 'NO_ANSWER');
  const startText = d.created ? 'Activar seguimiento' : actions.start;
  const buttonText = (a: DemoAction) => (a === 'start' ? startText : actions[a]);
  return (
    <section className="dx-demo" aria-label="Demo en vivo">
      <div className="dx-demo-heading">
        <h2>
          <Building2 size={21} />
          {work.name}
        </h2>
        <div className="dx-demo-actions">
          {work.schedule && (
            <button
              type="button"
              className={secondary + ' dx-plan-switch'}
              role="switch"
              aria-checked={showPlan}
              aria-controls="demo-planning"
              onClick={() => setShowPlan((open) => !open)}
            >
              <CalendarDays size={16} />
              Planificación de obra
              <i aria-hidden="true" />
            </button>
          )}
          {active && (
            <span role="status" data-live={d.enabled}>
              {phase}
            </span>
          )}
          {d.canReset && (
            <button type="button" className={primary} disabled={pending || !!error} onClick={() => setAction('reset')}>
              <RotateCcw size={16} />
              Reiniciar ensayo
            </button>
          )}
          {!active && (
            <button type="button" className={secondary} onClick={() => window.print()}>
              <Printer size={15} />
              Imprimir informe
            </button>
          )}
        </div>
      </div>
      {warning}
      {!planning && d.hasPrevious && active && !d.enabled && (
        <p className="dx-demo-ready" role="status">
          Obra preparada. Los mensajes y la llamada solo se habilitan al activar el seguimiento.
        </p>
      )}
      {operationError && <p role="alert">{operationError}</p>}
      {d.warning && (
        <p role="alert">Hay una operación pendiente de revisión. Consulta el historial antes de continuar.</p>
      )}
      <div id="demo-planning" hidden={!planning}>
        {planning && <WorkPlan work={work} count={stock?.comparable ? stock.value : null} />}
      </div>
      <div className="dx-demo-layout" data-planning={planning}>
        <div>
          <div className="dx-demo-stock">
            <div>
              <span>Plan semanal</span>
              <strong>{work.required} unidades</strong>
            </div>
            <div>
              <span>En bodega</span>
              <strong>{work.stock} unidades</strong>
            </div>
            <div>
              <span>Conteo físico</span>
              <strong>{stock?.label ?? 'Pendiente'}</strong>
              {delta !== null && delta !== 0 && (
                <small>
                  {Math.abs(delta)} {Math.abs(delta) === 1 ? 'unidad' : 'unidades'} {delta < 0 ? 'menos' : 'más'}
                </small>
              )}
            </div>
            <div>
              <span>Por cubrir</span>
              <strong>{shortage === null ? 'Pendiente' : shortage + (shortage === 1 ? ' unidad' : ' unidades')}</strong>
            </div>
          </div>
          <div className="dx-demo-phones">
            <section aria-label="Conversaciones de WhatsApp" className="dx-demo-whatsapp">
              <h2 className="dx-demo-phones-heading">
                <MessageCircle size={20} /> WhatsApp
              </h2>
              {chats.map((who) => (
                <WhatsAppPhone
                  key={d.runId + who}
                  who={who}
                  steps={steps}
                  replies={replies}
                  people={people}
                  closed={!active}
                  visible={!planning}
                />
              ))}
            </section>
            <div>
              <h2 className="dx-demo-phones-heading">
                <PhoneCall size={20} /> Llamada
              </h2>
              <CallPhone
                key={d.runId + d.calls[0]?.at}
                supplier={people.supplier}
                calls={d.calls}
                replies={voiceReplies}
                closed={!active}
                visible={!planning}
              />
            </div>
          </div>
        </div>
        <aside>
          <AgentMap key={d.runId} steps={steps} replies={replies} people={people} calls={d.calls} />
          {d.closed && d.connected && (
            <p className="dx-demo-channel">
              <CheckCircle2 size={16} /> WhatsApp siguió vinculado al cerrar el ensayo.
            </p>
          )}
          {active && (
            <div className="dx-demo-channel">
              <h2>
                <MessageSquare size={19} />
                WhatsApp · ••{d.sender}
              </h2>
              {!d.connected && (
                <>
                  <p>En el WhatsApp del proveedor, abre Dispositivos vinculados y escanea el QR.</p>
                  {d.qr?.startsWith('data:image/png;base64,') ? (
                    <img width="238" height="238" src={d.qr} alt="QR privado de WhatsApp" />
                  ) : (
                    <p>Esperando código de vinculación…</p>
                  )}
                </>
              )}
              {!ready && (
                <p role="alert">El servicio aún no está configurado para contactar solo a bodega y jefatura.</p>
              )}
              {!d.voiceReady && <p role="alert">La línea de voz aún no está disponible.</p>}
              {!d.enabled && (
                <button
                  type="button"
                  disabled={pending || !!error || !ready || !d.connected || !d.voiceReady}
                  className={primary}
                  onClick={() => setAction('start')}
                >
                  {startText}
                </button>
              )}
              {canRetry && (
                <button
                  type="button"
                  disabled={pending || !!error || !d.voiceReady}
                  className={secondary}
                  onClick={() => setAction('retry-busy')}
                >
                  {actions['retry-busy']}
                </button>
              )}
            </div>
          )}
          {d.enabled && !d.finished && (
            <button type="button" className={secondary} disabled={pending} onClick={() => setAction('pause')}>
              {actions.pause}
            </button>
          )}
          <details className="dx-demo-log" open>
            <summary>
              <Terminal size={17} /> Historial de actividad ({steps.length})
            </summary>
            {!steps.length && <p>Sin actividad registrada.</p>}
            {steps.map((s, i) => (
              <div key={i}>
                <time dateTime={s.at}>
                  {date(s.at)} · {time(s.at)}
                </time>
                <span>{label(s.stage)}</span>
                <b>{label(s.status)}</b>
              </div>
            ))}
          </details>
        </aside>
      </div>
      <div className="dx-demo-footer">
        <span>
          {!active ? 'Seguimiento finalizado' : 'Cierre previsto el ' + date(d.expires) + ' a las ' + time(d.expires)} ·
          Hora de Chile
        </span>
        <button type="button" disabled={pending} onClick={() => refresh((r) => r + 1)}>
          <RefreshCw size={14} /> Actualizado a las {time(updated)}
        </button>
      </div>
      {action && (
        <WorkspaceDialog
          label={buttonText(action)}
          className="dx-supply-dialog"
          onDismiss={() => {
            if (!pending) setAction(undefined);
          }}
        >
          <div className="dx-dialog-body space-y-4">
            <h2>{buttonText(action)}</h2>
            <p>
              {action === 'reset'
                ? 'Se guardará el informe y se preparará otra hora de ensayo con bodega, jefatura y el proveedor. WhatsApp conservará su sesión. El agente esperará a que actives el seguimiento.'
                : action === 'pause'
                  ? 'El cierre es definitivo para este ensayo. Podrás consultar las respuestas y el informe.'
                  : action === 'start'
                    ? `${people.store.split(' · ')[0]} y ${people.chief.split(' · ')[0]} recibirán mensajes reales por WhatsApp. El agente podrá llamar al proveedor por Twilio para consultar disponibilidad y plazos.`
                    : 'Se hará una segunda llamada real al proveedor. Los mensajes de WhatsApp no se repetirán.'}
            </p>
            <div className="dx-demo-actions">
              <button className={secondary} disabled={pending} onClick={() => setAction(undefined)}>
                Cancelar
              </button>
              <button className={primary} disabled={pending} onClick={confirm}>
                {pending ? (action === 'reset' ? 'Preparando ensayo…' : 'Procesando…') : buttonText(action)}
              </button>
            </div>
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}
