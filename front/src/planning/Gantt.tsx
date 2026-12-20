import { memo, useMemo, useState } from 'react';
import { Check, Diamond, GitBranch } from 'lucide-react';
import { dateOf, day } from '@shared/planning/calendar';
import type { ScheduledTask } from '@shared/planning/contracts';
import { days, type Forecast } from './client';

const names: Record<string, string> = { A: 'Preparación', B: 'Losa', C: 'Pintura', D: 'Entrega' };
const short = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export function date(value: string | null) {
  return value ? short.format(new Date(value + 'T00:00:00Z')).replace('.', '') : 'Sin datos';
}
const span = (task: ScheduledTask) => day(task.earlyEndExclusive) - day(task.earlyStart);
function range(task: ScheduledTask) {
  const start = date(task.earlyStart);
  return span(task) === 1 ? start : start + ' – ' + date(dateOf(day(task.earlyEndExclusive) - 1));
}

export const Gantt = memo(function Gantt({ result }: { result: Forecast }) {
  const { baseline, forecast, assumptions, withoutAction } = result;
  const [selected, setSelected] = useState(assumptions.constraints[0].wbs);
  const first = day(baseline.tasks[0].earlyStart);
  const count = Math.max(10, day(withoutAction.endExclusive) - first);
  const position = (task: ScheduledTask) => ({
    left: (day(task.earlyStart) - first) * 100 / count + '%',
    width: span(task) * 100 / count + '%',
  });
  const ticks = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const value = dateOf(first + i);
        const weekday = new Date(value + 'T00:00:00Z').getUTCDay();
        return {
          value,
          day: value.slice(-2),
          label: 'DLMMJVS'[weekday],
          weekend: weekday === 0 || weekday === 6,
        };
      }),
    [first, count],
  );
  const baselineByWbs = useMemo(
    () => new Map(baseline.tasks.map((t) => [t.wbs, t])),
    [baseline.tasks],
  );
  const forecastByWbs = useMemo(
    () => new Map(forecast.tasks.map((t) => [t.wbs, t])),
    [forecast.tasks],
  );
  const active = (selected ? forecastByWbs.get(selected) : undefined) ?? forecast.tasks[0];
  const base = (selected ? baselineByWbs.get(selected) : undefined) ?? baseline.tasks[0];
  const finished = active.startReasons.includes('ACTUAL');
  return (
    <section className="sheet gantt" aria-label="Carta Gantt">
      <div className="gantt-heading row">
        <h3>Carta Gantt</h3>
        <div className="legend">
          <span><i className="key-base" />Base</span>
          <span><i className="key-critical" />Crítica</span>
          <span><i className="key-float" />Con holgura</span>
          <span><Check size={14} />Terminada</span>
        </div>
      </div>
      <div className="time-grid">
        <div className="time-head">
          <b>Partida</b>
          <div className="ticks">
            {ticks.map(t => <div key={t.value} className={t.value === assumptions.valuationDate ? 'cut' : t.weekend ? 'weekend' : ''}>
              <span>{t.label}</span><b>{t.day}</b>
            </div>)}
          </div>
        </div>
        {forecast.tasks.map(t => {
          const original = baselineByWbs.get(t.wbs)!;
          const done = t.startReasons.includes('ACTUAL');
          const label = done ? 'Terminada' : t.critical ? 'Crítica' : days(t.floatDays) + ' de holgura';
          return (
            <button key={t.wbs} onClick={() => setSelected(t.wbs)} aria-pressed={selected === t.wbs}
              className="time-row" aria-label={t.wbs + ' · ' + names[t.wbs] + ', ' + label + ', ' + range(t)}>
              <span className="task-label">
                <b>{t.wbs}</b><span>{names[t.wbs]}<small>{label}</small></span>
              </span>
              <span className="track" aria-hidden="true">
                <span className="ticks">{ticks.map(tick =>
                  <span key={tick.value} className={tick.value === assumptions.valuationDate ? 'cut' : tick.weekend ? 'weekend' : ''} />
                )}</span>
                <span className="base-bar" style={position(original)} />
                <span className={'bar ' + (done ? 'done' : t.critical ? 'critical' : 'float')} style={position(t)}>
                  {done ? <Check size={14} /> : t.critical && <Diamond size={10} fill="currentColor" />}
                  <span>{span(t)} d</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="task-info" aria-live="polite">
        <GitBranch size={17} />
        <span><strong>{active.wbs} · {names[active.wbs]}</strong> &nbsp; {range(active)} · {days(span(active))}</span>
        <span>Base {range(base)}</span>
        <span>{finished ? 'Avance 100 %' : active.critical ? 'Ruta crítica' : days(active.floatDays) + ' de holgura'}</span>
        {active.blockingPredecessors.length > 0 && <span>Depende de {active.blockingPredecessors.join(' y ')}</span>}
        {active.bindingConstraintIds.length > 0 && <span>Inicio restringido</span>}
      </div>
    </section>
  );
});
