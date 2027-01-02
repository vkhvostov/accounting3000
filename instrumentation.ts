const SESSION_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Runs pending database migrations once on Node.js server boot and schedules stale session cleanup. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (!process.env.DATABASE_URL) return;

  const { runMigrations } = await import("./lib/server/db/migrate");
  await runMigrations();

  const { purgeStaleSessions } = await import("./lib/server/auth");
  await purgeStaleSessions().catch((error) => {
    console.error("Initial stale session purge failed:", error);
  });

  setInterval(() => {
    void purgeStaleSessions().catch((error) => {
      console.error("Scheduled stale session purge failed:", error);
    });
  }, SESSION_PURGE_INTERVAL_MS).unref();
}
