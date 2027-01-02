import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { TransactionImport } from "../transaction-import";
import { toSafeMoneyNumber, type AnalyticsFilters, type Granularity } from "../validation";
import { accessibleAccountCondition } from "./accounts";
import { getDb } from "./client";
import { accounts, appUsers, categories, currencies, transactions, type NewTransaction, type TransactionRow } from "./schema";

/** Finds a transaction when its account is accessible (owned or shared), including archived accounts. */
export async function findAccessibleTransaction(transactionId: string, userId: string) {
  const [transaction] = await getDb()
    .select({ transaction: getTableColumns(transactions), accountIsArchived: accounts.isArchived })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.id, transactionId), accessibleAccountCondition(userId)))
    .limit(1);

  return transaction;
}

/** Finds all legs of a transfer group together with their account currencies. */
export async function findTransferLegs(transferGroupId: string, userId: string) {
  return getDb()
    .select({
      transaction: getTableColumns(transactions),
      currencyCode: accounts.currencyCode,
      accountIsArchived: accounts.isArchived,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.transferGroupId, transferGroupId), accessibleAccountCondition(userId)));
}

/** Finds the allowed types of a shared household category. */
export async function findCategoryTypes(categoryId: string) {
  const [category] = await getDb()
    .select({ types: categories.types })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1);

  return category;
}

/**
 * Lists one filtered, sorted page of transactions, plus the number of matches, sums, and author name.
 * Across all accounts a transfer is one item: its source leg, with the other leg's account and amount.
 */
export async function listTransactions(
  owner: { accountId: string } | { userId: string },
  options: {
    limit: number;
    offset: number;
    type?: string;
    searchTerm?: string;
    categoryId?: string;
    minAmountMinor?: number;
    maxAmountMinor?: number;
    sort?: "bookedOn" | "amountMinor" | "createdAt";
    order?: "asc" | "desc";
    from?: string;
    to?: string;
  },
) {
  const db = getDb();
  const {
    limit,
    offset,
    type,
    from,
    to,
    searchTerm,
    categoryId,
    minAmountMinor,
    maxAmountMinor,
    sort = "bookedOn",
    order = "desc",
  } = options;
  const direction = order === "asc" ? asc : desc;
  const sortColumn = {
    bookedOn: transactions.bookedOn,
    amountMinor: transactions.amountMinor,
    createdAt: transactions.createdAt,
  }[sort];
  const searchPattern = searchTerm === undefined ? undefined : `%${searchTerm.replace(/[\\%_]/g, "\\$&")}%`;
  const absoluteAmount = sql`abs(${transactions.amountMinor})`;
  const otherLeg = alias(transactions, "other_leg");
  const otherLegJoin = and(
    eq(otherLeg.transferGroupId, transactions.transferGroupId),
    ne(otherLeg.id, transactions.id),
  );
  const whereClause = and(
    "accountId" in owner
      ? eq(transactions.accountId, owner.accountId)
      : inArray(
          transactions.accountId,
          db.select({ id: accounts.id }).from(accounts).where(accessibleAccountCondition(owner.userId)),
        ),
    type === undefined ? undefined : eq(transactions.type, type),
    categoryId === undefined
      ? undefined
      : categoryId === "none"
        ? isNull(transactions.categoryId)
        : eq(transactions.categoryId, categoryId),
    minAmountMinor === undefined ? undefined : gte(absoluteAmount, minAmountMinor),
    maxAmountMinor === undefined ? undefined : lte(absoluteAmount, maxAmountMinor),
    // ponytail: substring search scans at personal-expense scale; upgrade to a pg_trgm GIN index if needed.
    searchPattern === undefined
      ? undefined
      : or(
          ilike(transactions.description, searchPattern),
          ilike(transactions.merchant, searchPattern),
          ilike(transactions.notes, searchPattern),
          inArray(
            transactions.categoryId,
            db.select({ id: categories.id }).from(categories).where(ilike(categories.name, searchPattern)),
          ),
        ),
    from === undefined ? undefined : gte(transactions.bookedOn, from),
    to === undefined ? undefined : lte(transactions.bookedOn, to),
    // Both legs are in the all-accounts list, so the destination leg is left out. A lone leg stays.
    "accountId" in owner ? undefined : or(isNull(otherLeg.id), lt(transactions.amountMinor, 0)),
  );
  const [items, totals] = await Promise.all([
    db
      .select({
        ...getTableColumns(transactions),
        createdByName: appUsers.displayName,
        transferAccountId: otherLeg.accountId,
        transferAmountMinor: otherLeg.amountMinor,
      })
      .from(transactions)
      .innerJoin(appUsers, eq(transactions.createdById, appUsers.id))
      .leftJoin(otherLeg, otherLegJoin)
      .where(whereClause)
      .orderBy(
        direction(sortColumn),
        ...(sort === "bookedOn" ? [direction(transactions.createdAt)] : []),
        direction(transactions.id),
      )
      .limit(limit)
      .offset(offset),
    db
      .select({
        total: count(),
        moneyInMinor:
          sql<number>`coalesce(sum(${transactions.amountMinor}) filter (where ${transactions.amountMinor} > 0), 0)`.mapWith(
            toSafeMoneyNumber,
          ),
        moneyOutMinor:
          sql<number>`coalesce(sum(${transactions.amountMinor}) filter (where ${transactions.amountMinor} < 0), 0)`.mapWith(
            toSafeMoneyNumber,
          ),
      })
      .from(transactions)
      .leftJoin(otherLeg, otherLegJoin)
      .where(whereClause),
  ]);

  const summary = totals[0] ?? { total: 0, moneyInMinor: 0, moneyOutMinor: 0 };
  return { items, ...summary };
}

/** Builds household-accessible reporting conditions; transfers are left out unless `includeTransfers` is set. */
function reportingConditions(userId: string, filters: Partial<AnalyticsFilters>, includeTransfers = false) {
  return and(
    accessibleAccountCondition(userId),
    filters.accountId === undefined ? undefined : eq(accounts.id, filters.accountId),
    filters.categoryId === undefined ? undefined : eq(transactions.categoryId, filters.categoryId),
    filters.type === undefined ? undefined : eq(transactions.type, filters.type),
    filters.from === undefined ? undefined : gte(transactions.bookedOn, filters.from),
    filters.to === undefined ? undefined : lte(transactions.bookedOn, filters.to),
    includeTransfers ? undefined : inArray(transactions.type, ["income", "expense"]),
  );
}

/** Totals by category, type and currency; preserves signed amounts and uncategorized entries. */
export async function summarizeTransactionsByCategory(
  userId: string,
  filters: Partial<AnalyticsFilters>,
  includeTransfers = false,
) {
  // ponytail: scans accessible transactions; use pre-aggregated totals if family-scale reporting becomes slow.
  return getDb()
    .select({
      categoryId: transactions.categoryId,
      type: transactions.type,
      totalMinor: sql<number>`SUM(${transactions.amountMinor})`.mapWith(toSafeMoneyNumber),
      count: sql<number>`COUNT(*)`.mapWith(Number),
      currencyCode: accounts.currencyCode,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(reportingConditions(userId, filters, includeTransfers))
    .groupBy(transactions.categoryId, transactions.type, accounts.currencyCode)
    .orderBy(accounts.currencyCode, transactions.type, transactions.categoryId);
}

/** Groups booked dates in SQL and zero-fills every period for the selected accounts' currencies. */
export async function transactionTimeSeries(
  userId: string,
  filters: AnalyticsFilters,
  granularity: Granularity,
) {
  const db = getDb();
  const period = sql<string>`to_char(date_trunc(${granularity}, ${transactions.bookedOn}::timestamp), 'YYYY-MM-DD')`;
  const totals = db.$with("totals").as(
    db
      .select({
        period: period.as("total_period"),
        currencyCode: accounts.currencyCode,
        incomeMinor: sql<number>`sum(${transactions.amountMinor}) filter (where ${transactions.type} = 'income')`
          .mapWith(toSafeMoneyNumber)
          .as("income_minor"),
        expenseMinor: sql<number>`sum(${transactions.amountMinor}) filter (where ${transactions.type} = 'expense')`
          .mapWith(toSafeMoneyNumber)
          .as("expense_minor"),
        transferOutMinor:
          sql<number>`sum(${transactions.amountMinor}) filter (where ${transactions.type} = 'transfer' and ${transactions.amountMinor} < 0)`
            .mapWith(toSafeMoneyNumber)
            .as("transfer_out_minor"),
        transferInMinor:
          sql<number>`sum(${transactions.amountMinor}) filter (where ${transactions.type} = 'transfer' and ${transactions.amountMinor} > 0)`
            .mapWith(toSafeMoneyNumber)
            .as("transfer_in_minor"),
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(reportingConditions(userId, filters, true))
      .groupBy(sql`"total_period"`, accounts.currencyCode),
  );
  const accountCurrencies = db.$with("account_currencies").as(
    db
      .selectDistinct({ currencyCode: accounts.currencyCode })
      .from(accounts)
      .where(
        and(
          accessibleAccountCondition(userId),
          filters.accountId === undefined ? undefined : eq(accounts.id, filters.accountId),
        ),
      ),
  );
  const periods = db.$with("periods").as(
    db.select({ period: sql<string>`to_char(series.period, 'YYYY-MM-DD')`.as("period") }).from(sql`generate_series(
          date_trunc(${granularity}, ${filters.from}::date::timestamp),
          date_trunc(${granularity}, ${filters.to}::date::timestamp),
          ('1 ' || ${granularity})::interval
        ) as series(period)`),
  );
  return db
    .with(totals, accountCurrencies, periods)
    .select({
      period: periods.period,
      currencyCode: accountCurrencies.currencyCode,
      incomeMinor: sql<number>`coalesce(${totals.incomeMinor}, 0)`.mapWith(toSafeMoneyNumber),
      expenseMinor: sql<number>`coalesce(${totals.expenseMinor}, 0)`.mapWith(toSafeMoneyNumber),
      transferOutMinor: sql<number>`coalesce(${totals.transferOutMinor}, 0)`.mapWith(toSafeMoneyNumber),
      transferInMinor: sql<number>`coalesce(${totals.transferInMinor}, 0)`.mapWith(toSafeMoneyNumber),
    })
    .from(periods)
    .crossJoin(accountCurrencies)
    .leftJoin(totals, and(eq(totals.period, periods.period), eq(totals.currencyCode, accountCurrencies.currencyCode)))
    .orderBy(periods.period, accountCurrencies.currencyCode);
}

/** Lists all matching entries, including transfer legs, with display labels and currency precision. */
export async function transactionsForExport(userId: string, filters: AnalyticsFilters) {
  // ponytail: buffers the bounded export in memory; stream rows if family-scale exports outgrow memory.
  return getDb()
    .select({
      account: accounts.name,
      currencyCode: accounts.currencyCode,
      bookedOn: transactions.bookedOn,
      type: transactions.type,
      category: categories.name,
      merchant: transactions.merchant,
      description: transactions.description,
      amountMinor: transactions.amountMinor,
      minorUnit: sql<number>`coalesce(${currencies.minorUnit}, 2)`.mapWith(Number),
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(currencies, eq(accounts.currencyCode, currencies.code))
    .where(reportingConditions(userId, filters, true))
    .orderBy(transactions.bookedOn, transactions.createdAt, transactions.id);
}

/** Returns the number of accessible transactions linked to a category. */
export async function countTransactionsByCategory(categoryId: string, userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.categoryId, categoryId), accessibleAccountCondition(userId)));
  return row?.n ?? 0;
}

export async function insertTransaction(values: NewTransaction) {
  const [transaction] = await getDb().insert(transactions).values(values).returning();
  return transaction;
}

/** Inserts both legs of a transfer in one statement, so either both exist or neither does. */
export async function insertTransferLegs(legs: NewTransaction[]) {
  return getDb().insert(transactions).values(legs).returning();
}

export async function updateTransaction(
  transactionId: string,
  updates: Partial<Omit<NewTransaction, "id" | "accountId" | "createdById" | "createdAt">>,
) {
  const [transaction] = await getDb()
    .update(transactions)
    .set(updates)
    .where(eq(transactions.id, transactionId))
    .returning();

  return transaction;
}

/** Atomically updates both legs of a transfer (or a lone remaining leg). */
export async function updateTransferLegs(
  legs: { id: string; amountMinor: number }[],
  shared: { bookedOn: string; description: string | null; notes: string | null },
) {
  const now = new Date();
  await getDb().transaction(async (tx) => {
    for (const leg of legs) {
      await tx
        .update(transactions)
        .set({
          amountMinor: leg.amountMinor,
          bookedOn: shared.bookedOn,
          description: shared.description,
          notes: shared.notes,
          updatedAt: now,
        })
        .where(eq(transactions.id, leg.id));
    }
  });
}

/** Permanently deletes a transaction after checking access. A transfer deletes both legs. */
export async function deleteTransaction({ id, transferGroupId }: Pick<TransactionRow, "id" | "transferGroupId">) {
  await getDb()
    .delete(transactions)
    .where(transferGroupId === null ? eq(transactions.id, id) : eq(transactions.transferGroupId, transferGroupId));
}

/** Locks the destination against concurrent archive/currency edits, then inserts the batch in one statement. */
export async function importTransactionsBatch(
  accountId: string,
  userId: string,
  document: TransactionImport,
): Promise<{ imported: number } | { status: number; error: string }> {
  return getDb().transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), accessibleAccountCondition(userId)))
      .limit(1)
      .for("update");
    if (!account) return { status: 404, error: "Account not found" };
    if (account.isArchived) return { status: 409, error: "Account is archived. Restore it before making changes." };
    if (account.currencyCode !== document.currency) {
      return { status: 400, error: "Import currency must match the destination account" };
    }
    const categoryNames = [
      ...new Set(document.transactions.flatMap((entry) => (entry.category ? [entry.category] : []))),
    ];
    const matchingCategories =
      categoryNames.length === 0
        ? []
        : await tx
            .select({ id: categories.id, name: categories.name, types: categories.types })
            .from(categories)
            .where(inArray(categories.name, categoryNames))
            .for("share");
    const categoriesByName = new Map(matchingCategories.map((category) => [category.name, category]));
    const entries: NewTransaction[] = [];
    for (const [index, { category: categoryName, ...entry }] of document.transactions.entries()) {
      const category = categoryName ? categoriesByName.get(categoryName) : undefined;
      if (categoryName && !category) return { status: 400, error: `Row ${index + 1}: category not found` };
      if (category && !category.types.includes(entry.type)) {
        return { status: 400, error: `Row ${index + 1}: category does not allow ${entry.type}` };
      }
      entries.push({ ...entry, accountId: account.id, createdById: userId, categoryId: category?.id ?? null });
    }
    const inserted = await tx.insert(transactions).values(entries).returning({ id: transactions.id });
    return { imported: inserted.length };
  });
}
