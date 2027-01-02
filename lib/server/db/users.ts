import { and, count, eq, isNull } from "drizzle-orm";

import { getDb } from "./client";
import { appUsers, sessions } from "./schema";

export async function countUsers(): Promise<number> {
  const [row] = await getDb().select({ total: count() }).from(appUsers);
  return row?.total ?? 0;
}

export async function findUserByEmail(email: string) {
  const [user] = await getDb().select().from(appUsers).where(eq(appUsers.email, email)).limit(1);
  return user;
}

export async function findUserById(id: string) {
  const [user] = await getDb()
    .select({
      id: appUsers.id,
      email: appUsers.email,
      displayName: appUsers.displayName,
    })
    .from(appUsers)
    .where(eq(appUsers.id, id))
    .limit(1);
  return user;
}

export async function createUser(email: string, passwordHash: string, displayName: string) {
  const [user] = await getDb()
    .insert(appUsers)
    .values({ email, passwordHash, displayName })
    .returning({ id: appUsers.id, email: appUsers.email, displayName: appUsers.displayName });
  return user;
}

/** Permanently deletes a profile and its related data atomically through foreign-key cascades. */
export async function deleteUser(id: string) {
  await getDb().delete(appUsers).where(eq(appUsers.id, id));
}

/** Reads the authenticated user's password hash without exposing it in public responses. */
export async function findUserPasswordHash(id: string) {
  const [user] = await getDb()
    .select({ passwordHash: appUsers.passwordHash })
    .from(appUsers)
    .where(eq(appUsers.id, id))
    .limit(1);
  return user?.passwordHash;
}

/** Updates mutable profile fields and sets updatedAt. */
export async function updateUserProfile(id: string, fields: { displayName: string }) {
  const [user] = await getDb()
    .update(appUsers)
    .set({ ...fields, updatedAt: new Date() })
    .where(eq(appUsers.id, id))
    .returning({
      id: appUsers.id,
      email: appUsers.email,
      displayName: appUsers.displayName,
    });
  return user;
}

/** Atomically replaces the verified password and revokes all of the user's sessions. */
export async function updateUserPassword(id: string, previousHash: string, passwordHash: string) {
  return getDb().transaction(async (tx) => {
    const now = new Date();
    const [user] = await tx
      .update(appUsers)
      .set({ passwordHash, passwordChangedAt: now, updatedAt: now })
      .where(and(eq(appUsers.id, id), eq(appUsers.passwordHash, previousHash)))
      .returning({ id: appUsers.id });
    if (!user) return false;
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, id), isNull(sessions.revokedAt)));
    return true;
  });
}
