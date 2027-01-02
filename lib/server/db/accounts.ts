import { and, eq, sum } from "drizzle-orm";

import { getDb } from "./client";
import { accounts, transactions, type NewAccount } from "./schema";

/** Finds an owned account, including archived accounts unless explicitly excluded. */
export async function findOwnedAccount(accountId: string, userId: string, allowArchived = true) {
  const [account] = await getDb()
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.userId, userId),
        allowArchived ? undefined : eq(accounts.isArchived, false),
      ),
    )
    .limit(1);

  return account;
}

/** Lists the user's active accounts, or only the archived ones. */
export async function listAccounts(userId: string, isArchived: boolean) {
  return getDb()
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.isArchived, isArchived)));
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

/** Permanently deletes an owned account and cascades to its transactions. */
export async function deleteOwnedAccount(accountId: string, userId: string) {
  const [account] = await getDb()
    .delete(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
    .returning({ id: accounts.id });

  return account !== undefined;
}
