import { createHash, randomUUID } from "node:crypto";

import { and, asc, eq, lte } from "drizzle-orm";

import { advanceRecurringDate, type RecurringCadence } from "../../planning";
import { accessibleAccountCondition } from "./accounts";
import { getDb } from "./client";
import {
  accounts,
  recurringTransactions,
  transactions,
  type NewRecurringTransaction,
  type RecurringTransactionRow,
} from "./schema";

function recurringImportHash(recurringId: string, runDate: string, leg: "single" | "out" | "in"): string {
  return createHash("sha256").update(`recurring:${recurringId}:${runDate}:${leg}`).digest("hex");
}

/** Lists recurring/planned transactions on accounts accessible to the user, ordered by active status and next due date. */
export async function listAccessibleRecurring(userId: string): Promise<RecurringTransactionRow[]> {
  return getDb()
    .select({ recurring: recurringTransactions })
    .from(recurringTransactions)
    .innerJoin(accounts, eq(recurringTransactions.accountId, accounts.id))
    .where(accessibleAccountCondition(userId))
    .orderBy(asc(recurringTransactions.nextRunOn), asc(recurringTransactions.description))
    .then((rows) => rows.map((row) => row.recurring));
}

export async function findAccessibleRecurring(
  recurringId: string,
  userId: string,
): Promise<RecurringTransactionRow | null> {
  const [row] = await getDb()
    .select({ recurring: recurringTransactions })
    .from(recurringTransactions)
    .innerJoin(accounts, eq(recurringTransactions.accountId, accounts.id))
    .where(and(eq(recurringTransactions.id, recurringId), accessibleAccountCondition(userId)))
    .limit(1);
  return row?.recurring ?? null;
}

export async function insertRecurringTransaction(
  values: NewRecurringTransaction,
): Promise<RecurringTransactionRow> {
  const [row] = await getDb().insert(recurringTransactions).values(values).returning();
  return row!;
}

export async function updateRecurringActive(
  recurringId: string,
  isActive: boolean,
): Promise<RecurringTransactionRow | null> {
  const [row] = await getDb()
    .update(recurringTransactions)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(recurringTransactions.id, recurringId))
    .returning();
  return row ?? null;
}

export async function deleteRecurringById(recurringId: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(recurringTransactions)
    .where(eq(recurringTransactions.id, recurringId))
    .returning({ id: recurringTransactions.id });
  return deleted.length > 0;
}

/**
 * Executes one occurrence of a recurring schedule (`post` inserts the transaction(s) and advances `nextRunOn`;
 * `skip` only advances `nextRunOn`). Uses deterministic `importHash` so concurrent/retried runs never double-post.
 */
export async function runRecurringOccurrence(
  recurringId: string,
  actorUserId: string,
  mode: "post" | "skip",
  options?: { overrideRunDate?: string },
): Promise<{ nextRunOn: string; posted: boolean } | { status: number; error: string }> {
  return getDb().transaction(async (tx) => {
    const [schedule] = await tx
      .select()
      .from(recurringTransactions)
      .where(eq(recurringTransactions.id, recurringId))
      .limit(1)
      .for("update");
    if (!schedule) return { status: 404, error: "Scheduled transaction not found" };

    const [sourceAccount] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, schedule.accountId), accessibleAccountCondition(actorUserId)))
      .limit(1);
    if (!sourceAccount) return { status: 404, error: "Account not found" };

    const runDate = options?.overrideRunDate ?? schedule.nextRunOn;
    const nextRunOn = advanceRecurringDate(schedule.nextRunOn, schedule.cadence as RecurringCadence);
    const now = new Date();
    let posted = false;

    if (mode === "post") {
      if (sourceAccount.isArchived) {
        return { status: 409, error: "Account is archived. Restore it before posting." };
      }

      if (schedule.type === "transfer") {
        if (!schedule.toAccountId) {
          return { status: 400, error: "Destination account is missing" };
        }
        const [destAccount] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, schedule.toAccountId), accessibleAccountCondition(actorUserId)))
          .limit(1);
        if (!destAccount || destAccount.isArchived) {
          return { status: 409, error: "Destination account is unavailable or archived" };
        }
        if (sourceAccount.currencyCode !== destAccount.currencyCode) {
          return { status: 400, error: "Recurring transfers require accounts in the same currency" };
        }
        const outHash = recurringImportHash(schedule.id, runDate, "out");
        const inHash = recurringImportHash(schedule.id, runDate, "in");
        const existingOut = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(and(eq(transactions.accountId, sourceAccount.id), eq(transactions.importHash, outHash)))
          .limit(1);
        if (existingOut.length === 0) {
          const transferGroupId = randomUUID();
          await tx.insert(transactions).values([
            {
              accountId: sourceAccount.id,
              createdById: actorUserId,
              type: "transfer",
              transferGroupId,
              amountMinor: -schedule.amountMinor,
              description: schedule.description,
              merchant: schedule.merchant,
              notes: schedule.notes,
              tags: schedule.tags,
              bookedOn: runDate,
              importHash: outHash,
            },
            {
              accountId: destAccount.id,
              createdById: actorUserId,
              type: "transfer",
              transferGroupId,
              amountMinor: schedule.amountMinor,
              description: schedule.description,
              merchant: schedule.merchant,
              notes: schedule.notes,
              tags: schedule.tags,
              bookedOn: runDate,
              importHash: inHash,
            },
          ]);
          posted = true;
        }
      } else {
        const hash = recurringImportHash(schedule.id, runDate, "single");
        const existing = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(and(eq(transactions.accountId, sourceAccount.id), eq(transactions.importHash, hash)))
          .limit(1);
        if (existing.length === 0) {
          const signedAmount = schedule.type === "expense" ? -schedule.amountMinor : schedule.amountMinor;
          await tx.insert(transactions).values({
            accountId: sourceAccount.id,
            categoryId: schedule.categoryId,
            createdById: actorUserId,
            type: schedule.type,
            amountMinor: signedAmount,
            description: schedule.description,
            merchant: schedule.merchant,
            notes: schedule.notes,
            tags: schedule.tags,
            bookedOn: runDate,
            importHash: hash,
          });
          posted = true;
        }
      }
    }

    await tx
      .update(recurringTransactions)
      .set({
        nextRunOn,
        ...(mode === "post" ? { lastRunOn: runDate } : {}),
        updatedAt: now,
      })
      .where(eq(recurringTransactions.id, schedule.id));

    return { nextRunOn, posted };
  });
}

/**
 * Posts all active `autoPost = true` schedules whose `nextRunOn <= todayIso`.
 * Bounded per schedule (max 12 catch-up occurrences) so an old stale schedule can never loop forever.
 */
export async function processDueAutoRecurring(todayIso: string): Promise<number> {
  const MAX_CATCH_UP_RUNS_PER_SCHEDULE = 12;
  const dueSchedules = await getDb()
    .select()
    .from(recurringTransactions)
    .where(
      and(
        eq(recurringTransactions.isActive, true),
        eq(recurringTransactions.autoPost, true),
        lte(recurringTransactions.nextRunOn, todayIso),
      ),
    );

  let postedCount = 0;
  for (const schedule of dueSchedules) {
    let nextDate = schedule.nextRunOn;
    let iterations = 0;
    while (nextDate <= todayIso && iterations < MAX_CATCH_UP_RUNS_PER_SCHEDULE) {
      const outcome = await runRecurringOccurrence(schedule.id, schedule.createdById, "post");
      if ("error" in outcome) break;
      if (outcome.posted) postedCount++;
      nextDate = outcome.nextRunOn;
      iterations++;
    }
  }
  return postedCount;
}
