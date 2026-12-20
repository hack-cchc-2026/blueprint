import { NextResponse } from 'next/server';
import { ensureRestrictionCatalog } from '@/lib/catalog';
import { recordAudit } from '@/lib/db';
import { readState, writeState } from '@/lib/store';
import type {
  AutomationChannel,
  ChecklistCategory,
  ContactRoleCategory,
  RestrictionCatalogItem,
} from '@/lib/types';

export async function GET() {
  const state = readState();
  const catalog = ensureRestrictionCatalog(state);
  return NextResponse.json({ catalog });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    label?: string;
    category?: ChecklistCategory;
    scope?: 'universal' | 'specialty';
    taskKeywords?: string[] | string;
    checkType?: 'erp' | 'automation';
    channel?: AutomationChannel;
    targetCategory?: ContactRoleCategory;
    targetTeam?: string;
    messageTemplate?: string;
    waitHours?: number;
  };

  const label = String(body.label || '').trim();
  if (!label) {
    return NextResponse.json({ error: 'El nombre de la restricción es obligatorio.' }, { status: 400 });
  }

  const state = readState();
  const catalog = ensureRestrictionCatalog(state);

  const keywords = Array.isArray(body.taskKeywords)
    ? body.taskKeywords.map((k) => k.trim()).filter(Boolean)
    : typeof body.taskKeywords === 'string'
      ? body.taskKeywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean)
      : [];

  const item: RestrictionCatalogItem = {
    id: `cat-user-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    label,
    category: body.category || 'condicion',
    scope: body.scope === 'specialty' ? 'specialty' : 'universal',
    taskKeywords: body.scope === 'specialty' ? keywords : undefined,
    checkType: body.checkType === 'erp' ? 'erp' : 'automation',
    automation: {
      channel: body.channel || 'WHATSAPP',
      targetCategory: body.targetCategory || 'bodeguero',
      targetTeam: body.targetTeam?.trim() || undefined,
      messageTemplate:
        String(body.messageTemplate || '').trim() ||
        'Hola {{contacto}}, para "{{tarea}}" ({{zona}}, {{fecha}}), ¿confirmas que está listo: {{item}}?',
      waitHours: Number(body.waitHours) || 2,
    },
    source: 'user',
    active: true,
  };

  catalog.push(item);
  writeState(state);
  await recordAudit('user', 'catalog.create', `${item.label} (${item.automation.channel})`);
  return NextResponse.json({ ok: true, item, state });
}

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    label?: string;
    category?: ChecklistCategory;
    scope?: 'universal' | 'specialty';
    taskKeywords?: string[] | string;
    checkType?: 'erp' | 'automation';
    active?: boolean;
    channel?: AutomationChannel;
    targetCategory?: ContactRoleCategory;
    targetTeam?: string;
    messageTemplate?: string;
    waitHours?: number;
  };

  if (!body.id) {
    return NextResponse.json({ error: 'Falta id del ítem de catálogo.' }, { status: 400 });
  }

  const state = readState();
  const catalog = ensureRestrictionCatalog(state);
  const item = catalog.find((c) => c.id === body.id);
  if (!item) {
    return NextResponse.json({ error: 'Ítem no encontrado.' }, { status: 404 });
  }

  if (body.label !== undefined && body.label.trim()) item.label = body.label.trim();
  if (body.category) item.category = body.category;
  if (body.scope) item.scope = body.scope;
  if (body.taskKeywords !== undefined) {
    item.taskKeywords = Array.isArray(body.taskKeywords)
      ? body.taskKeywords.map((k) => k.trim()).filter(Boolean)
      : body.taskKeywords
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean);
  }
  if (body.checkType) item.checkType = body.checkType;
  if (typeof body.active === 'boolean') item.active = body.active;
  if (body.channel) item.automation.channel = body.channel;
  if (body.targetCategory) item.automation.targetCategory = body.targetCategory;
  if (body.targetTeam !== undefined) item.automation.targetTeam = body.targetTeam.trim() || undefined;
  if (body.messageTemplate !== undefined && body.messageTemplate.trim()) {
    item.automation.messageTemplate = body.messageTemplate.trim();
  }
  if (body.waitHours !== undefined) item.automation.waitHours = Number(body.waitHours) || 2;

  writeState(state);
  await recordAudit('user', 'catalog.update', item.label);
  return NextResponse.json({ ok: true, item, state });
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'Falta id del ítem.' }, { status: 400 });
  }

  const state = readState();
  const catalog = ensureRestrictionCatalog(state);
  state.restrictionCatalog = catalog.filter((c) => c.id !== id);
  writeState(state);
  await recordAudit('user', 'catalog.delete', id);
  return NextResponse.json({ ok: true, state });
}
