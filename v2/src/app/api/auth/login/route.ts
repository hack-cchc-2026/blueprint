import { NextResponse } from 'next/server';
import { authenticateUser, SESSION_COOKIE, signSessionToken } from '@/lib/auth';
import { recordAudit } from '@/lib/db';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };

  const email = String(body.email || '').trim();
  const password = String(body.password || '');
  if (!email || !password) {
    return NextResponse.json({ error: 'Ingresa correo y contraseña.' }, { status: 400 });
  }

  const user = await authenticateUser(email, password);
  if (!user) {
    return NextResponse.json({ error: 'Credenciales inválidas.' }, { status: 401 });
  }

  const token = signSessionToken(user);
  await recordAudit(user.email, 'auth.login', `Inicio de sesión (${user.role})`);

  const res = NextResponse.json({ ok: true, user });
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
