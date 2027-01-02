const DAILY_MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Runs pending database migrations once on Node.js server boot and schedules daily cleanup + auto-recurring posting. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (!process.env.DATABASE_URL) return;

  const { runMigrations } = await import("./lib/server/db/migrate");
  await runMigrations();

  const { purgeStaleSessions } = await import("./lib/server/auth");
  const { processDueAutoRecurring } = await import("./lib/server/db/recurring");

  const runMaintenance = async () => {
    await purgeStaleSessions().catch((error) => {
      console.error("Stale session purge failed:", error);
    });
    const todayIso = new Date().toISOString().slice(0, 10);
    await processDueAutoRecurring(todayIso).catch((error) => {
      console.error("Auto-recurring processing failed:", error);
    });
  };

  await runMaintenance();
  setInterval(() => {
    void runMaintenance();
  }, DAILY_MAINTENANCE_INTERVAL_MS).unref();
}
