import { readFile } from "node:fs/promises";
import path from "node:path";

import { getStatusPool } from "./db/client";

const BACKUP_MAX_AGE_MS = 36 * 60 * 60 * 1000;

let cachedVersion: string | undefined;

async function readAppVersion(): Promise<string> {
  if (cachedVersion) return cachedVersion;
  try {
    const raw = await readFile(path.resolve(process.cwd(), "package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    cachedVersion = typeof parsed.version === "string" ? parsed.version : "0.0.0";
  } catch {
    cachedVersion = "0.0.0";
  }
  return cachedVersion;
}

export type SystemStatusReport = {
  status: "ok" | "degraded" | "down";
  database: {
    status: "ok" | "down";
    latencyMs: number;
  };
  uptimeSeconds: number;
  version: string;
  lastBackupAt: string | null;
};

/** Reports database and backup health without exposing paths, credentials, or internal errors. */
export async function getSystemStatus(): Promise<SystemStatusReport> {
  const startedAtMs = performance.now();
  const [database, backup, version] = await Promise.all([
    getStatusPool()
      .query("SELECT 1")
      .then(
        () => ({ ok: true as const, latencyMs: Math.round(performance.now() - startedAtMs) }),
        () => ({ ok: false as const, latencyMs: Math.round(performance.now() - startedAtMs) }),
      ),
    readFile(/*turbopackIgnore: true*/ process.env.BACKUP_MARKER_PATH ?? "/backups/latest.ok", "utf8").then(
      (content) => content.trim(),
      () => null,
    ),
    readAppVersion(),
  ]);

  const backupAtMs = backup ? Date.parse(backup) : NaN;
  const lastBackupAt =
    Number.isFinite(backupAtMs) && backupAtMs <= Date.now() ? new Date(backupAtMs).toISOString() : null;

  const status = !database.ok
    ? "down"
    : lastBackupAt !== null && Date.now() - backupAtMs > BACKUP_MAX_AGE_MS
      ? "degraded"
      : "ok";

  return {
    status,
    database: {
      status: database.ok ? "ok" : "down",
      latencyMs: database.latencyMs,
    },
    uptimeSeconds: Math.floor(process.uptime()),
    version,
    lastBackupAt,
  };
}
