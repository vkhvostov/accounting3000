import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";

import * as schema from "./schema";

type Database = NodePgDatabase<typeof schema>;

type DbState = {
  pool: pg.Pool;
  statusPool: pg.Pool;
  db: Database;
};

const statusTimeoutMs = 3000;

const globalForDb = globalThis as typeof globalThis & { __accounting3000Db?: DbState };

/** Lazily initializes and caches PostgreSQL pools so `next build` can import server modules without DATABASE_URL. */
function getDbState(): DbState {
  if (globalForDb.__accounting3000Db) return globalForDb.__accounting3000Db;

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Put it in .env or configure it in docker-compose.yml.");
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", error);
  });

  const statusPool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: statusTimeoutMs,
    query_timeout: statusTimeoutMs,
  });
  statusPool.on("error", () => {
    console.error("Unexpected status database connection error");
  });

  const state: DbState = { pool, statusPool, db: drizzle(pool, { schema }) };
  globalForDb.__accounting3000Db = state;
  return state;
}

export function getPool(): pg.Pool {
  return getDbState().pool;
}

export function getStatusPool(): pg.Pool {
  return getDbState().statusPool;
}

export function getDb(): Database {
  return getDbState().db;
}

export async function closePools(): Promise<void> {
  const state = globalForDb.__accounting3000Db;
  if (!state) return;
  delete globalForDb.__accounting3000Db;
  await Promise.all([state.pool.end(), state.statusPool.end()]);
}
