import { NextResponse } from 'next/server';
import { recordAudit } from '@/lib/db';
import { readState, writeState } from '@/lib/store';
import type { Contact, ContactRoleCategory } from '@/lib/types';

export async function GET() {
  const state = readState();
  return NextResponse.json({ contacts: state.contacts });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    role?: string;
    phone?: string;
    category?: ContactRoleCategory;
    team?: string;
    company?: string;
    email?: string;
    notes?: string;
  };

  const name = String(body.name || '').trim();
  const role = String(body.role || '').trim() || 'Responsable';
  const phone = String(body.phone || '').trim();
  const category: ContactRoleCategory =
    body.category === 'jefe_proyecto' ||
    body.category === 'proveedor' ||
    body.category === 'bodeguero' ||
    body.category === 'obrero'
      ? body.category
      : 'obrero';

  if (!name || !phone) {
    return NextResponse.json(
      { error: 'Nombre y teléfono son obligatorios.' },
      { status: 400 },
    );
  }

  const defaultTeam: Record<ContactRoleCategory, string> = {
    jefe_proyecto: 'Jefatura',
    proveedor: 'Proveedores',
    bodeguero: 'Bodega',
    obrero: 'Cuadrilla Terreno',
  };

  const state = readState();
  const contact: Contact = {
    id: `contact-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    name,
    role,
    phone,
    category,
    team: body.team?.trim() || defaultTeam[category],
    company: body.company?.trim() || undefined,
    email: body.email?.trim() || undefined,
    notes: body.notes?.trim() || undefined,
  };
  state.contacts.push(contact);

  writeState(state);
  await recordAudit('user', 'contacts.create', `${contact.name} (${contact.role}) ${contact.phone}`);
  return NextResponse.json({ ok: true, contact, state });
}

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    role?: string;
    phone?: string;
    category?: ContactRoleCategory;
    team?: string;
    company?: string;
    email?: string;
    notes?: string;
  };

  if (!body.id) {
    return NextResponse.json({ error: 'Falta id de contacto.' }, { status: 400 });
  }

  const state = readState();
  const contact = state.contacts.find((c) => c.id === body.id);
  if (!contact) {
    return NextResponse.json({ error: 'Contacto no encontrado.' }, { status: 404 });
  }

  if (body.name !== undefined && body.name.trim()) contact.name = body.name.trim();
  if (body.role !== undefined && body.role.trim()) contact.role = body.role.trim();
  if (body.phone !== undefined && body.phone.trim()) contact.phone = body.phone.trim();
  if (body.category) contact.category = body.category;
  if (body.team !== undefined) contact.team = body.team.trim() || undefined;
  if (body.company !== undefined) contact.company = body.company.trim() || undefined;
  if (body.email !== undefined) contact.email = body.email.trim() || undefined;
  if (body.notes !== undefined) contact.notes = body.notes.trim() || undefined;

  writeState(state);
  await recordAudit('user', 'contacts.update', `${contact.name} (${contact.phone})`);
  return NextResponse.json({ ok: true, contact, state });
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Falta id de contacto.' }, { status: 400 });
  }

  const state = readState();
  if (state.contacts.length <= 1) {
    return NextResponse.json(
      { error: 'Debe existir al menos un contacto en la obra.' },
      { status: 400 },
    );
  }

  state.contacts = state.contacts.filter((c) => c.id !== id);
  writeState(state);
  await recordAudit('user', 'contacts.delete', id);
  return NextResponse.json({ ok: true, state });
}
