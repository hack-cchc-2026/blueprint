import type { api } from './api';

const supplyLabels: Record<string, string> = {
  PENDING: 'Faltante detectado', AUTHORIZED: 'Gestión autorizada', COMMITTED: 'Despacho comprometido',
  PARTIAL: 'Recepción parcial', RECEIVED: 'Material recibido', VERIFIED: 'Recepción verificada',
};
export const supplyLabel = (state?: string | null) => state ? supplyLabels[state] : undefined;

export function describeRecipients({ contacts, rules }: Awaited<ReturnType<typeof api.weeklyRecipients>>) {
  const people = contacts.map(c => [c.name, c.channel === 'CALL' ? 'llamada' : 'WhatsApp',
    c.mode === 'sim' ? 'simulación' : 'envío real'].join(' · '));
  return [...people, ...rules.map(r => 'Automatización «' + r + '» · puede contactar a terceros')].join(' / ')
    || 'Sin destinatarios ni automatizaciones habilitadas.';
}
