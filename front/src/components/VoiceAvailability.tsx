import type { api } from '../lib/api';
import { trialDurationSeconds } from '@shared/voice-trial';
export { trialObjective } from '@shared/voice-trial';

type VoiceStatus = Awaited<ReturnType<typeof api.voiceStatus>>;

export function VoiceAvailability({ status, onTrialKey }: {
  status: VoiceStatus | null;
  onTrialKey: (value: string) => void;
}) {
  if (!status) return <p className="text-xs">Estado de voz sin verificar</p>;
  const label = status.transportMode === 'sim' ? 'Simulación · Sin telefonía real'
    : status.canCall ? 'Voz real · Disponible' : 'Voz real · No disponible';
  return (
    <div className="space-y-1 text-xs break-words" role="status">
      <p className={status.canCall ? 'text-green-800 font-semibold' : 'text-red-800 font-semibold'}>{label}</p>
      {status.blockedReason && <p>{status.blockedReason}</p>}
      {!!status.missingFields?.length && <p className="break-all">Revisa {status.missingFields.join(', ')}</p>}
      {status.requiresTrialKey && (
        <form autoComplete="off" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          onTrialKey(String(new FormData(form).get('key') ?? '').trim());
          form.reset();
        }}>
          <p className="my-1">
            Conversa hasta {trialDurationSeconds / 60} minutos sobre una obra ficticia.
            Puedes hacer preguntas o despedirte en cualquier momento.
          </p>
          <label>Llave de ensayo de un uso
            <input name="key" type="password" autoComplete="off" required
              className="w-full h-9 my-1 border rounded bg-white px-2" />
          </label>
          <button type="submit" className="px-2 h-9 rounded text-white bg-[#132347]">Verificar llave</button>
        </form>
      )}
    </div>
  );
}

const labels: Record<string, string> = {
  completed: 'Completada', failed: 'Fallida', canceled: 'Cancelada', busy: 'Ocupado',
  'no-answer': 'Sin respuesta', rejected: 'Rechazada sin marcar', initiating: 'Iniciando',
  queued: 'En cola', ringing: 'Marcando', 'in-progress': 'En curso',
};

export function voiceCallLabel(status: string) {
  return labels[status] ?? status;
}
