import { z } from 'zod';
import type { AuthUser, ProjectItem, TenantUserItem } from '../lib/api';

export interface Context {
  user: AuthUser;
  projects: ProjectItem[];
  users: TenantUserItem[];
  project: (ref?: string) => ProjectItem;
  file?: File;
  message?: string;
  current?: ProjectItem;
  logout?: () => Promise<void>;
  signal: AbortSignal;
}

export interface Result {
  text: string;
  format?: 'markdown' | 'report';
  path?: string;
  animation?: string;
  links?: Array<{ label: string; path: string }>;
  navigate?: boolean;
  selectedProject?: string;
}

export interface Outcome extends Result {
  draft?: { tool: string; args: Args };
  execute?: (secret?: string) => Promise<Result>;
  passwordRequired?: boolean;
  secretLabel?: string;
}

export type Args = Record<string, unknown>;
export interface Tool {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  prepare: (ctx: Context, args: Args) => Promise<Outcome>;
  match?: (raw: string, normalized: string) => Args | undefined;
}

export function tool<S extends z.ZodTypeAny>(
  name: string,
  description: string,
  schema: S,
  prepare: (ctx: Context, args: z.output<S>) => Outcome | Promise<Outcome>,
  match?: Tool['match'],
): Tool {
  const validator = schema instanceof z.ZodObject ? schema.strict() : schema;
  return {
    name,
    description,
    schema: validator,
    match,
    async prepare(ctx, args) {
      const parsed = validator.safeParse(args);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((issue) => issue.path.join('.')).filter(Boolean);
        throw new Error(
          'Necesito que indiques o revises ' +
            (fields.length ? fields.join(', ') : 'los datos de la solicitud') +
            '.',
        );
      }
      ctx.signal.throwIfAborted();
      const outcome = await prepare(ctx, parsed.data);
      ctx.signal.throwIfAborted();
      return outcome;
    },
  };
}

export function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function requirePermission(allowed: boolean): asserts allowed {
  if (!allowed) throw new Error('No tienes permiso para realizar esta acción.');
}

// Resolve names only against records returned by the signed-in user's APIs.
export function findOne<T>(
  items: readonly T[],
  ref: string | undefined | null,
  labels: (item: T) => readonly (string | null | undefined)[],
  noun: string,
): T {
  const key = normalize(ref ?? '');
  const entries = items.map((item) => ({
    item,
    values: labels(item).filter((s): s is string => !!s?.trim()),
  }));
  const exact = entries.filter((e) => e.values.some((v) => normalize(v) === key));
  const matches = !key
    ? entries
    : exact.length || key.length < 3
      ? exact
      : entries.filter((e) =>
          e.values.some((v) =>
            normalize(v)
              .split(/[^a-z0-9]+/)
              .includes(key),
          ),
        );
  if (matches.length === 1) return matches[0].item;
  if (!matches.length) throw new Error('No encontré ' + noun + ' entre los registros a los que tienes acceso.');
  const options = matches
    .slice(0, 5)
    .map((e) => e.values[0])
    .join(', ');
  throw new Error('Indica ' + noun + ' con más detalle. Opciones disponibles · ' + options + '.');
}
