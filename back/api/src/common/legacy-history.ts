import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export function legacyVoicePath() {
  return process.env.VOICE_LOG_PATH || join(process.cwd(), 'data', 'voice-calls-log.json');
}

// Only the importer reads these files. Leave the original untouched for recovery.
export async function readLegacyHistory(file: string): Promise<unknown[]> {
  try {
    const rows: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(rows)) return rows;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    if (!(error instanceof SyntaxError)) throw error;
  }
  console.warn('Historial JSON inválido, se conserva sin importar: ' + file);
  return [];
}
