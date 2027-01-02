/**
 * Shared application types.
 *
 * Single source of truth for the authenticated user and serialized domain objects
 * passed between Server Components, Server Actions, and Client Components.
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
  name: string;
  type: AccountType;
  currencyCode: string;
  openingBalanceMinor: number;
  institution: string | null;
  accountRef: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Calculated balance of an account in minor units. */
export type AccountBalance = {
  balanceMinor: number;
  currencyCode: string;
};

/**
 * A transaction. Its `type` decides the sign of `amountMinor`: expense negative,
 * income positive, transfer either (never 0). The two legs of a transfer share a
 * `transferGroupId`. `bookedOn` is a `YYYY-MM-DD` date.
 */
export type Transaction = {
  id: string;
  accountId: string;
  categoryId: string | null;
  createdById: string;
  type: TransactionType;
  transferGroupId: string | null;
  /** List responses only: the account and amount of the transfer's other leg (null when deleted). */
  transferAccountId?: string | null;
  transferAmountMinor?: number | null;
  amountMinor: number;
  description: string | null;
  merchant: string | null;
  notes: string | null;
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
export type CategoryTotalRow = TransactionSummaryRow & { currencyCode: string };

/** A transaction category. */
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
