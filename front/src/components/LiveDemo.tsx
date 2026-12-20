import { useEffect, useState } from 'react';
import {
  Building2,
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
  PhoneCall,
  Printer,
  RefreshCw,
  RotateCcw,
  History,
  Warehouse,
  HardHat,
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
  FIELD_WORKER: 'Faltante inicial',
  WAREHOUSE_KEEPER: 'Existencias en bodega',
  FIELD_RECHECK: 'Faltante neto',
  WAREHOUSE_RECOUNT: 'Nuevo conteo',
  CHIEF_DECISION: 'Decisión de jefatura',
  CHIEF_RESULT: 'Decisión final',
  CHIEF_PLAN: 'Instrucción de jefatura',
  CHIEF_NEXT: 'Cierre de jefatura',
  CHIEF_DRAFT: 'Borrador para revisión',
  CHIEF_REVIEW: 'Revisión actualizada',
  REPORT_REVIEW: 'Aviso a jefatura',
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
  BOTH: 'Revisar ambos',
  STOCK: 'Revisar el stock de bodega',
  FIELD: 'Verificar faltante',
  DRAFT: 'Evaluar una propuesta interna',
  NO_REPLY: 'Plazo agotado sin respuesta',
  PAUSE: 'En pausa',
  MANUAL: 'Revisión humana',
  NO_ANSWER: 'Sin respuesta',
  busy: 'Línea ocupada',
  completed: 'Finalizada',
  'in-progress': 'En curso',
  WAREHOUSE: 'Bodega',
  CHIEF: 'Jefatura',
};
function label(stage: string): string {
  if (stage.endsWith('_ACK')) return 'Acuse · ' + label(stage.slice(0, -4));
  if (/_CLARIFY(_2)?$/.test(stage)) return 'Aclaración · ' + label(stage.replace(/_CLARIFY(_2)?$/, ''));
  return labels[stage] ?? stage.replaceAll('_', ' ').toLowerCase();
}
function participant(role: string) {
  if (role.startsWith('FIELD_')) return 'field';
  if (role.startsWith('WAREHOUSE_')) return 'store';
  if (role.startsWith('CHIEF_') || role === 'REPORT_REVIEW') return 'chief';
  return 'supplier';
}
const icons = { field: HardHat, store: Warehouse, chief: ClipboardCheck, supplier: Truck };
const secondary =
  'inline-flex items-center justify-center gap-2 border border-[var(--dx-line)] rounded-md px-3 min-h-10 font-semibold bg-white hover:bg-[var(--dx-soft)]';
const primary = 'dx-submit inline-flex items-center justify-center gap-2 px-4 min-h-10';

type DemoFeed = { steps: DemoStep[]; replies: DemoReply[]; people: DemoStatus['people'] };

// Some stages expose only their purpose. Never present a summary as a transcript.
const messageSummaries: Record<string, string> = {
  FIELD_WORKER: '¿Cuánto falta en terreno?',
  WAREHOUSE_KEEPER: '¿Cuánto material hay disponible físicamente?',
  FIELD_WORKER_UNRESOLVED: 'Faltante sin confirmar',
  WAREHOUSE_KEEPER_UNRESOLVED: 'Stock sin confirmar',
  FIELD_WORKER_ACK: 'Confirmación del reporte de terreno',
  WAREHOUSE_KEEPER_ACK: 'Confirmación del reporte de bodega',
};

function WhatsAppChat({ steps, replies, people, closed }: DemoFeed & { closed: boolean }) {
  // The report can be a step ahead of the status snapshot. Keep those replies visible too.
  const messages: { stage: string; step?: DemoStep; reply?: DemoReply }[] = steps
    .filter((s) => s.channel === 'WHATSAPP')
    .map((step) => ({ stage: step.stage, step }));
  for (const reply of replies) {
    if (participant(reply.role) === 'supplier') continue;
    const message = messages.find((m) => m.stage === reply.role);
    if (message) message.reply = reply;
    else messages.push({ stage: reply.role, reply });
  }

  return (
    <section className="dx-demo-chat" aria-label="Respuestas del equipo">
      <header>
        <MessageCircle size={23} />
        <h2>WhatsApp</h2>
        <span>Vista simulada</span>
      </header>
      {!messages.length && (
        <p className="dx-demo-empty">
          <MessagesSquare size={30} />
          {closed ? 'El ensayo terminó sin respuestas.' : 'Las respuestas aparecerán aquí cuando el equipo conteste.'}
        </p>
      )}
      <ol>
        {messages.map(({ stage, step, reply }) => {
          const who = participant(stage);
          const name = people[who].split(' · ')[0];
          const decision = stage.startsWith('CHIEF_RESULT') ? 'CHIEF_NEXT' : 'CHIEF_PLAN';
          const isFinalReply = !replies.some(
            (other) =>
              other.role === stage + '_CLARIFY' ||
              other.role === stage + '_2' ||
              (stage === 'CHIEF_DECISION' && other.role === 'CHIEF_CLARIFY'),
          );
          const choice = who === 'chief' && isFinalReply ? steps.find((s) => s.stage === decision)?.status : undefined;
          return (
            <li key={stage}>
              {step && (
                <div className="dx-demo-bubble dx-demo-out">
                  <b>
                    {step.detail ? 'Dextraba' : 'Resumen'} para {name}
                  </b>
                  <p>
                    {step.detail
                      ? step.detail
                          .split(/(\*[^*\n]+\*)/)
                          .map((part, i) => (i % 2 ? <strong key={i}>{part.slice(1, -1)}</strong> : part))
                      : (messageSummaries[stage] ?? label(stage))}
                  </p>
                  <small>
                    <time dateTime={step.at}>{time(step.at)}</time> · {label(step.status)}
                    {['DELIVERED', 'REPLIED'].includes(step.status) && <CheckCheck size={15} />}
                  </small>
                </div>
              )}
              {reply && (
                <div className="dx-demo-bubble">
                  <b>{name}</b> <span>· {label(stage)}</span>
                  <p>{reply.text}</p>
                  {reply.quantity && (
                    <small>
                      Registrado · {reply.quantity.label}
                      {reply.quantity.comparable ? '' : ' · Equivalencia pendiente'}
                    </small>
                  )}
                  {choice && <small>{label(choice)}</small>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function AgentMap({ steps, replies, people, calls }: DemoFeed & { calls: DemoStatus['calls'] }) {
  const roles = ['field', 'store', 'chief', 'supplier'] as const;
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
      <svg className="dx-demo-links" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
        <path d="M50 0 C50 14 24 8 24 26 M50 0 C50 14 76 8 76 26" />
      </svg>
      <ul>
        {roles.map((role) => {
          const voice = role === 'supplier';
          const Icon = icons[role];
          const last = steps.findLast(
            (s) => s.channel === (voice ? 'CALL' : 'WHATSAPP') && participant(s.stage) === role,
          );
          const status = voice ? (calls[0]?.status ?? last?.status) : last?.status;
          return (
            <li key={role} className="dx-demo-person">
              <b>
                <Icon size={16} /> {people[role]}
              </b>
              <span>
                {voice ? <PhoneCall size={13} /> : <MessageCircle size={14} />}
                {voice ? 'Twilio' : 'WhatsApp'}
                {answered.has(role) ? (
                  <CheckCircle2 size={15} aria-label="Respondió" />
                ) : (
                  status && ' · ' + label(status)
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LiveDemo() {
  const [key, setKey] = useState(demoOperator);
  const [snapshot, setSnapshot] = useState<{ data: DemoStatus; replies: DemoReply[]; updated: string }>();
  const [error, setError] = useState('');
  const [action, setAction] = useState<DemoAction>();
  const [operationError, setOperationError] = useState('');
  const [pending, setPending] = useState(false);
  const [archive, setArchive] = useState(false);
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
        if (archive) {
          const prior = await demoRequest(key, 'previous', signal);
          if (!signal.aborted) {
            setSnapshot({ ...prior, updated: new Date().toISOString() });
            setError('');
          }
          return;
        }
        const data = await demoRequest(key, 'status', signal);
        const replies = data.cases.some((c) => c.steps.some((s) => s.evidence && s.status === 'REPLIED'))
          ? await demoRequest(key, 'report', signal)
          : [];
        if (signal.aborted) return;
        setDemoOperator(key);
        setRestarting(false);
        setSnapshot({ data, replies, updated: new Date().toISOString() });
        setError('');
        if (data.closed) return;
        if (data.enabled && !document.hidden) delay = 1500;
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
  }, [key, pending, revision, archive, restarting, action]);

  function switchView(previous: boolean) {
    setError('');
    setOperationError('');
    setSnapshot(undefined);
    setAction(undefined);
    setArchive(previous);
  }

  function lock() {
    setDemoOperator('');
    setOperationError('');
    setArchive(false);
    setRestarting(false);
    setKey('');
    setSnapshot(undefined);
    setAction(undefined);
  }
  async function confirm() {
    if (!action || pending || archive || !snapshot) return;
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
  const exit = (
    <button
      type="button"
      className={secondary}
      disabled={pending}
      onClick={() => {
        lock();
        setError('');
      }}
    >
      Ocultar demo
    </button>
  );
  if (!snapshot)
    return (
      <div className="dx-demo dx-demo-access">
        {warning || <p role="status">{restarting ? 'Preparando el nuevo ensayo…' : 'Consultando la obra…'}</p>}
        {archive && (
          <button className={secondary} onClick={() => switchView(false)}>
            Volver al ensayo actual
          </button>
        )}
        {exit}
      </div>
    );
  const { data: d, replies, updated } = snapshot;
  const { work, people } = d;
  const steps = d.cases[0]?.steps ?? [];
  const voiceReplies = replies.filter((r) => participant(r.role) === 'supplier');
  const active = !d.closed && !d.finished;
  const draft = steps.find((s) => s.stage === 'CHIEF_REVIEW') ?? steps.find((s) => s.stage === 'CHIEF_DRAFT');
  const last = (role: string) => replies.findLast((r) => r.role.startsWith(role) && r.quantity)?.quantity;
  const stock = last('WAREHOUSE_');
  const net = last('FIELD_RECHECK');
  const shortage = net ?? last('FIELD_');
  const decision = steps.find((s) => s.stage === 'CHIEF_PLAN');
  const initialNet = replies.find((r) => r.role === 'FIELD_RECHECK')?.quantity;
  const delta = stock?.comparable ? stock.value - work.stock : null;
  const phase = archive
    ? 'Informe anterior'
    : d.closed
      ? 'Ensayo cerrado'
      : d.finished
        ? 'Seguimiento completado'
        : d.enabled
          ? label(d.cases[0]?.stage || 'CHECK_STOCK')
          : d.connected
            ? 'Listo para iniciar'
            : 'Vinculación pendiente';
  const canRetry =
    d.enabled &&
    d.calls.length === 1 &&
    d.calls[0].status === 'busy' &&
    steps.some((s) => s.stage === 'SUPPLIER_CALL' && s.status === 'NO_ANSWER');
  const startText = d.created ? 'Activar seguimiento' : actions.start;
  const buttonText = (a: DemoAction) => (a === 'start' ? startText : actions[a]);
  return (
    <section className="dx-demo" aria-label="Demo en vivo">
      <div className="dx-demo-heading">
        <div>
          <h2>
            <Building2 size={21} />
            {work.name}
          </h2>
          <p>
            {work.task} · {work.material}
            {d.created && (
              <span className="block">
                Ensayo del {date(d.created)} a las {time(d.created)}
              </span>
            )}
          </p>
        </div>
        <div className="dx-demo-actions">
          <span role="status" data-live={active && d.enabled}>
            {phase}
          </span>
          {!archive && d.canReset && (
            <button type="button" className={primary} disabled={pending || !!error} onClick={() => setAction('reset')}>
              <RotateCcw size={16} />
              Reiniciar ensayo
            </button>
          )}
          {(archive || d.hasPrevious) && (
            <button type="button" className={secondary} disabled={pending} onClick={() => switchView(!archive)}>
              <History size={16} />
              {archive ? 'Volver al ensayo actual' : 'Ver ensayo anterior'}
            </button>
          )}
          <button type="button" className={secondary} onClick={() => window.print()}>
            <Printer size={15} />
            Imprimir informe
          </button>
          {exit}
        </div>
      </div>
      {warning}
      {!archive && d.hasPrevious && active && !d.enabled && (
        <p className="dx-demo-ready" role="status">
          Obra preparada con los cuatro participantes. Los mensajes y la llamada solo se habilitan al activar el
          seguimiento.
        </p>
      )}
      {operationError && <p role="alert">{operationError}</p>}
      {d.warning && (
        <p role="alert">Hay una operación pendiente de revisión. Consulta el historial antes de continuar.</p>
      )}
      <div className="dx-demo-layout">
        <div>
          <div className="dx-demo-stock">
            <div>
              <span>Plan semanal</span>
              <strong>{work.required} unidades</strong>
            </div>
            <div>
              <span>Registro de bodega</span>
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
              <span>
                {!net
                  ? 'Faltante informado'
                  : initialNet && initialNet !== net
                    ? 'Último faltante neto'
                    : 'Faltante neto'}
              </span>
              <strong>{shortage?.label ?? 'Pendiente'}</strong>
              {initialNet && initialNet !== net && <small className="block">Primero · {initialNet.label}</small>}
              {shortage && !shortage.comparable && <small>Equivalencia pendiente</small>}
            </div>
          </div>
          {d.finished && decision && !draft && (
            <p className="dx-demo-ready mb-4">
              <strong>
                {decision.status === 'NO_REPLY' || decision.status === 'MANUAL'
                  ? 'Fin del ensayo'
                  : 'Decisión de jefatura'}
              </strong>
              {' · '}
              {label(decision.status)}. Seguimiento finalizado.
            </p>
          )}
          <WhatsAppChat steps={steps} replies={replies} people={people} closed={d.closed} />
          {draft && (
            <details open className="dx-demo-draft">
              <summary>Borrador de jefatura</summary>
              <p>{draft.detail?.replaceAll('*', '')}</p>
            </details>
          )}
        </div>
        <aside>
          <AgentMap steps={steps} replies={replies} people={people} calls={d.calls} />
          {!archive && d.closed && d.connected && (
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
              {d.connected ? (
                <p>
                  <CheckCircle2 size={16} /> Remitente verificado
                </p>
              ) : (
                <>
                  <p>En el WhatsApp del proveedor, abre Dispositivos vinculados y escanea el QR.</p>
                  {d.qr?.startsWith('data:image/png;base64,') ? (
                    <img width="238" height="238" src={d.qr} alt="QR privado de WhatsApp" />
                  ) : (
                    <p>Esperando código de vinculación…</p>
                  )}
                </>
              )}
              {!d.voiceReady && <p role="alert">La línea de voz aún no está disponible.</p>}
              {!d.enabled && (
                <button
                  type="button"
                  disabled={pending || !!error || !d.connected || !d.voiceReady}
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
          {(d.calls.length > 0 || voiceReplies.length > 0) && (
            <section className="dx-demo-call">
              <h2>
                <PhoneCall size={18} /> {people.supplier}
              </h2>
              <small>Twilio · {d.model}</small>
              {d.calls.map((c) => (
                <div key={c.at}>
                  <b>
                    {c.status === 'in-progress' && <AudioLines size={19} />}
                    {label(c.status)} · {time(c.at)}
                  </b>
                  <p>{c.summary || (c.reply ? 'Respuesta registrada' : 'Sin respuesta registrada')}</p>
                </div>
              ))}
              {voiceReplies.map((r) => (
                <blockquote key={r.role}>
                  <b>{label(r.role)}</b>
                  <p>{r.text}</p>
                </blockquote>
              ))}
            </section>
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
          <p>
            El agente consulta disponibilidad y plazos. El ensayo termina al registrar la decisión de jefatura, sin
            nuevas consultas, pedidos ni cambios de stock.
          </p>
        </aside>
      </div>
      <div className="dx-demo-footer">
        <span>
          {d.closed ? 'Seguimiento finalizado' : 'Cierre previsto el ' + date(d.expires) + ' a las ' + time(d.expires)}{' '}
          · Hora de Chile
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
                ? 'Se guardará el informe y se preparará otra hora de ensayo con los mismos cuatro participantes. WhatsApp conservará su sesión. El agente esperará a que actives el seguimiento.'
                : action === 'pause'
                  ? 'El cierre es definitivo para este ensayo. Podrás consultar las respuestas y el informe.'
                  : action === 'start'
                    ? 'Se enviarán mensajes reales a terreno, bodega y jefatura. El agente podrá llamar al proveedor por Twilio para consultar disponibilidad y plazos.'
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
