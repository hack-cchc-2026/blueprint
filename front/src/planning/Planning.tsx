import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, ChevronRight, ClipboardList,
  FileText, FlaskConical, MessageSquareText, RotateCcw, SlidersHorizontal, TriangleAlert, X,
} from 'lucide-react';
import { date, Gantt } from './Gantt';
import { Simulator, uf } from './Simulator';
import { days, defaultOption, pesos, reports, type Client, type Option, type Part, type ProjectView } from './client';
import './planning.css';

type Navigate = (path: string) => void;
type Props = { client: Client; path: string; navigate: Navigate };

function Portfolio({ client, navigate }: Pick<Props, 'client' | 'navigate'>) {
  const projects = client.portfolio();
  if (!projects.length) return <div className="sheet note">No tienes obras asignadas para consultar.</div>;
  return <>
    <section className="sheet portfolio" aria-label="Obras ordenadas por exposición">
      <div className="risk-row risk-head"><span>Obra</span><span>Último día previsto</span><span>Atraso</span><span>Sobrecosto proyectado</span></div>
      {projects.map(({ id, name, scenario, wbs }) => (
        <div key={id} className="risk-row">
          <div>
            <button className="text-btn" onClick={() => navigate('/obras/' + id)}>{name}<ChevronRight size={16} /></button>
            {scenario && <small>{reports[wbs].cause}</small>}
          </div>
          {scenario ? <>
            <span>{date(scenario.forecast.lastWorkDay)}</span>
            <span className={scenario.delayDays ? 'warning' : 'positive'}>{scenario.delayDays
              ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />}{days(scenario.delayDays)}</span>
            <div><b>{pesos(scenario.totalClp)}</b><small>{uf(scenario.totalUf)}</small></div>
          </> : <span className="no-data">Sin datos</span>}
        </div>
      ))}
    </section>
    {projects.map(p => p.scenario && <div className="plan-stack" key={p.id}>
      <div className="row">
        <h3>{p.name} <span className="muted">/ Diciembre 2026</span></h3>
        <div className="inline">
          <button className="outline-btn" onClick={() => navigate('/obras/' + p.id)}>Ver obra<ArrowRight size={15} /></button>
        </div>
      </div>
      <Gantt result={p.scenario} />
    </div>)}
  </>;
}

function DecisionLink({ view, navigate }: { view: ProjectView; navigate: Navigate }) {
  return <button className="primary-btn" onClick={() => navigate('/obras/' + view.id + '/decisiones/flete')}>
    <SlidersHorizontal size={16} />{view.decision ? 'Ver decisión' : 'Evaluar destrabe'}
  </button>;
}

function TrabasInbox({ client, navigate }: Pick<Props, 'client' | 'navigate'>) {
  const projects = client.portfolio().filter(p => p.scenario);
  if (!projects.length) {
    return <div className="sheet note">No hay trabas ni decisiones pendientes en tus obras.</div>;
  }
  return <section className="sheet portfolio" aria-label="Trabas activas y decisiones">
    <div className="risk-row risk-head">
      <span>Obra y traba</span>
      <span>Impacto en plazo</span>
      <span>Sobrecosto</span>
      <span>Acción</span>
    </div>
    {projects.map(p => (
      <div key={p.id} className="risk-row">
        <div>
          <strong>{p.name}</strong>
          <small>{reports[p.wbs].cause} · Partida {p.wbs} ({reports[p.wbs].name})</small>
        </div>
        <span className={p.scenario!.delayDays ? 'warning' : 'positive'}>
          {p.scenario!.delayDays ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />}
          {days(p.scenario!.delayDays)}
        </span>
        <div>
          <b>{pesos(p.scenario!.totalClp)}</b>
          <small>{uf(p.scenario!.totalUf)}</small>
        </div>
        <div>
          <DecisionLink view={p} navigate={navigate} />
        </div>
      </div>
    ))}
  </section>;
}

function Budget({ view }: { view: ProjectView }) {
  const labels = ['Presupuesto', 'Comprometido abierto', 'Devengado', 'Saldo'];
  return <section className="sheet budget">
    <h3>Presupuesto de obra <span className="muted">/ CLP</span></h3>
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Siete cuentas presupuestarias">
      <table>
        <thead><tr><th>Cuenta</th>{labels.map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{view.accounts.map(account =>
          <tr key={account.code}>
            <th scope="row">{account.code} · {account.name}</th>
            {account.budgetClp === null ? <td colSpan={4} className="muted">Sin datos</td> :
              [account.budgetClp, account.committedClp, account.spentClp, account.balance].map((amount, i) =>
                <td key={i} data-label={labels[i]}>{amount === null ? 'Sin datos' : pesos(amount)}</td>)}
          </tr>
        )}</tbody>
      </table>
    </div>
  </section>;
}

function Source({ wbs, open }: { wbs: Part; open: () => void }) {
  return <button className="text-btn" onClick={open}><FileText size={15} />Ver reporte {reports[wbs].source}</button>;
}

function Thread({ client, view, open }: { client: Client; view: ProjectView; open: () => void }) {
  const [query, setQuery] = useState('¿Qué obra está en riesgo y por qué?');
  const [answer, setAnswer] = useState<ReturnType<Client['ask']>>();
  return <section className="sheet thread">
    <h3><MessageSquareText size={18} />Consulta de obra</h3>
    <form className="inline" onSubmit={e => {
      e.preventDefault();
      setAnswer(client.ask(view.id, query, view.wbs));
    }}>
      <input aria-label="Pregunta sobre la obra" value={query} onChange={e => setQuery(e.target.value)} />
      <button className="outline-btn" disabled={!query.trim()}>Consultar</button>
    </form>
    {answer && <div role="status">
      <p>{answer.text}</p>
      {answer.source && <div className="row">
        <Source wbs={view.wbs} open={open} />
        <small>Cálculo del 16 dic 2026 · Plan v{view.scenario?.current.version}</small>
      </div>}
    </div>}
  </section>;
}

function Outcome({ view, reset }: { view: ProjectView; reset: () => void }) {
  const { decision, task } = view;
  if (!decision) return null;
  return <section className="sheet note row" role="status">
    <div>
      <h3><ClipboardList size={18} />{task ? 'Flete aprobado · DEMO-001' : 'Flete rechazado'}</h3>
      {task ? <>
        <p>{task.title}</p>
        <small>Tarea pendiente · {task.owner} · Vence el {date(task.due)} · Sin orden de compra</small>
      </> : <p>Se mantiene el plan vigente. No se generaron tareas.</p>}
    </div>
    <button className="outline-btn" onClick={reset}><RotateCcw size={15} />Reiniciar demo</button>
  </section>;
}

function Project({ client, path, navigate, id, decisionPage }: Props & { id: string; decisionPage: boolean }) {
  const initial = client.project(id);
  const [option, setOption] = useState<Option>(() => initial?.decision?.option ?? {
    ...defaultOption, wbs: initial?.wbs ?? 'B',
  });
  const [revision, setRevision] = useState(0);
  const [reviewed, setReviewed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const view = client.project(id, option.wbs);
  if (!view || (!view.scenario && decisionPage)) return <Unavailable navigate={navigate} />;
  const { name, scenario, wbs, decision } = view;
  if (!scenario) return <>
    <Heading title={name} />
    <div className="sheet note"><h3>Sin datos</h3><p>Esta obra aún no tiene una planificación publicada.</p></div>
  </>;
  const report = reports[wbs];
  const preview = decisionPage ? decision?.result ?? client.simulate(id, option) : scenario;
  const showReport = () => dialog.current?.showModal();
  const refresh = () => setRevision(n => n + 1);
  function reset() {
    client.reset();
    setOption(defaultOption);
    setReviewed(false);
    refresh();
  }
  return <>
    <Heading title={decisionPage ? 'Evaluar destrabe' : name} />
    <Outcome view={view} reset={reset} />
    <section className="sheet situation">
      <div className="row">
        <div className="inline">
          <strong>{decisionPage ? name : 'Partida afectada'}</strong>
          <div className="parts" role="group" aria-label="Partida afectada">
            {(['B', 'C'] as const).map(key =>
              <button key={key} disabled={!!decision} aria-pressed={wbs === key}
                onClick={() => {
                  setOption({ ...option, wbs: key, recoverDays: Math.min(option.recoverDays, reports[key].slip) });
                  setReviewed(false);
                }}>{key} · {reports[key].name}</button>)}
          </div>
        </div>
      </div>
      <div className="report-line">
        <span><TriangleAlert size={15} />{report.cause} · {days(report.slip)} de atraso inicial</span>
        <span>Adquisiciones</span>
        <Source wbs={wbs} open={showReport} />
        {view.roles.includes('SITE_CHIEF') && !decision && <button className="text-btn" disabled={reviewed} onClick={() => {
          try {
            client.review(id, wbs);
            setReviewed(true);
          } catch { setError('No pudimos revisar la restricción. Vuelve a intentarlo.'); }
        }}>{reviewed ? 'Revisión guardada en la demo' : 'Confirmar partida'}</button>}
      </div>
      {wbs === 'C' && <p className="slack-note" aria-live="polite">
        {preview.forecast.floatDays.C === 0
          ? `La pintura usa los ${days(preview.baseline.floatDays.C)} de holgura y mantiene la fecha de entrega.`
          : preview.forecast.floatDays.C === preview.baseline.floatDays.C
            ? `La pintura conserva los ${days(preview.forecast.floatDays.C)} de holgura. La fecha de entrega no cambia.`
            : `A la pintura le queda ${days(preview.forecast.floatDays.C)} de holgura. La fecha de entrega no cambia.`}
      </p>}
      {error && <p role="alert">{error}</p>}
      {!decisionPage && <div className="facts" aria-live="polite">
        <div><span>Último día base</span><b>{date(scenario.baseline.lastWorkDay)}</b></div>
        <div><span>Vigente · v{scenario.current.version}</span><b>{date(scenario.current.lastWorkDay)}</b></div>
        <div><span>Previsto</span><b>{date(scenario.forecast.lastWorkDay)}</b></div>
        <div><span>Días extra</span><b className={scenario.delayDays ? 'warning' : 'positive'}>{scenario.delayDays}</b></div>
        <div><span>Sobrecosto proyectado</span><b>{pesos(scenario.totalClp)}</b><small>{uf(scenario.totalUf)}</small></div>
      </div>}
    </section>
    {decisionPage && <Simulator key={revision} client={client} view={view} option={option} setOption={setOption} result={preview} refresh={refresh} />}
    {decisionPage && <h3>{decision?.status === 'REJECTED' ? 'Alternativa rechazada' : 'Plazo con flete'} <span className="muted">/ Diciembre 2026</span></h3>}
    <Gantt key={wbs} result={preview} />
    {!decisionPage && <>
      <Thread key={wbs + revision} client={client} view={view} open={showReport} />
      <Budget view={view} />
    </>}
    <dialog ref={dialog} aria-labelledby="source-title" className="source-dialog">
      <div className="row"><h3 id="source-title">Reporte {report.source}</h3>
        <button className="outline-btn" aria-label="Cerrar reporte" onClick={() => dialog.current?.close()}><X size={16} /></button>
      </div>
      <p>Terreno · Piso 3, sector poniente · 16 dic 2026</p>
      <blockquote>“{report.text}”</blockquote>
      <p>{wbs} · {report.name} · Adquisiciones</p>
      <small>Fuente simulada · Plan v2 · {pesos(scenario.assumptions.siteFixedDailyClp)} CLP de costo fijo diario.</small>
      <button className="primary-btn" onClick={() => dialog.current?.close()}>{path.includes('decisiones') ? 'Volver al cálculo' : 'Volver a la obra'}</button>
    </dialog>
  </>;
}

function Heading({ title }: { title: string }) {
  return <div className="row plan-title"><h2>{title}</h2>
    <div className="inline">
      <span className="cut-date"><CalendarDays size={14} />Corte 16 dic 2026</span>
      <span className="demo-label"><FlaskConical size={14} />Datos simulados</span>
    </div>
  </div>;
}

function Unavailable({ navigate }: Pick<Props, 'navigate'>) {
  return <div className="sheet note"><h3>Obra no disponible</h3>
    <button className="text-btn" onClick={() => navigate('/portafolio')}>Volver al portafolio</button>
  </div>;
}

export function Planning(props: Props) {
  const { client, path, navigate } = props;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, [path]);
  const match = path.match(/^\/obras\/([^/]+)(\/decisiones\/flete)?\/?$/);
  const id = match?.[1];
  const decisionPage = !!match?.[2];
  return <div className="planning plan-stack" ref={root} tabIndex={-1}>
    {path === '/trabas' || path === '/trabas/' ? <>
      <Heading title="Trabas y Decisiones" />
      <TrabasInbox client={client} navigate={navigate} />
    </> : path === '/portafolio' || path === '/portafolio/' ? <>
      <Heading title="Portafolio de obras" />
      <Portfolio client={client} navigate={navigate} />
    </> : id ? <>
      <button className="text-btn back-link" onClick={() => navigate(decisionPage ? '/trabas' : '/portafolio')}>
        <ArrowLeft size={15} />{decisionPage ? 'Trabas y Decisiones' : 'Portafolio'}
      </button>
      <Project key={id} {...props} id={id} decisionPage={decisionPage} />
    </> : <Unavailable navigate={navigate} />}
  </div>;
}
