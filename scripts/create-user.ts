import "dotenv/config";

import bcrypt from "bcryptjs";

import { closePools } from "../lib/server/db/client";
import { runMigrations } from "../lib/server/db/migrate";
import { createUser, findUserByEmail } from "../lib/server/db/users";
import { isEmail, isValidPassword, parseRequiredText, TEXT_LIMITS } from "../lib/server/validation";

const BCRYPT_COST_FACTOR = 12;

const [rawEmail, rawDisplayName, rawPassword] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const displayName = parseRequiredText(rawDisplayName, TEXT_LIMITS.displayName);

if (!isEmail(email) || !displayName || !isValidPassword(rawPassword)) {
  console.error("Usage: npm run user:create -- <email> <displayName> <password (12-72 bytes)>");
  process.exit(1);
}

try {
  await runMigrations();
  const existing = await findUserByEmail(email);
  if (existing) {
    console.error(`User already exists: ${email}`);
    process.exit(1);
  }
  const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_COST_FACTOR);
  const user = await createUser(email, passwordHash, displayName);
  console.log(`Created user: ${user?.displayName} <${user?.email}>`);
} finally {
  await closePools();
}
