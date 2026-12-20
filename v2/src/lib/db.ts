import bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { logger } from './logger';
import type { ProjectState } from './types';

export type UserRole = 'ADMIN' | 'JEFE_TERRENO' | 'VIEWER';

export interface DbUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string;
}

export interface AuditEntry {
  id: number;
  actor: string;
  action: string;
  detail: string;
  created_at: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __dextrabaPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __dextrabaPgReady: boolean | undefined;
}

function resolveDatabaseUrl(): string | null {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw) return null;
  // When running outside Docker locally, map docker host "postgres" -> "127.0.0.1"
  if (!process.env.IN_DOCKER && raw.includes('@postgres:')) {
    return raw.replace('@postgres:', '@127.0.0.1:');
  }
  return raw;
}

export function getPgPool(): Pool | null {
  const url = resolveDatabaseUrl();
  if (!url) return null;
  if (!globalThis.__dextrabaPgPool) {
    globalThis.__dextrabaPgPool = new Pool({
      connectionString: url,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 4000,
    });
  }
  return globalThis.__dextrabaPgPool;
}

export async function ensurePgSchema(): Promise<boolean> {
  if (globalThis.__dextrabaPgReady) return true;
  const pool = getPgPool();
  if (!pool) return false;

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS dextraba_v2_users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'JEFE_TERRENO',
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS dextraba_v2_projects (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'andes',
        name TEXT NOT NULL,
        state JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS dextraba_v2_audit_logs (
        id BIGSERIAL PRIMARY KEY,
        project_id TEXT NOT NULL DEFAULT 'cord-01',
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // Seed default production users if table is empty
    const { rows } = await pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM dextraba_v2_users',
    );
    if (Number(rows[0]?.count || 0) === 0) {
      const adminHash = await bcrypt.hash('dextraba2026', 10);
      const fieldHash = await bcrypt.hash('dextraba2026', 10);
      await pool.query(
        `INSERT INTO dextraba_v2_users (id, email, name, role, password_hash)
         VALUES
           ('usr-claudio', 'claudio@dextraba.cl', 'Claudio (Jefe de Proyecto)', 'ADMIN', $1),
           ('usr-pancho', 'pancho@dextraba.cl', 'Pancho (Bodeguero / Terreno)', 'JEFE_TERRENO', $2)
         ON CONFLICT (email) DO NOTHING`,
        [adminHash, fieldHash],
      );
    }

    globalThis.__dextrabaPgReady = true;
    logger.info('pg.schema.ready');
    return true;
  } catch (err) {
    logger.warn('pg.schema.unavailable', {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export async function dbHealthCheck(): Promise<{
  connected: boolean;
  engine: 'postgresql' | 'json_fallback';
  error?: string;
}> {
  const pool = getPgPool();
  if (!pool) return { connected: false, engine: 'json_fallback', error: 'DATABASE_URL no configurado' };
  try {
    await ensurePgSchema();
    await pool.query('SELECT 1');
    return { connected: true, engine: 'postgresql' };
  } catch (err) {
    return {
      connected: false,
      engine: 'json_fallback',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function saveProjectStateToPg(
  state: ProjectState,
  projectId = 'cord-01',
): Promise<void> {
  const ready = await ensurePgSchema();
  if (!ready) return;
  const pool = getPgPool();
  if (!pool) return;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO dextraba_v2_projects (id, name, state, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, state = EXCLUDED.state, updated_at = NOW()`,
      [projectId, state.project.name, JSON.stringify(state)],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    logger.error('pg.save_state.failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    client.release();
  }
}

export async function loadProjectStateFromPg(
  projectId = 'cord-01',
): Promise<ProjectState | null> {
  const ready = await ensurePgSchema();
  if (!ready) return null;
  const pool = getPgPool();
  if (!pool) return null;
  try {
    const { rows } = await pool.query<{ state: ProjectState }>(
      'SELECT state FROM dextraba_v2_projects WHERE id = $1',
      [projectId],
    );
    return rows[0]?.state || null;
  } catch {
    return null;
  }
}

export async function recordAudit(
  actor: string,
  action: string,
  detail: string,
  projectId = 'cord-01',
): Promise<void> {
  logger.info('audit', { actor, action, detail, projectId });
  const ready = await ensurePgSchema();
  if (!ready) return;
  const pool = getPgPool();
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO dextraba_v2_audit_logs (project_id, actor, action, detail)
       VALUES ($1, $2, $3, $4)`,
      [projectId, actor, action, detail],
    );
  } catch {
    // non-fatal
  }
}

export async function listRecentAudits(limit = 30): Promise<AuditEntry[]> {
  const ready = await ensurePgSchema();
  if (!ready) return [];
  const pool = getPgPool();
  if (!pool) return [];
  try {
    const { rows } = await pool.query<AuditEntry>(
      `SELECT id, actor, action, detail, created_at
       FROM dextraba_v2_audit_logs
       ORDER BY id DESC
       LIMIT $1`,
      [limit],
    );
    return rows;
  } catch {
    return [];
  }
}

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  const ready = await ensurePgSchema();
  if (!ready) return null;
  const pool = getPgPool();
  if (!pool) return null;
  const { rows } = await pool.query<DbUser>(
    'SELECT id, email, name, role, password_hash FROM dextraba_v2_users WHERE LOWER(email) = LOWER($1)',
    [email.trim()],
  );
  return rows[0] || null;
}
