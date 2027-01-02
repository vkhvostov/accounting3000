import { and, asc, eq, getTableColumns, or, sum } from "drizzle-orm";

import { getDb } from "./client";
import { accounts, appUsers, transactions, type AccountRow, type NewAccount } from "./schema";

export type AccountWithOwnerRow = AccountRow & { ownerName: string };

/** Accounts visible to a household member: their own accounts plus any shared family accounts. */
export function accessibleAccountCondition(userId: string) {
  return or(eq(accounts.userId, userId), eq(accounts.isShared, true));
}

/** Finds an accessible account (owned or shared), including archived accounts unless excluded. */
export async function findAccessibleAccount(
  accountId: string,
  userId: string,
  allowArchived = true,
): Promise<AccountWithOwnerRow | undefined> {
  const [account] = await getDb()
    .select({
      ...getTableColumns(accounts),
      ownerName: appUsers.displayName,
    })
    .from(accounts)
    .innerJoin(appUsers, eq(accounts.userId, appUsers.id))
    .where(
      and(
        eq(accounts.id, accountId),
        accessibleAccountCondition(userId),
        allowArchived ? undefined : eq(accounts.isArchived, false),
      ),
    )
    .limit(1);

  return account;
}

/** Lists all active or archived accounts visible to the user (owned + shared). */
export async function listAccounts(userId: string, isArchived: boolean): Promise<AccountWithOwnerRow[]> {
  return getDb()
    .select({
      ...getTableColumns(accounts),
      ownerName: appUsers.displayName,
    })
    .from(accounts)
    .innerJoin(appUsers, eq(accounts.userId, appUsers.id))
    .where(and(accessibleAccountCondition(userId), eq(accounts.isArchived, isArchived)))
    .orderBy(asc(accounts.createdAt), asc(accounts.name));
}

export async function insertAccount(values: NewAccount) {
  const [account] = await getDb().insert(accounts).values(values).returning();
  return account;
}

/** Sums all transaction amounts for an account as a BigInt. */
export async function sumTransactions(accountId: string) {
  const [result] = await getDb()
    .select({ total: sum(transactions.amountMinor) })
    .from(transactions)
    .where(eq(transactions.accountId, accountId));

  return BigInt(result?.total ?? 0);
}

export async function updateAccount(
  accountId: string,
  updates: Partial<Omit<NewAccount, "id" | "userId" | "createdAt">>,
) {
  const [account] = await getDb()
    .update(accounts)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(accounts.id, accountId))
    .returning();

  return account;
}

/** Permanently deletes an owned account and cascades to its transactions. Only the owner may delete. */
export async function deleteOwnedAccount(accountId: string, userId: string) {
  const [account] = await getDb()
    .delete(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .returning({ id: accounts.id });

  return account !== undefined;
}
