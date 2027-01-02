import { createHash, randomBytes } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { getDb } from "./client";
import { apiTokens, appUsers, type ApiTokenRow } from "./schema";

const API_TOKEN_PREFIX = "a3k_";
const API_TOKEN_RANDOM_BYTES = 24;

export function hashApiToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export async function listUserApiTokens(userId: string): Promise<ApiTokenRow[]> {
  return getDb()
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt));
}

/** Generates a new bearer token, stores only its SHA-256 hash, and returns the raw secret once. */
export async function createUserApiToken(
  userId: string,
  name: string,
  defaultAccountId: string | null,
): Promise<{ row: ApiTokenRow; rawToken: string }> {
  const rawToken = `${API_TOKEN_PREFIX}${randomBytes(API_TOKEN_RANDOM_BYTES).toString("base64url")}`;
  const tokenHash = hashApiToken(rawToken);
  const [row] = await getDb()
    .insert(apiTokens)
    .values({
      userId,
      name,
      tokenHash,
      defaultAccountId,
    })
    .returning();
  return { row: row!, rawToken };
}

export async function deleteUserApiToken(tokenId: string, userId: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id });
  return deleted.length > 0;
}

/** Authenticates a raw Bearer token and updates `lastUsedAt` asynchronously. */
export async function authenticateApiToken(rawToken: string) {
  const trimmed = rawToken.trim();
  if (!trimmed.startsWith(API_TOKEN_PREFIX)) return null;
  const tokenHash = hashApiToken(trimmed);
  const [record] = await getDb()
    .select({
      token: apiTokens,
      user: {
        id: appUsers.id,
        email: appUsers.email,
        displayName: appUsers.displayName,
      },
    })
    .from(apiTokens)
    .innerJoin(appUsers, eq(apiTokens.userId, appUsers.id))
    .where(eq(apiTokens.tokenHash, tokenHash))
    .limit(1);

  if (!record) return null;

  void getDb()
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiTokens.id, record.token.id))
    .catch(() => {});

  return record;
}
