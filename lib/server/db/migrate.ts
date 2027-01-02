import path from "node:path";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { getDb } from "./client";

/** Applies committed Drizzle migrations from `./drizzle`. */
export async function runMigrations(): Promise<void> {
  const migrationsFolder = path.resolve(process.cwd(), "drizzle");
  await migrate(getDb(), { migrationsFolder });
}
