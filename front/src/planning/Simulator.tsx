import { dateOf, day } from '@shared/planning/calendar';
import { clpToUf } from '@shared/finance/money';
import { useState } from 'react';
import { Check, Minus, Plus, Truck, X } from 'lucide-react';
import { date } from './Gantt';
import { days, pesos, reports, type Client, type Forecast, type Option, type ProjectView } from './client';

export const uf = (amount: string | null) => amount ? amount.replace('.', ',') + ' UF' : 'UF pendiente';
const costPattern = /^(0|[1-9]\d{0,14})$/;

interface Props {
  client: Client;
  view: ProjectView;
  option: Option;
  setOption: (value: Option) => void;
  result: Forecast;
  refresh: () => void;
}

export function Simulator({ client, view, option, setOption, result, refresh }: Props) {
  const [raw, setRaw] = useState(option.costClp);
  const [error, setError] = useState('');
  const { withoutAction, recoveredDays, assumptions } = result;
  const locked = !!view.decision;
  const allowed = view.roles.includes('SITE_ADMIN');
  const limit = reports[option.wbs].slip;
  const valid = costPattern.test(raw);
  const rate = assumptions.ufRate;
  function resolve(status: 'APPROVED' | 'REJECTED') {
    if (!valid) return;
    try {
      client.resolve(view.id, option, status);
      refresh();
    } catch {
      setError('No se pudo resolver la decisión. Revisa tus permisos e inténtalo otra vez.');
    }
  }
  return (
    <section className="sheet comparison" aria-label="Simulador financiero">
      <div className="controls">
        <h3><Truck size={19} />Flete expreso</h3>
        <label htmlFor="shipping">Costo del flete (CLP)</label>
        <div className="cost-field">
          <span>$</span>
          <input id="shipping" inputMode="numeric" value={raw} disabled={locked}
            aria-invalid={!valid} aria-describedby={!valid ? 'cost-error' : undefined}
            onChange={event => {
              const value = event.target.value;
              setRaw(value);
              if (costPattern.test(value)) setOption({ ...option, costClp: value });
            }} />
        </div>
        {!valid && <small id="cost-error" role="alert">Ingresa hasta 15 dígitos en pesos, sin puntos ni decimales.</small>}
        <label htmlFor="recover">Días por recuperar</label>
        <div className="adjust">
          <button aria-label="Restar un día" disabled={locked || option.recoverDays === 0}
            onClick={() => setOption({ ...option, recoverDays: option.recoverDays - 1 })}><Minus size={15} /></button>
          <output htmlFor="recover">{days(option.recoverDays)}</output>
          <button aria-label="Sumar un día" disabled={locked || option.recoverDays === limit}
            onClick={() => setOption({ ...option, recoverDays: option.recoverDays + 1 })}><Plus size={15} /></button>
        </div>
        <input id="recover" type="range" min="0" max={limit} disabled={locked} value={option.recoverDays}
          onChange={event => setOption({ ...option, recoverDays: Number(event.target.value) })} />
        <small>Máximo de {days(limit)} en {reports[option.wbs].name}.</small>
      </div>
      <div className="outcome" aria-live="polite">
        <h3>Comparación de alternativas</h3>
        <table>
          <thead><tr><th scope="col">Concepto</th><th scope="col">Esperar</th><th scope="col">Con flete</th></tr></thead>
          <tbody>
            <tr><th>Último día</th><td>{date(dateOf(day(withoutAction.endExclusive) - 1))}</td><td>{date(result.forecast.lastWorkDay)}</td></tr>
            <tr><th>Atraso</th><td>{days(withoutAction.delayDays)}</td><td>{days(result.delayDays)}</td></tr>
            <tr><th>Fijo adicional</th><td>{pesos(withoutAction.riskClp)}</td><td>{pesos(result.riskClp)}</td></tr>
            <tr><th>Flete</th><td>{pesos(withoutAction.interventionClp)}</td><td>{valid ? pesos(result.interventionClp) : '—'}</td></tr>
            <tr className="total">
              <th>Sobrecosto</th>
              <td>{pesos(withoutAction.totalClp)}<small>{uf(rate ? clpToUf(withoutAction.totalClp, rate.clpPerUf) : null)}</small></td>
              <td>{valid ? <>{pesos(result.totalClp)}<small>{uf(result.totalUf)}</small></> : '—'}</td>
            </tr>
          </tbody>
        </table>
        <div className={'benefit ' + (!valid || BigInt(result.projectedBenefitClp) < 0n ? 'loss' : '')}>
          <div><strong>Beneficio neto proyectado</strong>
            <small>{recoveredDays ? 'La entrega se adelanta ' + days(recoveredDays) : 'La fecha de entrega no cambia'}</small>
          </div>
          <div><b>{valid ? pesos(result.projectedBenefitClp) : '—'}</b><small>{valid && uf(result.projectedBenefitUf)}</small></div>
        </div>
        <details><summary>Supuestos del cálculo</summary>
          <p>Se cuentan días corridos desde el fin base. Cada día extra cuesta {pesos(assumptions.siteFixedDailyClp)} CLP en gastos fijos de obra.</p>
          <p>El beneficio compara los dos sobrecostos. {rate
            ? 'Tasa ficticia de ' + pesos(rate.clpPerUf) + ' por UF al ' + date(assumptions.valuationDate) + '.'
            : 'UF pendiente para la fecha de cálculo.'}</p>
        </details>
        {!locked && (allowed ?
          <div className="decision-actions row">
            <small>Decisión local. No se emite una orden de compra.</small>
            <div className="inline">
              <button className="outline-btn" disabled={!valid} onClick={() => resolve('REJECTED')}><X size={15} />Rechazar</button>
              <button className="primary-btn" disabled={!valid} onClick={() => resolve('APPROVED')}><Check size={16} />Aprobar</button>
            </div>
          </div> : <small>Solo administración de obra puede aprobar o rechazar.</small>)}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
