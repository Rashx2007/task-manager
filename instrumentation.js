// Runs pending database migrations once when the server starts (Node.js runtime only).
// The result is kept in memory and reported to the user as a persistent toast
// through /api/migrations/status. Manual execution in SSMS always remains possible.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { runPendingMigrations } = await import('./lib/migration-runner.js');
    await runPendingMigrations();
  } catch (err) {
    console.error('[migrations] startup migration runner failed:', err);
  }
}
