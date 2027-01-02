/**
 * Shared application types.
 */
import type { AccountType, CategoryType, TransactionType } from "@/lib/validation";

/** The authenticated user, as exposed to the UI. */
export type User = {
  id: string;
  email: string;
  displayName: string;
};

/** Standard result returned by server actions. */
export type ActionResponse = {
  success: boolean;
  message: string;
  errors?: Record<string, string[]>;
  user?: User;
  status?: number;
};

/** A financial account. */
export type Account = {
  id: string;
  userId: string;
  ownerName: string;
  name: string;
  type: AccountType;
  currencyCode: string;
  openingBalanceMinor: number;
  institution: string | null;
  accountRef: string | null;
  isShared: boolean;
  includeInBalance: boolean;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Calculated balance of an account in minor units. */
export type AccountBalance = {
  balanceMinor: number;
  currencyCode: string;
};

/** Cached FX snapshot for a household base currency. */
export type ExchangeRateSnapshot = {
  baseCurrencyCode: string;
  rateDate: string | null;
  fetchedAt: string | null;
  /** Number of quote-currency units equal to 1 base-currency unit. */
  rates: Record<string, number>;
};

/** A transaction. */
export type Transaction = {
  id: string;
  accountId: string;
  categoryId: string | null;
  createdById: string;
  createdByName?: string;
  type: TransactionType;
  transferGroupId: string | null;
  /** List responses only: the account and amount of the transfer's other leg (null when deleted). */
  transferAccountId?: string | null;
  transferAmountMinor?: number | null;
  amountMinor: number;
  description: string | null;
  merchant: string | null;
  notes: string | null;
  tags: string[];
  bookedOn: string;
  occurredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One page of transactions plus totals across all filtered matches. */
export type TransactionPage = {
  items: Transaction[];
  total: number;
  moneyInMinor: number;
  moneyOutMinor: number;
};

/** One row of category summary: signed total and count per (category, type). */
export type TransactionSummaryRow = {
  categoryId: string | null;
  type: TransactionType;
  totalMinor: number;
  count: number;
  currencyCode?: string;
};

/** One row of time-series analytics: signed totals of one period in one currency. */
export type TimeSeriesRow = {
  period: string;
  currencyCode: string;
  incomeMinor: number;
  expenseMinor: number;
  transferOutMinor: number;
  transferInMinor: number;
};

/** Category total row scoped to a currency, transfers excluded. */
export type CategoryTotalRow = Omit<TransactionSummaryRow, "currencyCode"> & { currencyCode: string };

/** A household transaction category. */
export type Category = {
  id: string;
  name: string;
  icon: string;
  color: string;
  types: CategoryType[];
  createdAt: string;
};

/** Currency reference data. */
export type Currency = {
  code: string;
  name: string;
  symbol: string;
  minorUnit: number;
};

/** Monthly household spending limit for one category (in household base currency minor units). */
export type CategoryBudget = {
  id: string;
  categoryId: string;
  monthlyLimitMinor: number;
  updatedAt: string;
};

/** Planned or recurring household transaction (expense, income, or transfer). */
export type RecurringTransaction = {
  id: string;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  type: TransactionType;
  /** Positive magnitude in source account minor units. */
  amountMinor: number;
  description: string;
  merchant: string | null;
  notes: string | null;
  tags: string[];
  cadence: "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
  nextRunOn: string;
  autoPost: boolean;
  isActive: boolean;
  lastRunOn: string | null;
};

/** Metadata of a personal webhook/API token (never exposes the raw secret). */
export type ApiTokenSummary = {
  id: string;
  name: string;
  defaultAccountId: string | null;
  lastUsedAt: string | null;
  createdAt: string;
};
