import { z } from 'zod';
import { type ExternalContactItem, type AuthUser } from '../lib/api';
import { requirePermission, type Context } from './tools';

export const ref = z.string().trim().min(1).max(200);
export const project = ref.optional().describe('Nombre o código de la obra');
export const recordProject = ref.nullable().optional().describe('Obra de origen. null solo para registros globales');
export const destination = ref.nullable().optional().describe('Obra de destino. null solo si se indica toda la constructora');
export const labels = (item: ExternalContactItem) => [item.name, item.company, item.phone, item.email, item.id];

export function scope(ctx: Context, name?: string | null) {
  if (name === null) return undefined;
  return name ? ctx.project(name).id : ctx.current?.id;
}

// The API includes company records in project lists. For mutations, select
// only the requested owner before matching a name, even when names coincide.
export function ownedBy<T extends { projectId?: string | null }>(items: T[], owner?: string | null) {
  return owner === undefined ? items : items.filter(item => item.projectId === owner);
}

export function canWrite(user: AuthUser, projectId?: string | null) {
  requirePermission(user.tenantRole === 'TENANT_ADMIN' || user.tenantRole === 'OPERATIONS_MANAGER' ||
    user.projectRoles.some(r => r.projectId === projectId && r.role !== 'AUDITOR_ITO'));
}

export function lines(...items: (string | undefined | null | false)[]) {
  return items.filter(Boolean).join('\n');
}

export function list(items: string[], empty: string) {
  if (!items.length) return empty;
  return lines(...items.slice(0, 15), items.length > 15 && `Mostré 15 de ${items.length}. Puedes acotar la búsqueda.`);
}

// Restrict offline parsing to unambiguous commands. Preserve accents and literal message text.
export function splitScope(input: string) {
  const m = input.trim().match(/^(.+?)\s+(?:en|de|para) (?:la )?(?:obra|proyecto) (.+)$/iu);
  return { value: m?.[1] ?? input.trim(), project: m?.[2] };
}
