import { PhoneCall } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { WorkspaceDialog } from '../industrial/WorkspaceDialog';
import type { AuthUser, AutomationRuleItem, SupplyCase } from '../lib/api';
import { maskPhone } from '../lib/supply';
import { canTrial, prepareTrial } from '../lib/supply-trial';

type Props = {
  user: AuthUser;
  rule?: AutomationRuleItem;
  item: SupplyCase;
  disabled: boolean;
  refresh: () => Promise<void>;
};

const control = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-[var(--dx-line)] px-3 font-semibold';
type Phase = 'idle' | 'key' | 'checking' | 'confirm' | 'dialing' | 'pending' | 'unknown';

export function SupplyTrial({ user, rule, item, disabled, refresh }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const approval = useRef<Awaited<ReturnType<typeof prepareTrial>> | undefined>(undefined);
  const version = useRef(0);
  const eligible = canTrial(user,rule,item);
  const waiting = phase === 'checking' || phase === 'dialing';
  function dismiss() {
    if (phase === 'dialing') return;
    version.current++;
    approval.current = undefined;
    setPhase('idle');
    setError('');
  }
  useEffect(() => {
    if (!eligible && ['key','checking','confirm'].includes(phase)) dismiss();
  }, [eligible,phase]);
  useEffect(() => () => {
    version.current++;
    approval.current = undefined;
  }, []);

  async function validate(event: FormEvent) {
    event.preventDefault();
    if (disabled || !input.current || phase !== 'key') return;
    const attempt = ++version.current;
    const secret = input.current.value;
    input.current.value = '';
    setPhase('checking');
    setError('');
    try {
      const confirm = await prepareTrial(user,rule,item,secret);
      if (attempt !== version.current) return;
      approval.current = confirm;
      setPhase('confirm');
    } catch {
      if (attempt !== version.current) return;
      setError('No se pudo validar la llave. Revisa que esté vigente y que la voz real esté disponible.');
      setPhase('key');
    }
  }

  async function dial() {
    if (!approval.current || disabled || phase !== 'confirm') return;
    const confirm = approval.current;
    approval.current = undefined;
    setPhase('dialing');
    try {
      const result = await confirm(user,rule,item);
      setPhase(result === 'PENDING' ? 'pending' : 'unknown');
    } catch {
      setError('La gestión cambió. Revisa el destinatario y vuelve a validar la llave.');
      setPhase('key');
    }
    await refresh();
  }

  if (phase === 'unknown') return <p className="text-[var(--dx-rust)]" role="alert">
    No se pudo confirmar si la llamada comenzó. Revisa el historial de llamadas antes de cualquier otra acción.
  </p>;
  if (phase === 'pending') return eligible ? <p role="status">Llamada solicitada. Esperando el resultado en la cronología.</p> : null;
  if (!eligible && phase !== 'dialing') return null;
  if (phase === 'idle') return <button type="button" className={control} disabled={disabled} onClick={() => setPhase('key')}>
    <PhoneCall size={15}/> Autorizar llamada de ensayo
  </button>;

  return <WorkspaceDialog label="Autorizar llamada de ensayo" className="dx-supply-dialog" onDismiss={dismiss}>
    <div className="dx-dialog-body space-y-4 text-sm">
      <h2>Una llamada real de ensayo</h2>
      <div>
        <p className="font-semibold">{rule?.projectName} · {item.title}</p>
        <p>Saldo de {item.remaining} {item.unit === 'unidad' && item.remaining !== 1 ? 'unidades' : item.unit} · Proveedor {maskPhone(item.trialDestination)}</p>
      </div>
      <p>El agente llamará una sola vez para consultar cantidad, fecha y hora de entrega. El ensayo no autoriza compras ni pagos.</p>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {phase === 'key' || phase === 'checking' ?
        <form autoComplete="off" onSubmit={validate} className="space-y-3">
          <label className="block font-medium">Llave de ensayo de un uso
            <input type="password" ref={input} required autoComplete="off" disabled={waiting}
              className="mt-1 block min-h-11 w-full rounded border border-[var(--dx-line)] px-3"/>
          </label>
          <p className="text-[var(--dx-muted)]">La llave no se guarda. Validarla no inicia la llamada.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={control} onClick={dismiss}>Cancelar</button>
            <button className={control + ' dx-submit'} disabled={waiting || disabled}>{waiting ? 'Validando…' : 'Validar llave'}</button>
          </div>
        </form> :
        <>
          <p role="status" className="font-medium text-[var(--dx-rust)]">
            {waiting ? 'Solicitando la llamada…' : 'Llave válida. Al confirmar se utilizará el único intento disponible.'}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={control} disabled={waiting} onClick={dismiss}>Cancelar</button>
            <button type="button" className={control + ' dx-submit'} disabled={waiting || disabled} onClick={() => void dial()}>
              Confirmar una llamada real
            </button>
          </div>
        </>}
    </div>
  </WorkspaceDialog>;
}
