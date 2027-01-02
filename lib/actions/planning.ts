"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import { normalizeTags, RECURRING_CADENCES, type RecurringCadence } from "@/lib/planning";
import { findAccessibleAccount } from "@/lib/server/db/accounts";
import { deleteCategoryBudgetByCategoryId, upsertCategoryBudget } from "@/lib/server/db/budgets";
import { findCategoryById } from "@/lib/server/db/categories";
import {
  deleteRecurringById,
  findAccessibleRecurring,
  insertRecurringTransaction,
  runRecurringOccurrence,
  updateRecurringActive,
} from "@/lib/server/db/recurring";
import { isDateOnly, TEXT_LIMITS } from "@/lib/server/validation";
import type { ActionResponse, CategoryBudget, RecurringTransaction } from "@/lib/types";

function revalidatePlanningViews() {
  refresh();
  revalidatePath("/planning");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/analytics");
}

/** Creates or updates a monthly household spending limit (in household base currency minor units) for one category. */
export async function upsertBudgetAction(input: {
  categoryId: string;
  monthlyLimitMinor: number;
}): Promise<ActionResponse & { budget?: CategoryBudget }> {
  const parsed = z
    .object({
      categoryId: z.uuid(),
      monthlyLimitMinor: z.number().int().refine((v) => Number.isSafeInteger(v) && v > 0),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { success: false, message: "Invalid budget limit", status: 400 };
  }

  let budget: CategoryBudget;
  try {
    const user = await requireUser();
    const category = await findCategoryById(parsed.data.categoryId);
    if (!category || !category.types.includes("expense")) {
      return { success: false, message: "Expense category not found", status: 404 };
    }
    const row = await upsertCategoryBudget(category.id, parsed.data.monthlyLimitMinor, user.id);
    budget = {
      id: row.id,
      categoryId: row.categoryId,
      monthlyLimitMinor: row.monthlyLimitMinor,
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    return serverActionFailure(error, "upsertBudgetAction");
  }

  revalidatePlanningViews();
  return { success: true, message: "Budget saved", budget };
}

/** Removes a monthly budget limit from a category. */
export async function deleteBudgetAction(categoryId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(categoryId).success) {
    return { success: false, message: "Invalid category ID", status: 400 };
  }

  try {
    await requireUser();
    await deleteCategoryBudgetByCategoryId(categoryId);
  } catch (error) {
    return serverActionFailure(error, "deleteBudgetAction");
  }

  revalidatePlanningViews();
  return { success: true, message: "Budget removed" };
}

const createRecurringSchema = z.object({
  accountId: z.uuid(),
  toAccountId: z.uuid().nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  type: z.enum(["expense", "income", "transfer"]),
  amountMinor: z.number().int().refine((v) => Number.isSafeInteger(v) && v > 0),
  description: z.string().trim().min(1).max(TEXT_LIMITS.description),
  merchant: z.string().trim().max(TEXT_LIMITS.merchant).nullable().optional(),
  notes: z.string().trim().max(TEXT_LIMITS.notes).nullable().optional(),
  tags: z.array(z.string()).optional(),
  cadence: z.enum(RECURRING_CADENCES),
  nextRunOn: z.string().refine((v) => isDateOnly(v)),
  autoPost: z.boolean().default(false),
});

/** Creates a recurring/planned household expense, income, or transfer schedule. */
export async function createRecurringAction(input: {
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  type: "expense" | "income" | "transfer";
  amountMinor: number;
  description: string;
  merchant?: string | null;
  notes?: string | null;
  tags?: string[];
  cadence: RecurringCadence;
  nextRunOn: string;
  autoPost?: boolean;
}): Promise<ActionResponse & { recurring?: RecurringTransaction }> {
  const parsed = createRecurringSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: "Invalid recurring payment details", status: 400 };
  }
  const data = parsed.data;
  if (data.type === "transfer" && (!data.toAccountId || data.toAccountId === data.accountId)) {
    return { success: false, message: "Choose a different destination account for a recurring transfer", status: 400 };
  }

  let recurring: RecurringTransaction;
  try {
    const user = await requireUser();
    const account = await findAccessibleAccount(data.accountId, user.id);
    if (!account || account.isArchived) {
      return { success: false, message: "Account not available", status: 404 };
    }

    let toAccountId: string | null = null;
    let categoryId: string | null = null;
    if (data.type === "transfer") {
      const dest = await findAccessibleAccount(data.toAccountId!, user.id);
      if (!dest || dest.isArchived) {
        return { success: false, message: "Destination account not available", status: 404 };
      }
      if (dest.currencyCode !== account.currencyCode) {
        return { success: false, message: "Recurring transfers require accounts in the same currency", status: 400 };
      }
      toAccountId = dest.id;
    } else if (data.categoryId) {
      const category = await findCategoryById(data.categoryId);
      if (!category || !category.types.includes(data.type)) {
        return { success: false, message: "Invalid category for this transaction type", status: 400 };
      }
      categoryId = category.id;
    }

    const row = await insertRecurringTransaction({
      accountId: account.id,
      toAccountId,
      categoryId,
      createdById: user.id,
      type: data.type,
      amountMinor: data.amountMinor,
      description: data.description,
      merchant: data.merchant || null,
      notes: data.notes || null,
      tags: normalizeTags(data.tags),
      cadence: data.cadence,
      nextRunOn: data.nextRunOn,
      autoPost: data.autoPost,
      isActive: true,
    });
    recurring = {
      id: row.id,
      accountId: row.accountId,
      toAccountId: row.toAccountId,
      categoryId: row.categoryId,
      type: row.type as RecurringTransaction["type"],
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
    };
  } catch (error) {
    return serverActionFailure(error, "createRecurringAction");
  }

  revalidatePlanningViews();
  return { success: true, message: "Recurring payment added", recurring };
}

/** Posts or skips the next due occurrence of a recurring payment and advances `nextRunOn`. */
export async function runRecurringAction(
  recurringId: string,
  mode: "post" | "skip",
): Promise<ActionResponse & { nextRunOn?: string; posted?: boolean }> {
  if (!z.uuid().safeParse(recurringId).success || (mode !== "post" && mode !== "skip")) {
    return { success: false, message: "Invalid request", status: 400 };
  }

  let outcome: { nextRunOn: string; posted: boolean };
  try {
    const user = await requireUser();
    const result = await runRecurringOccurrence(recurringId, user.id, mode);
    if ("error" in result) {
      return { success: false, message: result.error, status: result.status };
    }
    outcome = result;
  } catch (error) {
    return serverActionFailure(error, "runRecurringAction");
  }

  revalidatePlanningViews();
  return {
    success: true,
    message: mode === "post" ? "Payment recorded" : "Occurrence skipped",
    ...outcome,
  };
}

/** Pauses or resumes a recurring schedule. */
export async function toggleRecurringActiveAction(
  recurringId: string,
  isActive: boolean,
): Promise<ActionResponse> {
  if (!z.uuid().safeParse(recurringId).success) {
    return { success: false, message: "Invalid schedule ID", status: 400 };
  }

  try {
    const user = await requireUser();
    const existing = await findAccessibleRecurring(recurringId, user.id);
    if (!existing) return { success: false, message: "Scheduled transaction not found", status: 404 };
    await updateRecurringActive(existing.id, isActive);
  } catch (error) {
    return serverActionFailure(error, "toggleRecurringActiveAction");
  }

  revalidatePlanningViews();
  return { success: true, message: isActive ? "Schedule resumed" : "Schedule paused" };
}

/** Permanently deletes a recurring schedule (already-posted transactions remain untouched). */
export async function deleteRecurringAction(recurringId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(recurringId).success) {
    return { success: false, message: "Invalid schedule ID", status: 400 };
  }

  try {
    const user = await requireUser();
    const existing = await findAccessibleRecurring(recurringId, user.id);
    if (!existing) return { success: false, message: "Scheduled transaction not found", status: 404 };
    await deleteRecurringById(existing.id);
  } catch (error) {
    return serverActionFailure(error, "deleteRecurringAction");
  }

  revalidatePlanningViews();
  return { success: true, message: "Schedule deleted" };
}
