/**
 * Server-side data access layer.
 *
 * Reads directly from PostgreSQL via Drizzle ORM inside Server Components and
 * Server Actions. Wrapped in React `cache()` so layouts and pages share lookups
 * within a single request.
 */
import "server-only";

import { notFound } from "next/navigation";
import { cache } from "react";

import { AppError } from "@/lib/action-errors";
import { getSessionUser, readSessionToken } from "@/lib/server/auth";
import {
  findAccessibleAccount,
  listAccounts,
  sumTransactions,
  type AccountWithOwnerRow,
} from "@/lib/server/db/accounts";
import type {
  CategorizationRule,
  CsvTemplateConfig,
  RuleMatchField,
  RuleTransactionType,
  SavedImportTemplate,
} from "@/lib/import/types";
import type { RecurringCadence } from "@/lib/planning";
import { listUserApiTokens } from "@/lib/server/db/api-tokens";
import { listCategoryBudgets } from "@/lib/server/db/budgets";
import { findCategoryById, listCategories } from "@/lib/server/db/categories";
import { listCategorizationRules } from "@/lib/server/db/categorization-rules";
import { listCurrencies } from "@/lib/server/db/currencies";
import { listImportTemplates } from "@/lib/server/db/import-templates";
import { listAccessibleRecurring } from "@/lib/server/db/recurring";
import type { CategoryRow, TransactionRow } from "@/lib/server/db/schema";
import {
  listDistinctTags,
  listTransactions,
  summarizeTransactionsByCategory,
  transactionTimeSeries,
} from "@/lib/server/db/transactions";
import { countUsers } from "@/lib/server/db/users";
import { getBaseCurrencyCode, getExchangeRates } from "@/lib/server/exchange-rates";
import {
  isUuid,
  toSafeMoneyNumber,
  type AnalyticsFilters,
  type Granularity,
} from "@/lib/server/validation";
import type {
  Account,
  AccountBalance,
  ApiTokenSummary,
  Category,
  CategoryBudget,
  CategoryTotalRow,
  Currency,
  ExchangeRateSnapshot,
  RecurringTransaction,
  TimeSeriesRow,
  Transaction,
  TransactionPage,
  TransactionSummaryRow,
  User,
} from "@/lib/types";
import type { AccountType, CategoryType, TransactionType } from "@/lib/validation";

function serializeAccount(row: AccountWithOwnerRow): Account {
  return {
    id: row.id,
    userId: row.userId,
    ownerName: row.ownerName,
    name: row.name,
    type: row.type as AccountType,
    currencyCode: row.currencyCode,
    openingBalanceMinor: row.openingBalanceMinor,
    institution: row.institution,
    accountRef: row.accountRef,
    isShared: row.isShared,
    includeInBalance: row.includeInBalance,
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
  row: TransactionRow & {
    createdByName?: string;
    transferAccountId?: string | null;
    transferAmountMinor?: number | null;
  },
): Transaction {
  return {
    id: row.id,
    accountId: row.accountId,
    categoryId: row.categoryId,
    createdById: row.createdById,
    ...(row.createdByName === undefined ? {} : { createdByName: row.createdByName }),
    type: row.type as TransactionType,
    transferGroupId: row.transferGroupId,
    ...(row.transferAccountId !== undefined ? { transferAccountId: row.transferAccountId } : {}),
    ...(row.transferAmountMinor !== undefined ? { transferAmountMinor: row.transferAmountMinor } : {}),
    amountMinor: row.amountMinor,
    description: row.description,
    merchant: row.merchant,
    notes: row.notes,
    tags: row.tags ?? [],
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

/** Number of household users on this instance (used to show owner/author badges when > 1). */
export const getHouseholdMemberCount = cache(async (): Promise<number> => {
  await requireUser();
  return countUsers();
});

/** Household base currency code (e.g. EUR). */
export const getHouseholdBaseCurrency = cache(async (): Promise<string> => {
  await requireUser();
  return getBaseCurrencyCode();
});

/** Cached daily FX rates relative to the household base currency. */
export const getHouseholdExchangeRates = cache(async (): Promise<ExchangeRateSnapshot> => {
  const baseCurrency = await getHouseholdBaseCurrency();
  return getExchangeRates(baseCurrency);
});

/** Returns the currency catalogue ordered by code. */
export const getCurrencies = cache(async (): Promise<Currency[]> => {
  await requireUser();
  return listCurrencies();
});

/** Returns all active (non-archived) accounts visible to the user (owned + shared). */
export const getAccounts = cache(async (): Promise<Account[]> => {
  const user = await requireUser();
  const rows = await listAccounts(user.id, false);
  return rows.map(serializeAccount);
});

/** Returns archived accounts visible to the user (owned + shared). */
export const getArchivedAccounts = cache(async (): Promise<Account[]> => {
  const user = await requireUser();
  const rows = await listAccounts(user.id, true);
  return rows.map(serializeAccount);
});

/** Returns the shared household categories. */
export const getCategories = cache(async (): Promise<Category[]> => {
  await requireUser();
  const rows = await listCategories();
  return rows.map(serializeCategory);
});

/** Returns one accessible account (archived included), or throws 400/404. */
export const getAccount = cache(async (accountId: string): Promise<Account> => {
  const user = await requireUser();
  if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
  const account = await findAccessibleAccount(accountId, user.id);
  if (!account) throw new AppError(404, "Account not found");
  return serializeAccount(account);
});

/** Calculates the current balance of an accessible account, including archived accounts. */
export async function getAccountBalance(accountId: string): Promise<AccountBalance> {
  const user = await requireUser();
  if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
  const account = await findAccessibleAccount(accountId, user.id);
  if (!account) throw new AppError(404, "Account not found");
  const transactionSum = await sumTransactions(account.id);
  const balanceMinor = toSafeMoneyNumber(BigInt(account.openingBalanceMinor) + transactionSum);
  return { balanceMinor, currencyCode: account.currencyCode };
}

/** Lists one filtered, sorted page of transactions for one account or all accessible accounts. */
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
  tag?: string;
}): Promise<TransactionPage> {
  const user = await requireUser();
  const { accountId, ...rest } = options;
  if (accountId !== undefined) {
    if (!isUuid(accountId)) throw new AppError(400, "accountId must be a valid UUID");
    const account = await findAccessibleAccount(accountId, user.id);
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

/** Returns signed totals by category, type, and currency for a date range and optional account. */
export async function getTransactionSummary(filters: {
  accountId?: string;
  from: string;
  to: string;
}): Promise<TransactionSummaryRow[]> {
  const user = await requireUser();
  if (filters.accountId !== undefined) {
    if (!isUuid(filters.accountId)) throw new AppError(400, "accountId must be a valid UUID");
    const account = await findAccessibleAccount(filters.accountId, user.id);
    if (!account) throw new AppError(404, "Account not found");
  }
  const rows = await summarizeTransactionsByCategory(user.id, filters, true);
  return rows.map((row) => ({
    categoryId: row.categoryId,
    type: row.type as TransactionType,
    totalMinor: row.totalMinor,
    count: row.count,
    currencyCode: row.currencyCode,
  }));
}

/** Returns zero-filled time-series rows per currency for analytics charts. */
export async function getAnalyticsTimeSeries(
  filters: AnalyticsFilters,
  granularity: Granularity,
): Promise<TimeSeriesRow[]> {
  const user = await requireUser();
  await verifyAccessibleAnalyticsResources(user.id, filters);
  return transactionTimeSeries(user.id, filters, granularity);
}

/** Returns category totals per currency (excluding transfers) for analytics charts. */
export async function getAnalyticsCategories(filters: AnalyticsFilters): Promise<CategoryTotalRow[]> {
  const user = await requireUser();
  await verifyAccessibleAnalyticsResources(user.id, filters);
  const rows = await summarizeTransactionsByCategory(user.id, filters, false);
  return rows.map((row) => ({
    categoryId: row.categoryId,
    type: row.type as TransactionType,
    totalMinor: row.totalMinor,
    count: row.count,
    currencyCode: row.currencyCode,
  }));
}

async function verifyAccessibleAnalyticsResources(userId: string, filters: AnalyticsFilters): Promise<void> {
  if (filters.accountId !== undefined) {
    if (!isUuid(filters.accountId)) throw new AppError(400, "accountId must be a valid UUID");
    if (!(await findAccessibleAccount(filters.accountId, userId))) throw new AppError(404, "Account not found");
  }
  if (filters.categoryId !== undefined) {
    if (!isUuid(filters.categoryId)) throw new AppError(400, "categoryId must be a valid UUID");
    if (!(await findCategoryById(filters.categoryId))) throw new AppError(404, "Category not found");
  }
}

/** Returns household-shared saved CSV import templates. */
export const getImportTemplates = cache(async (): Promise<SavedImportTemplate[]> => {
  await requireUser();
  const rows = await listImportTemplates();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    format: "csv",
    config: row.config as unknown as CsvTemplateConfig,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
});

/** Returns household-shared auto-categorization rules ordered by priority. */
export const getCategorizationRules = cache(async (): Promise<CategorizationRule[]> => {
  await requireUser();
  const rows = await listCategorizationRules();
  return rows.map((row) => ({
    id: row.id,
    pattern: row.pattern,
    matchField: row.matchField as RuleMatchField,
    transactionType: row.transactionType as RuleTransactionType,
    categoryId: row.categoryId,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
  }));
});

/** Returns distinct tags currently used across accessible accounts. */
export const getTransactionTags = cache(async (): Promise<string[]> => {
  const user = await requireUser();
  return listDistinctTags(user.id);
});

/** Returns household monthly category budgets (denominated in household base currency). */
export const getCategoryBudgets = cache(async (): Promise<CategoryBudget[]> => {
  await requireUser();
  const rows = await listCategoryBudgets();
  return rows.map((row) => ({
    id: row.id,
    categoryId: row.categoryId,
    monthlyLimitMinor: row.monthlyLimitMinor,
    updatedAt: row.updatedAt.toISOString(),
  }));
});

/** Returns planned/recurring transactions on accessible accounts. */
export const getRecurringTransactions = cache(async (): Promise<RecurringTransaction[]> => {
  const user = await requireUser();
  const rows = await listAccessibleRecurring(user.id);
  return rows.map((row) => ({
    id: row.id,
    accountId: row.accountId,
    toAccountId: row.toAccountId,
    categoryId: row.categoryId,
    type: row.type as TransactionType,
    amountMinor: row.amountMinor,
    description: row.description,
    merchant: row.merchant,
    notes: row.notes,
    tags: row.tags ?? [],
    cadence: row.cadence as RecurringCadence,
    nextRunOn: row.nextRunOn,
    autoPost: row.autoPost,
    isActive: row.isActive,
    lastRunOn: row.lastRunOn,
  }));
});

/** Returns the current user's personal API/webhook token metadata (never raw secrets). */
export const getApiTokens = cache(async (): Promise<ApiTokenSummary[]> => {
  const user = await requireUser();
  const rows = await listUserApiTokens(user.id);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    defaultAccountId: row.defaultAccountId,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }));
});

/** Renders the 404 page when a URL-addressed resource is missing or malformed. */
export function notFoundOnMissingResource(error: unknown): never {
  if (error instanceof AppError && (error.status === 404 || error.status === 400)) notFound();
  throw error;
}
