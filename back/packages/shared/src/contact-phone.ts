import { z } from 'zod';

/** Chilean mobiles can be entered locally. Other countries require a dialling prefix. */
export function normalizeContactPhone(value?: string | null): string | null {
  const compact = value?.trim().replace(/[ ()-]/g, '') || '';
  if (/^9\d{8}$/.test(compact)) return '+56' + compact;
  if (/^\+?56/.test(compact)) {
    return /^\+?56[2-9]\d{8}$/.test(compact) ? '+' + compact.replace(/^\+/, '') : null;
  }
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

type Channels = {
  phone?: string | null;
  email?: string | null;
  preferredChannel?: 'CALL' | 'WHATSAPP' | 'EMAIL';
};

export function contactChannels(input: Channels) {
  const phone = normalizeContactPhone(input.phone);
  const email = input.email?.trim() || null;
  const phoneError = input.phone?.trim() && !phone
    ? 'Ingresa un teléfono válido con código de país o un móvil chileno de 9 dígitos.'
    : !phone && !email ? 'Ingresa un teléfono o un correo electrónico.' : null;
  const emailError = email && !z.string().email().safeParse(email).success ? 'Ingresa un correo válido.' : null;
  const preferredChannel: NonNullable<Channels['preferredChannel']> = !phone && email ? 'EMAIL'
    : !email && input.preferredChannel === 'EMAIL' ? 'CALL' : input.preferredChannel || 'CALL';
  return { phone, email, preferredChannel, phoneError, emailError };
}
