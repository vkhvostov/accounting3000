import "server-only";

import { createHash, randomBytes } from "node:crypto";

import bcrypt from "bcryptjs";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { cookies, headers } from "next/headers";

import type { User } from "@/lib/types";
import { getDb } from "./db/client";
import { appUsers, sessions } from "./db/schema";
import { countUsers } from "./db/users";

export const SESSION_COOKIE = "session";
const SESSION_LIFETIME_MS = 1000 * 60 * 60 * 24 * 30;
const STALE_SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const BCRYPT_COST_FACTOR = 12;

/**
 * Cookies default to `Secure` in production (e.g. Tailscale HTTPS via `tailscale serve`).
 * Set `COOKIE_SECURE=false` explicitly only when testing plain HTTP on a private LAN/Tailscale IP.
 */
function shouldUseSecureCookies(): boolean {
  if (process.env.COOKIE_SECURE === "false") return false;
  if (process.env.COOKIE_SECURE === "true") return true;
  return process.env.NODE_ENV === "production";
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Registration is open when `ALLOW_REGISTRATION=true`, closed when `ALLOW_REGISTRATION=false`,
 * and otherwise open only until the first account is created (initial setup).
 */
export async function isRegistrationAllowed(): Promise<boolean> {
  if (process.env.ALLOW_REGISTRATION === "true") return true;
  if (process.env.ALLOW_REGISTRATION === "false") return false;
  return (await countUsers()) === 0;
}

/** Creates a bcrypt password hash suitable for persistent storage. */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST_FACTOR);
}

/** Compares a supplied password with its stored bcrypt hash. */
export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

/** Creates a persisted session for a user and sets its raw token in an HTTP-only cookie. */
export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
  const requestHeaders = await headers();

  await getDb().insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    userAgent: requestHeaders.get("user-agent"),
    ipAddress: requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    expiresAt,
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    expires: expiresAt,
    path: "/",
  });
}

/** Revokes the current session in PostgreSQL (best-effort) and deletes the browser cookie. */
export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      await getDb()
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt)));
    } catch (error) {
      console.error("Failed to revoke session:", error);
    }
  }
  cookieStore.delete(SESSION_COOKIE);
}

/** Clears the session cookie without touching PostgreSQL (e.g. after password change or deletion). */
export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

/** Reads the raw session token from the incoming HTTP-only cookie, when present. */
export async function readSessionToken(): Promise<string | undefined> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE)?.value;
}

/** Validates the request's session cookie and returns the active user, or null when logged out. */
export async function getSessionUser(rawToken?: string): Promise<User | null> {
  const token = rawToken ?? (await readSessionToken());
  if (!token) return null;

  const [row] = await getDb()
    .select({
      id: appUsers.id,
      email: appUsers.email,
      displayName: appUsers.displayName,
    })
    .from(sessions)
    .innerJoin(appUsers, eq(sessions.userId, appUsers.id))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), isNull(sessions.revokedAt)))
    .limit(1);

  return row ?? null;
}

/** Deletes sessions expired or revoked more than seven days ago. */
export async function purgeStaleSessions(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_SESSION_RETENTION_MS);
  const result = await getDb()
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, cutoff), lt(sessions.revokedAt, cutoff)));
  return result.rowCount ?? 0;
}
