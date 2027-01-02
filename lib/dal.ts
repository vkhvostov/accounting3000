/**
 * Server-side data access layer.
 *
 * Reads directly from PostgreSQL via Drizzle ORM inside Server Components and
 * Server Actions, with no HTTP hop. Wrapped in React `cache()` so layouts and
 * pages share lookups within a single request.
 */
import "server-only";

import { notFound } from "next/navigation";
import { cache } from "react";

import { AppError } from "@/lib/action-errors";
import { getSessionUser, readSessionToken } from "@/lib/server/auth";
import { findOwnedAccount, listAccounts, sumTransactions } from "@/lib/server/db/accounts";
import { findOwnedCategory, listCategories } from "@/lib/server/db/categories";
import { listCurrencies } from "@/lib/server/db/currencies";
import type { AccountRow, CategoryRow, TransactionRow } from "@/lib/server/db/schema";
import {
  listTransactions,
  summarizeTransactionsByCategory,
  transactionTimeSeries,
} from "@/lib/server/db/transactions";
import {
  isUuid,
  toSafeMoneyNumber,
  type AnalyticsFilters,
  type Granularity,
} from "@/lib/server/validation";
import type {
  Account,
  AccountBalance,
  Category,
  CategoryTotalRow,
  Currency,
  TimeSeriesRow,
  Transaction,
  TransactionPage,
  TransactionSummaryRow,
  User,
} from "@/lib/types";
import type { AccountType, CategoryType, TransactionType } from "@/lib/validation";

function serializeAccount(row: AccountRow): Account {
  return {
    id: row.id,
    name: row.name,
    type: row.type as AccountType,
    currencyCode: row.currencyCode,
    openingBalanceMinor: row.openingBalanceMinor,
    institution: row.institution,
    accountRef: row.accountRef,
    isArchived: row.isArchived,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    color: row.color,
    types: row.types as CategoryType[],
    createdAt: row.createdAt.toISOString(),
  };
}

function serializeTransaction(
  row: TransactionRow & { transferAccountId?: string | null; transferAmountMinor?: number | null },
): Transaction {
  return {
    id: row.id,
    accountId: row.accountId,
    categoryId: row.categoryId,
    createdById: row.createdById,
    type: row.type as TransactionType,
    transferGroupId: row.transferGroupId,
    ...(row.transferAccountId !== undefined ? { transferAccountId: row.transferAccountId } : {}),
    ...(row.transferAmountMinor !== undefined ? { transferAmountMinor: row.transferAmountMinor } : {}),
    amountMinor: row.amountMinor,
    description: row.description,
    merchant: row.merchant,
    notes: row.notes,
    bookedOn: row.bookedOn,
    occurredAt: row.occurredAt ? row.occurredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Returns the authenticated user for the current request, or `null` when logged out. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  const token = await readSessionToken();
  if (!token) return null;

  try {
    return await getSessionUser(token);
  } catch (error) {
    console.error("getCurrentUser failed:", error);
    return null;
  }
});

/** Requires an authenticated user or throws a 401 AppError. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new AppError(401, "Authentication required");
  return user;
}

/** Returns the currency catalogue ordered by code. */
export const getCurrencies = cache(async (): Promise<Currency[]> => {
  await requireUser();
  return listCurrencies();
});

/** Returns the authenticated user's active (non-archived) accounts. */
export const getAccounts = cache(async (): Promise<Account[]> => {
  const user = await requireUser();
  const rows = await listAccounts(user.id, false);
  return rows.map(serializeAccount);
});

/** Returns only the authenticated user's archived accounts. */
export const getArchivedAccounts = cache(async (): Promise<Account[]> => {
  const user = await requireUser();
  const rows = await listAccounts(user.id, true);
  return rows.map(serializeAccount);
});

/** Returns the authenticated user's categories. */
export const getCategories = cache(async (): Promise<Category[]> => {
  const user = await requireUser();
  const rows = await listCategories(user.id);
  return rows.map(serializeCategory);
});

/** Returns one of the user's accounts (archived included), or throws 400/404. */
export const getAccount = cache(async (accountId: string): Promise<Account> => {
  const user = await requireUser();
  if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
  const account = await findOwnedAccount(accountId, user.id);
  if (!account) throw new AppError(404, "Account not found");
  return serializeAccount(account);
});

/** Calculates the current balance of an owned account, including archived accounts. */
export async function getAccountBalance(accountId: string): Promise<AccountBalance> {
  const user = await requireUser();
  if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
  const account = await findOwnedAccount(accountId, user.id);
  if (!account) throw new AppError(404, "Account not found");
  const transactionSum = await sumTransactions(account.id);
  const balanceMinor = toSafeMoneyNumber(BigInt(account.openingBalanceMinor) + transactionSum);
  return { balanceMinor, currencyCode: account.currencyCode };
}

/** Lists one filtered, sorted page of transactions for one account or all user accounts. */
export async function getTransactionPage(options: {
  accountId?: string;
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
}): Promise<TransactionPage> {
  const user = await requireUser();
  const { accountId, ...rest } = options;
  if (accountId !== undefined) {
    if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
    const account = await findOwnedAccount(accountId, user.id);
    if (!account) throw new AppError(404, "Account not found");
  }
  const page = await listTransactions(accountId === undefined ? { userId: user.id } : { accountId }, rest);
  return {
    items: page.items.map(serializeTransaction),
    total: page.total,
    moneyInMinor: page.moneyInMinor,
    moneyOutMinor: page.moneyOutMinor,
  };
}

/** Returns signed totals by category and type for a date range and optional account. */
export async function getTransactionSummary(filters: {
  accountId?: string;
  from: string;
  to: string;
}): Promise<TransactionSummaryRow[]> {
  const user = await requireUser();
  if (filters.accountId !== undefined) {
    if (!isUuid(filters.accountId)) throw new AppError(400, "accountId must be a valid UUID");
    const account = await findOwnedAccount(filters.accountId, user.id);
    if (!account) throw new AppError(404, "Account not found");
  }
  const rows = await summarizeTransactionsByCategory(user.id, filters, true);
  return rows.map((row) => ({
    categoryId: row.categoryId,
    type: row.type as TransactionType,
    totalMinor: row.totalMinor,
    count: row.count,
  }));
}

/** Returns zero-filled time-series rows per currency for analytics charts. */
export async function getAnalyticsTimeSeries(
  filters: AnalyticsFilters,
  granularity: Granularity,
): Promise<TimeSeriesRow[]> {
  const user = await requireUser();
  await verifyOwnedAnalyticsResources(user.id, filters);
  return transactionTimeSeries(user.id, filters, granularity);
}

/** Returns category totals per currency (excluding transfers) for analytics charts. */
export async function getAnalyticsCategories(filters: AnalyticsFilters): Promise<CategoryTotalRow[]> {
  const user = await requireUser();
  await verifyOwnedAnalyticsResources(user.id, filters);
  const rows = await summarizeTransactionsByCategory(user.id, filters, false);
  return rows.map((row) => ({
    categoryId: row.categoryId,
    type: row.type as TransactionType,
    totalMinor: row.totalMinor,
    count: row.count,
    currencyCode: row.currencyCode,
  }));
}

async function verifyOwnedAnalyticsResources(userId: string, filters: AnalyticsFilters): Promise<void> {
  if (filters.accountId !== undefined) {
    if (!isUuid(filters.accountId)) throw new AppError(400, "accountId must be a valid UUID");
    if (!(await findOwnedAccount(filters.accountId, userId))) throw new AppError(404, "Account not found");
  }
  if (filters.categoryId !== undefined) {
    if (!isUuid(filters.categoryId)) throw new AppError(400, "categoryId must be a valid UUID");
    if (!(await findOwnedCategory(filters.categoryId, userId))) throw new AppError(404, "Category not found");
  }
}

/** Renders the 404 page when a URL-addressed resource is missing or malformed. */
export function notFoundOnMissingResource(error: unknown): never {
  if (error instanceof AppError && (error.status === 404 || error.status === 400)) notFound();
  throw error;
}
