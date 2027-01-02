"use server";

import { refresh } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";

import { AppError, serverActionFailure } from "@/lib/action-errors";
import { getAccount, getCurrencies, requireUser } from "@/lib/dal";
import { deleteOwnedAccount, findOwnedAccount, insertAccount, updateAccount as updateAccountRow } from "@/lib/server/db/accounts";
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
});

export type CreateAccountInput = Record<keyof z.input<typeof CreateAccountSchema>, string>;

/** Validates input, creates an account owned by the current user, and refreshes the page. */
export async function createAccount(data: CreateAccountInput): Promise<ActionResponse> {
  const input = {
    name: String(data.name),
    type: String(data.type),
    currencyCode: String(data.currencyCode).trim().toUpperCase(),
    openingBalance: String(data.openingBalance).trim(),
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

    const { name, type } = parsed.data;
    await insertAccount({
      userId: user.id,
      name,
      type,
      currencyCode: input.currencyCode,
      openingBalanceMinor,
    });
  } catch (error) {
    return serverActionFailure(error, "createAccount");
  }

  refresh();
  return { success: true, message: "Account created" };
}

const UpdateAccountSchema = z.object({
  openingBalance: z.string(),
  name: nameSchema,
  type: typeSchema,
  institution: optionalTextSchema(MAX_INSTITUTION_LENGTH),
  accountRef: optionalTextSchema(MAX_ACCOUNT_REF_LENGTH),
});

export type UpdateAccountInput = Record<keyof z.input<typeof UpdateAccountSchema>, string>;

/** Validates the edit form and persists only changed fields on an active owned account. */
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
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const [account, currencies] = await Promise.all([getAccount(accountId), getCurrencies()]);
    if (account.isArchived) {
      throw new AppError(409, "Account is archived. Restore it before making changes.");
    }
    const currency = currencies.find((item) => item.code === account.currencyCode);
    const { openingBalance, ...fields } = parsed.data;
    const openingBalanceMinor = toMinorUnits(openingBalance, currency?.minorUnit ?? 2, await getLocale());
    if (typeof openingBalanceMinor === "string") {
      return { success: false, message: "Validation failed", errors: { openingBalance: [openingBalanceMinor] } };
    }

    const updates = changedFields(opened, { ...fields, openingBalanceMinor });
    if (Object.keys(updates).length === 0) return { success: true, message: "No changes" };

    await updateAccountRow(accountId, updates);
  } catch (error) {
    return serverActionFailure(error, "updateAccount");
  }

  refresh();
  return { success: true, message: "Account updated" };
}

/** Archives or restores an owned account. */
export async function setAccountArchived(accountId: string, isArchived: boolean): Promise<ActionResponse> {
  if (!accountIdSchema.safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  if (typeof isArchived !== "boolean") return { success: false, message: "Validation failed", status: 400 };
  try {
    const user = await requireUser();
    const account = await findOwnedAccount(accountId, user.id);
    if (!account) return { success: false, message: "Account not found", status: 404 };
    await updateAccountRow(accountId, { isArchived });
  } catch (error) {
    return serverActionFailure(error, "setAccountArchived");
  }

  refresh();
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
  return { success: true, message: "Account deleted" };
}
