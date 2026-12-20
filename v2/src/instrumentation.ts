export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { ensurePgSchema } = await import('./lib/db');
    const { startServerScheduler } = await import('./lib/scheduler');
    await ensurePgSchema();
    startServerScheduler(60);
  }
}
