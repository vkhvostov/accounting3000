"use server";

import { refresh, revalidatePath } from "next/cache";
import { getLocale, getTimeZone } from "next-intl/server";
import { z } from "zod";

import { AppError, serverActionFailure } from "@/lib/action-errors";
import { getAccount, getCurrencies, requireUser } from "@/lib/dal";
import {
  deleteOwnedAccount,
  findAccessibleAccount,
  insertAccount,
  sumTransactions,
  updateAccount as updateAccountRow,
} from "@/lib/server/db/accounts";
import { insertTransaction } from "@/lib/server/db/transactions";
import { toSafeMoneyNumber } from "@/lib/server/validation";
import type { ActionResponse } from "@/lib/types";
import {
  ACCOUNT_TYPES,
  MAX_ACCOUNT_NAME_LENGTH,
  MAX_ACCOUNT_REF_LENGTH,
  MAX_INSTITUTION_LENGTH,
  changedFields,
  toMinorUnits,
  type AccountErrorCode,
  type EditableAccountFields,
} from "@/lib/validation";

const nameSchema = z
  .string()
  .trim()
  .min(1, { error: "nameRequired" satisfies AccountErrorCode })
  .max(MAX_ACCOUNT_NAME_LENGTH, { error: "nameTooLong" satisfies AccountErrorCode });
const typeSchema = z.enum(ACCOUNT_TYPES, { error: "typeInvalid" satisfies AccountErrorCode });
const optionalTextSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null);
const accountIdSchema = z.uuid();

const CreateAccountSchema = z.object({
  name: nameSchema,
  type: typeSchema,
  currencyCode: z.string(),
  openingBalance: z.string(),
  isShared: z.boolean().default(true),
  includeInBalance: z.boolean().default(true),
});

export type CreateAccountInput = {
  name: string;
  type: string;
  currencyCode: string;
  openingBalance: string;
  isShared?: boolean;
  includeInBalance?: boolean;
};

/** Validates input, creates an account (shared by default), and refreshes the page. */
export async function createAccount(data: CreateAccountInput): Promise<ActionResponse> {
  const input = {
    name: String(data.name),
    type: String(data.type),
    currencyCode: String(data.currencyCode).trim().toUpperCase(),
    openingBalance: String(data.openingBalance).trim(),
    isShared: data.isShared ?? true,
    includeInBalance: data.includeInBalance ?? true,
  };
  const parsed = CreateAccountSchema.safeParse(input);
  const errors: Record<string, string[]> = parsed.success
    ? {}
    : (z.flattenError(parsed.error).fieldErrors as Record<string, string[]>);

  try {
    const [user, currencies] = await Promise.all([requireUser(), getCurrencies()]);
    const currency = currencies.find((c) => c.code === input.currencyCode);
    if (!currency) errors.currencyCode = ["currencyInvalid" satisfies AccountErrorCode];

    const openingBalanceMinor =
      input.openingBalance && currency ? toMinorUnits(input.openingBalance, currency.minorUnit, await getLocale()) : 0;
    if (typeof openingBalanceMinor === "string") errors.openingBalance = [openingBalanceMinor];

    if (!parsed.success || typeof openingBalanceMinor === "string" || Object.keys(errors).length > 0) {
      return { success: false, message: "Validation failed", errors };
    }

    const { name, type, isShared, includeInBalance } = parsed.data;
    await insertAccount({
      userId: user.id,
      name,
      type,
      currencyCode: input.currencyCode,
      openingBalanceMinor,
      isShared,
      includeInBalance,
    });
  } catch (error) {
    return serverActionFailure(error, "createAccount");
  }

  refresh();
  revalidatePath("/dashboard");
  return { success: true, message: "Account created" };
}

const UpdateAccountSchema = z.object({
  openingBalance: z.string(),
  name: nameSchema,
  type: typeSchema,
  institution: optionalTextSchema(MAX_INSTITUTION_LENGTH),
  accountRef: optionalTextSchema(MAX_ACCOUNT_REF_LENGTH),
  isShared: z.boolean().optional(),
  includeInBalance: z.boolean().optional(),
});

export type UpdateAccountInput = {
  openingBalance: string;
  name: string;
  type: string;
  institution: string;
  accountRef: string;
  isShared?: boolean;
  includeInBalance?: boolean;
};

/** Validates the edit form and persists only changed fields on an active accessible account. */
export async function updateAccount(
  accountId: string,
  opened: EditableAccountFields,
  data: UpdateAccountInput,
): Promise<ActionResponse> {
  if (!accountIdSchema.safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  const parsed = UpdateAccountSchema.safeParse({
    openingBalance: String(data.openingBalance),
    name: String(data.name),
    type: String(data.type),
    institution: String(data.institution),
    accountRef: String(data.accountRef),
    ...(data.isShared === undefined ? {} : { isShared: Boolean(data.isShared) }),
    ...(data.includeInBalance === undefined ? {} : { includeInBalance: Boolean(data.includeInBalance) }),
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const [user, account, currencies] = await Promise.all([requireUser(), getAccount(accountId), getCurrencies()]);
    if (account.isArchived) {
      throw new AppError(409, "Account is archived. Restore it before making changes.");
    }
    const currency = currencies.find((item) => item.code === account.currencyCode);
    const { openingBalance, ...fields } = parsed.data;
    const openingBalanceMinor = toMinorUnits(openingBalance, currency?.minorUnit ?? 2, await getLocale());
    if (typeof openingBalanceMinor === "string") {
      return { success: false, message: "Validation failed", errors: { openingBalance: [openingBalanceMinor] } };
    }

    // Only the account owner can switch sharing visibility.
    if (fields.isShared !== undefined && fields.isShared !== account.isShared && account.userId !== user.id) {
      throw new AppError(403, "Only the account owner can change sharing visibility");
    }

    const updates = changedFields(opened, { ...fields, openingBalanceMinor });
    if (Object.keys(updates).length === 0) return { success: true, message: "No changes" };

    await updateAccountRow(accountId, updates);
  } catch (error) {
    return serverActionFailure(error, "updateAccount");
  }

  refresh();
  revalidatePath("/dashboard");
  return { success: true, message: "Account updated" };
}

/**
 * Reconciles an account to a target real-world balance (e.g. bank statement, Scalable Capital
 * portfolio valuation, mortgage principal, or cash count) by posting a single adjustment entry.
 */
export async function reconcileAccountBalance(
  accountId: string,
  targetBalance: string,
  description = "Balance adjustment",
): Promise<ActionResponse & { adjusted?: boolean }> {
  if (!accountIdSchema.safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }

  try {
    const [user, account, currencies, locale, timeZone] = await Promise.all([
      requireUser(),
      getAccount(accountId),
      getCurrencies(),
      getLocale(),
      getTimeZone(),
    ]);
    if (account.isArchived) {
      throw new AppError(409, "Account is archived. Restore it before reconciling balance.");
    }

    const minorUnit = currencies.find((item) => item.code === account.currencyCode)?.minorUnit ?? 2;
    const targetMinor = toMinorUnits(String(targetBalance).trim(), minorUnit, locale);
    if (typeof targetMinor === "string") {
      return { success: false, message: "Validation failed", errors: { targetBalance: [targetMinor] } };
    }

    const txSum = await sumTransactions(account.id);
    const currentMinor = BigInt(account.openingBalanceMinor) + txSum;
    const deltaMinor = toSafeMoneyNumber(BigInt(targetMinor) - currentMinor);
    if (deltaMinor === 0) {
      return { success: true, message: "Balance already matches", adjusted: false };
    }

    const todayParts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await insertTransaction({
      accountId: account.id,
      createdById: user.id,
      type: deltaMinor > 0 ? "income" : "expense",
      amountMinor: deltaMinor,
      description: description.trim() || "Balance adjustment",
      merchant: null,
      notes: null,
      bookedOn: todayParts,
      categoryId: null,
    });
  } catch (error) {
    return serverActionFailure(error, "reconcileAccountBalance");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/analytics");
  return { success: true, message: "Balance adjusted", adjusted: true };
}

/** Archives or restores an accessible account. */
export async function setAccountArchived(accountId: string, isArchived: boolean): Promise<ActionResponse> {
  if (!accountIdSchema.safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  if (typeof isArchived !== "boolean") return { success: false, message: "Validation failed", status: 400 };
  try {
    const user = await requireUser();
    const account = await findAccessibleAccount(accountId, user.id);
    if (!account) return { success: false, message: "Account not found", status: 404 };
    await updateAccountRow(accountId, { isArchived });
  } catch (error) {
    return serverActionFailure(error, "setAccountArchived");
  }

  refresh();
  revalidatePath("/dashboard");
  return { success: true, message: isArchived ? "Account archived" : "Account restored" };
}

/** Permanently deletes an owned account and its transactions, then refreshes the overview. */
export async function deleteAccount(accountId: string): Promise<ActionResponse> {
  if (!accountIdSchema.safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  try {
    const user = await requireUser();
    const deleted = await deleteOwnedAccount(accountId, user.id);
    if (!deleted) return { success: false, message: "Account not found", status: 404 };
  } catch (error) {
    return serverActionFailure(error, "deleteAccount");
  }

  refresh();
  revalidatePath("/dashboard");
  return { success: true, message: "Account deleted" };
}
