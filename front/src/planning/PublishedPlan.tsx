import { useState, type FormEvent } from 'react';
import { CalendarDays, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { NamedTask } from '@shared/planning/publication';
import { api, type RealPlanningProject } from '../lib/api';
import './planning.css';

interface Props {
  view: RealPlanningProject;
  reload: () => void;
}

function taskRow(task?: NamedTask) {
  return {
    wbs: task?.wbs ?? '', name: task?.name ?? '', days: String(task?.durationDays ?? 1),
    predecessors: task?.predecessors.join(', ') ?? '', earliestStart: task?.earliestStart ?? '',
    sameDay: task?.sameDayPredecessors ?? [],
    progress: task?.progress,
  };
}

function PlanForm({ view, reload, cancel }: Props & { cancel: () => void }) {
  // Live updates must not advance the optimistic lock of an open draft.
  const [{ id: projectId, current, siteFixedDailyClp }] = useState(view);
  const [tasks, setTasks] = useState(() => current?.tasks.map(taskRow) ?? [taskRow()]);
  const [price, setPrice] = useState(current?.ufRate?.clpPerUf ?? '');
  const [source, setSource] = useState(current?.ufRate?.source ?? '');
  const [cut, setCut] = useState(current?.valuationDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.hseBlocks?.length) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError('');
    try {
      await api.publish(projectId, {
        expectedVersion: current?.version ?? 0, calendar: 'CALENDAR_DAYS',
        startDate: String(data.get('startDate')), valuationDate: cut,
        siteFixedDailyClp: String(data.get('daily')),
        ufRate: price ? { clpPerUf: price.replace(',', '.'), source } : null,
        tasks: tasks.map(t => {
          const predecessors = t.predecessors.split(',').map(s => s.trim()).filter(Boolean);
          const sameDayPredecessors = t.sameDay.filter(id => predecessors.includes(id));
          return {
            name: t.name, wbs: t.wbs.trim(), durationDays: Number(t.days), predecessors,
            ...(sameDayPredecessors.length && { sameDayPredecessors }),
            earliestStart: t.earliestStart || undefined, progress: t.progress,
          };
        }),
      });
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo publicar el plan.');
      setSaving(false);
    }
  }

  return <form className="sheet note plan-form" onSubmit={publish}>
    <fieldset className="plan-stack" disabled={saving}>
      <div>
        <h3>{current ? 'Nueva versión' : 'Línea base'}</h3>
        <p className="muted">La Gantt usa días corridos, incluidos fines de semana y feriados. Editar la jornada de la obra cambia los horarios de gestión y conserva las fechas de la Gantt.</p>
      </div>
      <div className="plan-fields">
        <label>Inicio de obra<input type="date" name="startDate" defaultValue={current?.startDate} required /></label>
        <label>Fecha de corte<input type="date" value={cut} required onChange={e => {
          setCut(e.target.value);
          setPrice('');
          setSource('');
        }} /></label>
        <label>Costo diario en CLP<input inputMode="numeric" required name="daily" pattern="0|[1-9][0-9]{0,17}"
          defaultValue={current?.siteFixedDailyClp ?? siteFixedDailyClp} /></label>
        <label>UF al corte en CLP<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)}
          placeholder="Opcional" pattern="[0-9]{1,14}([.,][0-9]{1,10})?" /></label>
        <label>Fuente de la UF<input value={source} onChange={e => setSource(e.target.value)}
          required={!!price} disabled={!price} maxLength={200} /></label>
      </div>
      <div className="plan-tasks">
        <h3>Partidas</h3>
        <p className="muted">Separa los códigos WBS de las predecesoras con comas. Usa 0 días para un hito.</p>
        {tasks.map((row, i) => {
          const field = (key: keyof Omit<typeof row, 'progress' | 'sameDay'>) => ({
            value: row[key],
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setTasks(tasks.map((t, j) =>
              i === j ? { ...t, [key]: e.target.value } : t)),
          });
          return <fieldset className="plan-fields task-fields" key={i} aria-label={'Partida ' + (i + 1)}>
            <label>WBS<input required maxLength={64} {...field('wbs')} /></label>
            <label>Nombre de partida<input required maxLength={160} {...field('name')} /></label>
            <label>Días<input type="number" min="0" step="1" required {...field('days')} /></label>
            <label>Predecesoras<input {...field('predecessors')} /></label>
            <label>Inicio mínimo<input type="date" {...field('earliestStart')} /></label>
            <button type="button" className="outline-btn" aria-label={'Quitar partida ' + (i + 1)}
              disabled={tasks.length === 1} onClick={() => setTasks(tasks.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
            {row.progress && <small>Se conserva el avance desde el {row.progress.actualStart}.</small>}
            {row.sameDay.map(id => row.predecessors.split(',').some(s => s.trim() === id) && (
              <small key={id}>Puede comenzar el día en que termina {id}.</small>
            ))}
          </fieldset>;
        })}
        <button type="button" className="text-btn" onClick={() => setTasks([...tasks, taskRow()])}>
          <Plus size={16} />Agregar partida
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="inline">
        <button disabled={!!view.hseBlocks?.length} className="primary-btn">{saving ? 'Publicando…' : current ? 'Publicar versión' : 'Publicar línea base'}</button>
        <button type="button" className="outline-btn" onClick={cancel}>Cancelar</button>
      </div>
    </fieldset>
  </form>;
}

export function PublishedPlan({ view, reload }: Props) {
  const [editing, setEditing] = useState(false);
  const { current, canPublish } = view;
  return <section className="planning plan-stack">
    {!!view.hseBlocks?.length && <p role="status" className="text-[#991B1B]">
      Publicación y avance bloqueados por seguridad · {view.hseBlocks.join(', ')}
      {view.scenario && <span className="block">La proyección es provisional. El cierre de seguridad aún no tiene fecha confirmada.</span>}
    </p>}
    <div className="row">
      {current ? <div className="inline">
        <h3>Plan vigente · v{current.version}</h3>
        <span className="cut-date"><CalendarDays size={14} />Corte {current.valuationDate} · Días corridos</span>
      </div> : <span className="muted">{canPublish ? 'Define la planificación inicial de la obra.' : 'Sin línea base publicada'}</span>}
      {!editing && <div className="inline">
        <button className="outline-btn" onClick={reload}><RefreshCw size={14} />Actualizar</button>
        {canPublish && <button className="primary-btn" disabled={!!view.hseBlocks?.length} onClick={() => setEditing(true)}>
          <Plus size={16} />{current ? 'Nueva versión' : 'Crear línea base'}
        </button>}
      </div>}
    </div>
    {editing && canPublish && <PlanForm view={view} reload={() => { setEditing(false); reload(); }} cancel={() => setEditing(false)} />}
  </section>;
}
