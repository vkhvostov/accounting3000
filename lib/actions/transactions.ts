"use server";

import { randomUUID } from "node:crypto";

import { refresh, revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { z } from "zod";

import { AppError, serverActionFailure } from "@/lib/action-errors";
import { getAccount, getCurrencies, requireUser } from "@/lib/dal";
import { normalizeTags } from "@/lib/planning";
import { findAccessibleAccount } from "@/lib/server/db/accounts";
import {
  deleteTransaction as deleteTransactionRow,
  findAccessibleTransaction,
  findCategoryTypes,
  findTransferLegs,
  insertTransaction,
  insertTransferLegs,
  updateTransaction as updateTransactionRow,
  updateTransferLegs,
} from "@/lib/server/db/transactions";
import type { ActionResponse } from "@/lib/types";
import {
  CATEGORY_TYPES,
  MAX_NOTES_LENGTH,
  MAX_TRANSACTION_DESCRIPTION_LENGTH,
  MAX_TRANSACTION_MERCHANT_LENGTH,
  changedFields,
  toPositiveMinorUnits,
  type EditableTransactionFields,
  type TransactionErrorCode,
} from "@/lib/validation";

const CreateTransactionSchema = z.object({
  type: z.enum(CATEGORY_TYPES, { error: "typeInvalid" satisfies TransactionErrorCode }),
  amount: z.string(),
  description: z
    .string()
    .trim()
    .max(MAX_TRANSACTION_DESCRIPTION_LENGTH, { error: "descriptionTooLong" satisfies TransactionErrorCode }),
  bookedOn: z.iso.date({ error: "dateInvalid" satisfies TransactionErrorCode }),
  categoryId: z.union([z.literal(""), z.uuid()], { error: "categoryInvalid" satisfies TransactionErrorCode }),
  merchant: z
    .string()
    .trim()
    .max(MAX_TRANSACTION_MERCHANT_LENGTH, { error: "merchantTooLong" satisfies TransactionErrorCode }),
  notes: z
    .string()
    .trim()
    .max(MAX_NOTES_LENGTH, { error: "notesTooLong" satisfies TransactionErrorCode }),
});

export type CreateTransactionInput = Record<keyof z.input<typeof CreateTransactionSchema>, string> & {
  tags?: string;
};

export async function createTransaction(accountId: string, data: CreateTransactionInput): Promise<ActionResponse> {
  if (!z.uuid().safeParse(accountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  const parsed = CreateTransactionSchema.safeParse({
    type: String(data.type),
    amount: String(data.amount),
    description: String(data.description),
    bookedOn: String(data.bookedOn),
    categoryId: String(data.categoryId),
    merchant: String(data.merchant),
    notes: String(data.notes),
  });
  const errors: Record<string, string[]> = parsed.success
    ? {}
    : (z.flattenError(parsed.error).fieldErrors as Record<string, string[]>);

  try {
    const [user, account, currencies] = await Promise.all([requireUser(), getAccount(accountId), getCurrencies()]);
    const minorUnit = currencies.find((c) => c.code === account.currencyCode)?.minorUnit ?? 2;
    const amount = toPositiveMinorUnits(String(data.amount), minorUnit, await getLocale());
    if (typeof amount === "string") errors.amount = [amount];
    if (!parsed.success || typeof amount === "string") return { success: false, message: "Validation failed", errors };

    if (account.isArchived) {
      throw new AppError(409, "Account is archived. Restore it before adding transactions.");
    }

    const { type, description, bookedOn, categoryId, merchant, notes } = parsed.data;
    if (categoryId !== "") {
      const category = await findCategoryTypes(categoryId);
      if (!category || !category.types.includes(type)) {
        return {
          success: false,
          message: "Invalid category for this transaction type",
          status: 400,
          errors: { categoryId: ["categoryInvalid"] },
        };
      }
    }

    await insertTransaction({
      accountId,
      createdById: user.id,
      type,
      amountMinor: type === "expense" ? -amount : amount,
      description: description || null,
      merchant: merchant || null,
      notes: notes || null,
      tags: normalizeTags(data.tags),
      bookedOn,
      categoryId: categoryId || null,
    });
  } catch (error) {
    return serverActionFailure(error, "createTransaction");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/planning");
  revalidatePath("/analytics");
  return { success: true, message: "Transaction created" };
}

const UpdateTransactionSchema = CreateTransactionSchema.pick({ description: true, bookedOn: true }).extend({
  categoryId: CreateTransactionSchema.shape.categoryId.transform((value) => value || null),
  notes: CreateTransactionSchema.shape.notes.transform((value) => value || null),
  merchant: CreateTransactionSchema.shape.merchant.transform((value) => value || null),
});

export type UpdateTransactionInput = Record<"amount" | keyof z.input<typeof UpdateTransactionSchema>, string> & {
  tags?: string;
};

export async function updateTransaction(
  transactionId: string,
  opened: EditableTransactionFields & { amountMinor: number; tags?: string[] },
  data: UpdateTransactionInput,
): Promise<ActionResponse> {
  if (!z.uuid().safeParse(transactionId).success) {
    return { success: false, message: "Transaction not found", status: 404 };
  }
  const parsed = UpdateTransactionSchema.safeParse({
    description: String(data.description),
    merchant: String(data.merchant),
    bookedOn: String(data.bookedOn),
    categoryId: String(data.categoryId),
    notes: String(data.notes),
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  const { amountMinor: originalAmountMinor, tags: originalTags, ...originalFields } = opened;
  const updates = changedFields(originalFields, parsed.data);
  const nextTags = data.tags === undefined ? undefined : normalizeTags(data.tags);
  const tagsChanged =
    nextTags !== undefined &&
    (originalTags === undefined ||
      nextTags.length !== originalTags.length ||
      nextTags.some((tag, i) => tag !== originalTags[i]));

  try {
    const user = await requireUser();
    const accessible = await findAccessibleTransaction(transactionId, user.id);
    if (!accessible) return { success: false, message: "Transaction not found", status: 404 };
    const { transaction } = accessible;
    if (transaction.type === "transfer") {
      return { success: false, message: "Use updateTransfer for transfers", status: 400 };
    }

    const [account, currencies, locale] = await Promise.all([
      getAccount(transaction.accountId),
      getCurrencies(),
      getLocale(),
    ]);
    const minorUnit = currencies.find((currency) => currency.code === account.currencyCode)?.minorUnit ?? 2;
    const amount = toPositiveMinorUnits(String(data.amount), minorUnit, locale);
    if (typeof amount === "string") {
      return { success: false, message: "Validation failed", errors: { amount: [amount] } };
    }
    const amountMinor = transaction.type === "expense" ? -amount : amount;
    const body = {
      ...updates,
      ...(amountMinor === originalAmountMinor ? {} : { amountMinor }),
      ...(tagsChanged ? { tags: nextTags } : {}),
    };
    if (Object.keys(body).length === 0) return { success: true, message: "No changes" };

    if (typeof body.categoryId === "string") {
      const category = await findCategoryTypes(body.categoryId);
      if (!category || !category.types.includes(transaction.type)) {
        return {
          success: false,
          message: "Invalid category for this transaction type",
          status: 400,
          errors: { categoryId: ["categoryInvalid"] },
        };
      }
    }

    await updateTransactionRow(transactionId, {
      ...(body.amountMinor === undefined ? {} : { amountMinor: body.amountMinor }),
      ...(body.description === undefined ? {} : { description: body.description || null }),
      ...(body.merchant === undefined ? {} : { merchant: body.merchant }),
      ...(body.bookedOn === undefined ? {} : { bookedOn: body.bookedOn }),
      ...(body.categoryId === undefined ? {} : { categoryId: body.categoryId }),
      ...(body.notes === undefined ? {} : { notes: body.notes }),
      ...(body.tags === undefined ? {} : { tags: body.tags }),
      updatedAt: new Date(),
    });
  } catch (error) {
    return serverActionFailure(error, "updateTransaction");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/planning");
  revalidatePath("/analytics");
  return { success: true, message: "Transaction updated" };
}

const UpdateTransferSchema = z.object({
  amount: z.string(),
  toAmount: z.string(),
  description: CreateTransactionSchema.shape.description,
  bookedOn: CreateTransactionSchema.shape.bookedOn,
  notes: CreateTransactionSchema.shape.notes,
});

export type UpdateTransferInput = Record<keyof z.input<typeof UpdateTransferSchema>, string> & {
  tags?: string;
};

/** Atomically edits a transfer's amount(s), date, description, notes, and tags across both legs. */
export async function updateTransfer(transactionId: string, data: UpdateTransferInput): Promise<ActionResponse> {
  if (!z.uuid().safeParse(transactionId).success) {
    return { success: false, message: "Transaction not found", status: 404 };
  }
  const parsed = UpdateTransferSchema.safeParse({
    amount: String(data.amount),
    toAmount: String(data.toAmount ?? ""),
    description: String(data.description),
    bookedOn: String(data.bookedOn),
    notes: String(data.notes),
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const [user, currencies, locale] = await Promise.all([requireUser(), getCurrencies(), getLocale()]);
    const accessible = await findAccessibleTransaction(transactionId, user.id);
    if (!accessible || accessible.transaction.type !== "transfer" || !accessible.transaction.transferGroupId) {
      return { success: false, message: "Transfer not found", status: 404 };
    }

    const legs = await findTransferLegs(accessible.transaction.transferGroupId, user.id);
    if (legs.length === 0) return { success: false, message: "Transfer not found", status: 404 };

    const sourceLeg = legs.find((leg) => leg.transaction.amountMinor < 0) ?? legs[0]!;
    const destLeg = legs.find((leg) => leg.transaction.id !== sourceLeg.transaction.id);
    const minorUnitOf = (code: string) => currencies.find((c) => c.code === code)?.minorUnit ?? 2;

    const errors: Record<string, string[]> = {};
    const primaryAmount = toPositiveMinorUnits(parsed.data.amount, minorUnitOf(sourceLeg.currencyCode), locale);
    if (typeof primaryAmount === "string") errors.amount = [primaryAmount];

    const crossCurrency = destLeg !== undefined && destLeg.currencyCode !== sourceLeg.currencyCode;
    const secondaryAmount =
      !destLeg
        ? primaryAmount
        : crossCurrency
          ? toPositiveMinorUnits(parsed.data.toAmount, minorUnitOf(destLeg.currencyCode), locale)
          : primaryAmount;
    if (crossCurrency && typeof secondaryAmount === "string") errors.toAmount = [secondaryAmount];

    if (Object.keys(errors).length > 0 || typeof primaryAmount === "string" || typeof secondaryAmount === "string") {
      return { success: false, message: "Validation failed", errors };
    }

    const legUpdates =
      destLeg === undefined
        ? [{ id: sourceLeg.transaction.id, amountMinor: sourceLeg.transaction.amountMinor < 0 ? -primaryAmount : primaryAmount }]
        : [
            { id: sourceLeg.transaction.id, amountMinor: -primaryAmount },
            { id: destLeg.transaction.id, amountMinor: secondaryAmount },
          ];

    await updateTransferLegs(legUpdates, {
      bookedOn: parsed.data.bookedOn,
      description: parsed.data.description || null,
      notes: parsed.data.notes || null,
      ...(data.tags === undefined ? {} : { tags: normalizeTags(data.tags) }),
    });
  } catch (error) {
    return serverActionFailure(error, "updateTransfer");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/planning");
  revalidatePath("/analytics");
  return { success: true, message: "Transfer updated" };
}

const CreateTransferSchema = z.object({
  toAccountId: z.uuid({ error: "toAccountInvalid" satisfies TransactionErrorCode }),
  description: CreateTransactionSchema.shape.description,
  bookedOn: CreateTransactionSchema.shape.bookedOn,
  notes: CreateTransactionSchema.shape.notes,
});

export type CreateTransferInput = Record<"amount" | "toAmount" | keyof z.input<typeof CreateTransferSchema>, string> & {
  tags?: string;
};

/** Moves money between any two active accessible accounts in one atomic statement. */
export async function createTransfer(fromAccountId: string, data: CreateTransferInput): Promise<ActionResponse> {
  if (!z.uuid().safeParse(fromAccountId).success) {
    return { success: false, message: "Account not found", status: 404 };
  }
  const parsed = CreateTransferSchema.safeParse({
    toAccountId: String(data.toAccountId),
    description: String(data.description),
    bookedOn: String(data.bookedOn),
    notes: String(data.notes),
  });
  const errors: Record<string, string[]> = parsed.success
    ? {}
    : (z.flattenError(parsed.error).fieldErrors as Record<string, string[]>);
  if (String(data.toAccountId) === fromAccountId) errors.toAccountId = ["toAccountInvalid"];

  try {
    const user = await requireUser();
    const [fromAccount, toAccount, currencies] = await Promise.all([
      getAccount(fromAccountId),
      parsed.success ? findAccessibleAccount(parsed.data.toAccountId, user.id) : undefined,
      getCurrencies(),
    ]);
    if (parsed.success && !toAccount) errors.toAccountId = ["toAccountInvalid"];
    const minorUnitOf = (currencyCode: string) => currencies.find((c) => c.code === currencyCode)?.minorUnit ?? 2;
    const locale = await getLocale();
    const fromAmount = toPositiveMinorUnits(String(data.amount), minorUnitOf(fromAccount.currencyCode), locale);
    if (typeof fromAmount === "string") errors.amount = [fromAmount];
    const sameCurrency = !toAccount || toAccount.currencyCode === fromAccount.currencyCode;
    const toAmount = sameCurrency
      ? fromAmount
      : toPositiveMinorUnits(String(data.toAmount), minorUnitOf(toAccount.currencyCode), locale);
    if (typeof toAmount === "string" && !sameCurrency) errors.toAmount = [toAmount];
    if (
      !parsed.success ||
      !toAccount ||
      Object.keys(errors).length > 0 ||
      typeof fromAmount === "string" ||
      typeof toAmount === "string"
    ) {
      return { success: false, message: "Validation failed", errors };
    }

    if (fromAccount.isArchived || toAccount.isArchived) {
      throw new AppError(409, "Account is archived. Restore it before making transfers.");
    }

    const { toAccountId, description, bookedOn, notes } = parsed.data;
    const transferGroupId = randomUUID();
    const shared = {
      createdById: user.id,
      type: "transfer" as const,
      transferGroupId,
      categoryId: null,
      description: description || null,
      notes: notes || null,
      merchant: null,
      tags: normalizeTags(data.tags),
      bookedOn,
    };

    await insertTransferLegs([
      { ...shared, accountId: fromAccountId, amountMinor: -fromAmount },
      { ...shared, accountId: toAccountId, amountMinor: toAmount },
    ]);
  } catch (error) {
    return serverActionFailure(error, "createTransfer");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/planning");
  return { success: true, message: "Transfer created" };
}

export async function deleteTransaction(transactionId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(transactionId).success) {
    return { success: false, message: "Invalid transaction id", status: 400 };
  }

  try {
    const user = await requireUser();
    const accessible = await findAccessibleTransaction(transactionId, user.id);
    if (accessible) {
      await deleteTransactionRow(accessible.transaction);
    }
  } catch (error) {
    return serverActionFailure(error, "deleteTransaction");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/planning");
  revalidatePath("/analytics");
  return { success: true, message: "Transaction deleted" };
}
