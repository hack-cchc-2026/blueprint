import { useEffect, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  AudioLines,
  Check,
  ChevronDown,
  CircleHelp,
  CircleStop,
  FileSpreadsheet,
  History,
  Paperclip,
  SquarePen,
  X,
} from 'lucide-react';
import { type AuthUser, type ProjectItem } from '../lib/api';
import type { NavTab } from '../App';
import type { Outcome, Result } from './tools';
import { confidential, prepareCommand } from './engine';
import { Owl } from './Owl';
import { ReplyMarkdown } from './ReplyMarkdown';
import { useOwlDrag } from './useOwlDrag';
import { useDictation } from './dictation';
import './assistant.css';

interface Props {
  user: AuthUser;
  projects: ProjectItem[];
  section: NavTab;
  logout: () => Promise<void>;
  refresh: (action: string) => Promise<void>;
}

interface Turn extends Result {
  fromUser?: boolean;
  failed?: boolean;
}

const suggestions: Record<NavTab, string> = {
  projects: 'Lista mis obras',
  planning: 'Muéstrame el portafolio',
  decisions: 'Lista las alertas de seguridad',
  contacts: 'Lista contactos',
  automations: 'Lista automatizaciones',
  calls: 'Lista llamadas',
  whatsapp: 'Lee los mensajes de WhatsApp',
  users: 'Lista usuarios',
  erp: 'Consulta el stock del ERP',
  assistant: '¿Qué obras necesitan más atención?',
  vector: '¿Qué dijo el proveedor en la última llamada o WhatsApp?',
};

function activity(name: string) {
  if (/planning|lookahead|weekly|project|building/.test(name)) return 'blueprint';
  if (/call|whatsapp/.test(name)) return 'type';
  if (/material|dispatch|warehouse/.test(name)) return 'hammer';
  if (/create|edit|update|set_|hse|publish/.test(name)) return 'write';
  if (/list|inspect|_status|_detail/.test(name)) return 'inspect';
  return 'think';
}

export default function Assistant({ user, projects, section, logout, refresh }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [projectId, select] = useState('');
  const [working, setWorking] = useState<'plan' | 'execute'>();
  const [pose, setPose] = useState('idle');
  const [pending, setPending] = useState<Outcome>();
  const [file, setFile] = useState<File>();
  const [notice, setNotice] = useState('');
  const [sleeping, sleep] = useState(false);
  const [help, setHelp] = useState(false);
  const speech = useDictation();
  const input = useRef<HTMLTextAreaElement>(null);
  const uploader = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { launcher, flight, corner, handlers } = useOwlDrag(show);
  const task = useRef<AbortController | null>(null);
  const action = useRef('');
  const locked = useRef(false);
  const recent = useRef<string[]>([]);
  const locationApplied = useRef<string | undefined>(undefined);
  const role = user.tenantRole !== 'MEMBER';
  const project = projects.find((p) => p.id === projectId);
  const welcome = !turns.length || help;

  useEffect(() => {
    if (working || pending || locationApplied.current === location.key) return;
    const requested =
      matchPath('/obras/:projectId/*', location.pathname)?.params.projectId ??
      new URLSearchParams(location.search).get('projectId') ??
      location.hash.match(/^#obra-(.+)$/)?.[1];
    if (requested && !projects.some((p) => p.id === requested)) return;
    locationApplied.current = location.key;
    if (requested && requested !== projectId) {
      recent.current = [];
      select(requested);
    }
  }, [location, projects, pending, working, projectId]);

  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => {
    const container = log.current;
    const last = container?.lastElementChild;
    if (!container || !last) return;
    container.scrollTop = welcome
      ? 0
      : container.scrollHeight - Math.max(container.clientHeight, last.clientHeight + 32);
  }, [turns, open, working, pending, notice, welcome, help]);
  useEffect(() => {
    const container = log.current;
    if (!container || welcome) return;
    // Keep the latest reply visible as the draft grows, unless the reader scrolled back.
    let atEnd = true;
    const track = () => {
      atEnd = container.scrollHeight - container.scrollTop - container.clientHeight < 2;
    };
    track();
    const observer = new ResizeObserver(() => {
      if (atEnd) container.scrollTop = container.scrollHeight;
    });
    observer.observe(container);
    container.addEventListener('scroll', track);
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', track);
    };
  }, [open, welcome]);
  useEffect(() => {
    if (open || working || pending) {
      sleep(false);
      return;
    }
    const id = window.setTimeout(() => sleep(true), 60000);
    return () => clearTimeout(id);
  }, [open, working, pending, sleeping]);
  useEffect(() => {
    if (working || pending || pose === 'idle') return;
    const id = window.setTimeout(() => setPose('idle'), pose === 'speak' ? 2700 : 2000);
    return () => clearTimeout(id);
  }, [pose, pending, working]);

  function show() {
    setOpen(true);
    if (!pending && !working) {
      setPose(sleeping ? 'wake' : 'wave');
      requestAnimationFrame(() => input.current?.focus());
    }
  }
  function close() {
    speech.abort();
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  function append(turn: Turn) {
    setTurns((old) => [...old.slice(-39), turn]);
  }
  function clear() {
    if (working) return;
    speech.abort();
    speech.reset();
    task.current?.abort();
    recent.current = [];
    setTurns([]);
    setPending(undefined);
    setNotice('');
    setFile(undefined);
    setDraft('');
    setHelp(false);
    setPose('idle');
    input.current?.focus();
  }
  function visit(path: string) {
    if (!/^\/(?![/\\])/.test(path)) return;
    navigate(path);
    close();
  }
  function error(cause: unknown) {
    setPose('error');
    append({ text: cause instanceof Error ? cause.message : 'No pude completar la solicitud.', failed: true });
  }
  function cancel() {
    if (locked.current) return;
    task.current?.abort();
    setPending(undefined);
    setNotice('');
    setFile(undefined);
    recent.current = [];
    append({ text: 'Acción cancelada.' });
    setPose('nod');
  }
  async function send(value: string) {
    const message = value.trim();
    if (locked.current || !message || speech.listening) return;
    if (confidential.test(message)) {
      setNotice('Quita las credenciales del mensaje. Usa el campo privado al confirmar.');
      return;
    }
    if (pending && /^(no|cancela(r)?|descarta(r)?)[.!]?$/i.test(message)) {
      setDraft('');
      cancel();
      return;
    }
    if (pending && /^(s[ií]|ok|confirmo|confirmar?|dale|hazlo)[.!]?$/i.test(message)) {
      setDraft('');
      setNotice('Usa el botón Confirmar para ejecutar la acción revisada.');
      return;
    }
    locked.current = true;
    // The URL changes as soon as a tab is picked, even while React is still
    // loading it. A delayed command can offer its link without taking over.
    const submittedFrom = window.location.href;
    task.current?.abort();
    const controller = (task.current = new AbortController());
    const signal = controller.signal;
    action.current = '';
    setPending(undefined);
    setWorking('plan');
    setPose('think');
    setHelp(false);
    setDraft('');
    setNotice('');
    speech.reset();
    append({ fromUser: true, text: message + (file ? '\n📎 ' + file.name : '') });
    try {
      const outcome = await prepareCommand({
        message,
        user,
        file,
        signal,
        section: section === 'vector' ? 'assistant' : section,
        projectId,
        logout,
        pending: pending?.draft,
        previous: recent.current,
        onAction: (name) => {
          action.current = name;
          setPose(activity(name));
        },
      });
      if (signal.aborted) return;
      recent.current = [...recent.current.slice(-3), message];
      if (outcome.execute) {
        setPending(outcome);
        setPose(outcome.animation || 'question');
      } else {
        if (outcome.selectedProject !== undefined) {
          select(outcome.selectedProject);
          recent.current = [];
        }
        if (outcome.animation !== 'question') setFile(undefined);
        append(outcome);
        setPose(outcome.animation || 'speak');
        if (outcome.navigate && outcome.path && window.location.href === submittedFrom) visit(outcome.path);
      }
    } catch (cause) {
      if (!signal.aborted) {
        recent.current = [...recent.current.slice(-3), message];
        error(cause);
      }
    } finally {
      locked.current = false;
      setWorking(undefined);
    }
  }
  async function confirm(secret?: string) {
    if (locked.current || !pending?.execute) return;
    locked.current = true;
    const command = pending;
    setWorking('execute');
    setPose(activity(action.current));
    setNotice('');
    setPending(undefined);
    setFile(undefined);
    setDraft('');
    append({ text: command.text });
    try {
      const result = await command.execute!(secret);
      if (task.current?.signal.aborted) return;
      append(result);
      setPose(result.animation || 'success');
      recent.current = [];
      if (action.current !== 'logout' && action.current !== 'download_whatsapp') {
        await refresh(action.current).catch(() =>
          setNotice('La acción terminó. Actualiza la vista para ver los cambios.'),
        );
      }
    } catch (cause) {
      if (!task.current?.signal.aborted) error(cause);
    } finally {
      locked.current = false;
      setWorking(undefined);
    }
  }
  const animation = speech.listening ? 'listen' : sleeping ? 'sleep' : draft && !working ? 'type' : pose;

  if (!open)
    return (
      <div
        className="owl-launcher"
        data-corner={corner}
        onPointerEnter={() => sleep(false)}
      >
        <button
          type="button"
          ref={launcher}
          className="owl-character"
          title="Abrir Destrabito · Arrastra o usa las flechas para cambiar de esquina"
          aria-description="Destrabito. Usa las flechas para cambiar de esquina."
          aria-label="Abrir asistente de obra"
          aria-expanded={false}
          {...handlers}
        >
          <Owl action={flight || animation} />
          {(working || pending) && <i />}
        </button>
      </div>
    );

  const examples = [
    suggestions[section],
    section === 'projects' ? '¿Qué acciones son prioritarias hoy?' : 'Lista mis obras',
    role ? 'Crea una obra Torre Sur con código OB-08' : 'Lista contactos',
  ];
  const privateLabel = pending?.passwordRequired ? 'Contraseña del nuevo usuario' : pending?.secretLabel;
  return (
    <section
      className="owl-panel"
      role="dialog"
      aria-label="Destrabito, asistente de obra"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}
    >
      <header>
        {!welcome && <Owl action={animation} />}
        <div className="owl-context">
          <strong>Destrabito</strong>
          <label>
            <select
              aria-label="Obra de referencia"
              value={projectId}
              disabled={!!pending || !!working}
              onChange={(e) => {
                select(e.target.value);
                recent.current = [];
              }}
            >
              <option value="">Todas mis obras</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
        </div>
        {!!turns.length && !pending && !working && (
          <button
            type="button"
            className="owl-icon"
            aria-pressed={help}
            title="Ejemplos"
            aria-label="Ejemplos"
            onClick={() => setHelp(!help)}
          >
            <CircleHelp size={18} />
          </button>
        )}
        <button
          type="button"
          className="owl-icon"
          disabled={!!working}
          title="Nueva conversación"
          aria-label="Nueva conversación"
          onClick={clear}
        >
          <SquarePen size={18} />
        </button>
        <button
          type="button"
          className="owl-icon"
          aria-label="Minimizar asistente"
          title="Minimizar asistente"
          onClick={close}
        >
          <ChevronDown size={22} />
        </button>
      </header>
      <div className="owl-log" ref={log} role="log" aria-label="Conversación">
        {welcome && (
          <div className="owl-welcome">
            {!help && (
              <div className="owl-portrait">
                <Owl action={animation} />
              </div>
            )}
            <h2>{help ? 'Ejemplos' : 'Hola, ' + user.fullName.split(' ')[0]}</h2>
            <p>{help ? 'Elige una instrucción y edítala antes de enviar.' : '¿Qué necesitas hacer hoy?'}</p>
            {(help
              ? [
                  ...examples,
                  'Abre planificación',
                  'Lista automatizaciones',
                  'Lista contactos',
                  'Abre equipo y permisos',
                  '¿Qué puedes hacer?',
                ]
              : examples
            )
              .filter((s, i, a) => a.indexOf(s) === i)
              .map((s) => (
                <button
                  type="button"
                  key={s}
                  disabled={speech.listening}
                  onClick={() => {
                    setDraft(s);
                    setHelp(false);
                    input.current?.focus();
                  }}
                >
                  {s}
                  <ArrowUpLeft size={16} />
                </button>
              ))}
            <button type="button" className="owl-examples" onClick={() => setHelp(!help)}>
              {help ? 'Volver' : 'Más ejemplos'}
            </button>
          </div>
        )}
        {!help &&
          turns.map((turn, i) => (
            <div
              key={i}
              className={'owl-turn' + (turn.fromUser ? ' owl-user' : '') + (turn.failed ? ' owl-error' : '')}
            >
              {turn.format ? (
                <ReplyMarkdown text={turn.text} report={turn.format === 'report'} />
              ) : (
                <p>{turn.text}</p>
              )}
              {turn.path && (
                <button type="button" onClick={() => visit(turn.path!)}>
                  Ver en la app <ArrowUpRight size={14} />
                </button>
              )}
              {turn.links?.map((link, j) => (
                <button key={j} type="button" onClick={() => visit(link.path)}>
                  {link.label} <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          ))}
        {working && (
          <p className="owl-busy">
            <History size={15} />
            {working === 'execute' ? 'Ejecutando…' : 'Consultando…'}
          </p>
        )}
        {pending && (
          <form
            className="owl-review"
            onSubmit={(event) => {
              event.preventDefault();
              const secret = new FormData(event.currentTarget).get('private');
              void confirm(typeof secret === 'string' ? secret : undefined);
            }}
          >
            <strong>Revisa antes de confirmar</strong>
            <p>{pending.text}</p>
            {privateLabel && (
              <label>
                {privateLabel}
                <input
                  name="private"
                  type="password"
                  required
                  autoComplete="new-password"
                  minLength={pending.passwordRequired ? 8 : 1}
                />
              </label>
            )}
            <div>
              <button type="button" onClick={cancel}>
                Cancelar
              </button>
              <button type="submit" disabled={!!draft.trim()}>
                <Check size={16} /> Confirmar
              </button>
            </div>
          </form>
        )}
      </div>
      <footer>
        {(notice || speech.error) && <p role="alert">{notice || speech.error}</p>}
        {file && (
          <div className="owl-file">
            <FileSpreadsheet size={16} />
            <span>{file.name}</span>
            {!pending && (
              <button type="button" aria-label="Quitar archivo" onClick={() => setFile(undefined)}>
                <X size={16} />
              </button>
            )}
          </div>
        )}
        <div className="owl-controls">
          <input
            ref={uploader}
            hidden
            type="file"
            accept=".csv,.xls,.xlsx"
            onChange={(e) => {
              const next = e.target.files?.[0];
              e.target.value = '';
              if (!next) return;
              if (!/\.(csv|xls|xlsx)$/i.test(next.name) || !next.size || next.size > 5 * 1024 * 1024)
                setNotice('Adjunta un CSV, XLS o XLSX de hasta 5 MB.');
              else {
                setFile(next);
                setNotice('');
                input.current?.focus();
              }
            }}
          />
          {!pending && !working && (
            <button
              type="button"
              title="Adjuntar CSV, XLS o XLSX"
              aria-label="Adjuntar CSV, XLS o XLSX"
              className="owl-icon"
              onClick={() => uploader.current?.click()}
            >
              <Paperclip size={19} />
            </button>
          )}
          <textarea
            ref={input}
            aria-label="Instrucción para el asistente"
            rows={1}
            maxLength={2000}
            readOnly={!!working || speech.listening}
            value={draft}
            placeholder={
              speech.listening
                ? 'Escuchando…'
                : pending
                  ? 'Escribe una corrección…'
                  : project
                    ? 'Pregunta por ' + project.code + '…'
                    : 'Escribe un mensaje…'
            }
            onChange={(e) => {
              setDraft(e.target.value);
              setNotice('');
              speech.reset();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(draft);
              }
            }}
          />
          {!pending && !working && (
            <button
              type="button"
              className="owl-icon"
              aria-pressed={speech.listening}
              title={speech.listening ? 'Detener dictado' : 'Dictar una instrucción'}
              aria-label={speech.listening ? 'Detener dictado' : 'Dictar una instrucción'}
              onClick={() => speech.toggle(draft, setDraft)}
            >
              {speech.listening ? <CircleStop size={20} /> : <AudioLines size={21} />}
            </button>
          )}
          {draft.trim() && !working && !speech.listening && (
            <button
              type="button"
              aria-label="Enviar instrucción"
              title="Enviar instrucción"
              className="owl-icon owl-send"
              onClick={() => void send(draft)}
            >
              <ArrowUp size={20} />
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}
