import "dotenv/config";

import { closePools } from "../lib/server/db/client";
import { runMigrations } from "../lib/server/db/migrate";

try {
  await runMigrations();
  console.log("Migrations applied");
} finally {
  await closePools();
}
