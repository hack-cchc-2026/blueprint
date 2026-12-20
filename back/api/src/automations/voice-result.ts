import type { VoiceCallContext } from '../voice/voice.service';
import { normalized } from '../common/normalized';

type VoiceResult = { kind: 'wait' | 'unknown' | 'no-answer' | 'opt-out' }
  | { kind: 'reply'; text: string; at: Date };

const liveGraceMs = 20_000;
const reviewAfterMs = 15 * 60_000;

function requestsNoContact(text: string) {
  return /\bno (?:quiero que |deseo que )?(?:me |nos )?(?:vuelv\w* a )?(?:llam|contact|escrib|molest)\w*\b/.test(text)
    || /\bno (?:quiero|deseo|acepto) (?:recibir )?(?:mas )?(?:llamadas|mensajes|contacto)\b/.test(text)
    || /\b(?:borr|elimin|quit)\w* (?:mi|este) (?:numero|telefono|contacto)\b/.test(text)
    || /\b(?:dejen?|deja) de (?:llamar|contactar|escribir)\w*\b/.test(text);
}

// The caller scopes the database read to the attempt, actor, company and site.
// A Twilio completion can precede Live's last transcript fragments.
export function voiceResult(
  call: VoiceCallContext | undefined, target: string, started: Date, now: Date,
): VoiceResult {
  const pending: VoiceResult = { kind: now.getTime() - started.getTime() < reviewAfterMs ? 'wait' : 'unknown' };
  if (!call) return pending;
  if (call.direction !== 'outbound' || call.transportMode !== 'real' || !target || call.to !== target) {
    return { kind: 'unknown' };
  }
  const turns = call.transcript.filter(turn => turn.role === 'user' && turn.text.trim());
  if (call.status === 'busy' || call.status === 'no-answer') {
    return { kind: turns.length ? 'unknown' : 'no-answer' };
  }
  if (['canceled', 'failed', 'rejected'].includes(call.status)) return { kind: 'unknown' };
  if (call.status !== 'completed' || !call.endedAt) return pending;
  const closed = call.logs.some(entry => entry.source === 'openai' && entry.event === 'session.closed');
  const sinceEnd = now.getTime() - Date.parse(call.endedAt);
  if (!closed && (!Number.isFinite(sinceEnd) || sinceEnd < liveGraceMs)) return pending;
  if (!turns.length) return { kind: 'unknown' };

  const text = turns.map(turn => turn.text.trim()).join(' ');
  const words = normalized(text);
  if (requestsNoContact(words)) return { kind: 'opt-out' };
  if (/^(?:buzon|casilla) de voz[.!]?$/.test(words) || /\bdeje (?:su|un) mensaje (?:despues|luego) del tono\b/.test(words)) {
    return { kind: 'no-answer' };
  }
  // Use the date-bearing turn, even if the goodbye or a later scan crosses midnight.
  const reply = turns.find(turn => /\b(?:mañana|hoy)\b/i.test(turn.text)) ?? turns[0];
  const at = new Date(reply.timestamp);
  if (!Number.isFinite(at.getTime())) return { kind: 'unknown' };
  return { kind: 'reply', text, at };
}
