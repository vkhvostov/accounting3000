"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import type { CategorizationRule, RuleMatchField, RuleTransactionType } from "@/lib/import/types";
import { findCategoryById } from "@/lib/server/db/categories";
import {
  applyRulesToUncategorized,
  deleteCategorizationRuleById,
  insertCategorizationRule,
} from "@/lib/server/db/categorization-rules";
import type { ActionResponse } from "@/lib/types";

const createRuleSchema = z.object({
  pattern: z.string().trim().min(1).max(120),
  matchField: z.enum(["any", "merchant", "description"]).default("any"),
  transactionType: z.enum(["any", "expense", "income"]).default("any"),
  categoryId: z.uuid(),
  priority: z.number().int().min(-100).max(1000).default(0),
});

/** Creates a household-shared auto-categorization rule. */
export async function createCategorizationRuleAction(input: {
  pattern: string;
  matchField: RuleMatchField;
  transactionType: RuleTransactionType;
  categoryId: string;
  priority?: number;
}): Promise<ActionResponse & { rule?: CategorizationRule }> {
  const parsed = createRuleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, message: "Invalid rule fields", status: 400 };
  }

  let rule: CategorizationRule;
  try {
    const user = await requireUser();
    const category = await findCategoryById(parsed.data.categoryId);
    if (!category) {
      return { success: false, message: "Category not found", status: 404 };
    }
    if (
      parsed.data.transactionType !== "any" &&
      !category.types.includes(parsed.data.transactionType)
    ) {
      return { success: false, message: "Category does not allow this transaction type", status: 400 };
    }

    const row = await insertCategorizationRule({
      pattern: parsed.data.pattern,
      matchField: parsed.data.matchField,
      transactionType: parsed.data.transactionType,
      categoryId: category.id,
      priority: parsed.data.priority,
      createdById: user.id,
    });
    rule = {
      id: row.id,
      pattern: row.pattern,
      matchField: row.matchField as RuleMatchField,
      transactionType: row.transactionType as RuleTransactionType,
      categoryId: row.categoryId,
      priority: row.priority,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    return serverActionFailure(error, "createCategorizationRuleAction");
  }

  refresh();
  return { success: true, message: "Rule created", rule };
}

/** Deletes a household auto-categorization rule. */
export async function deleteCategorizationRuleAction(ruleId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(ruleId).success) {
    return { success: false, message: "Invalid rule ID", status: 400 };
  }

  try {
    await requireUser();
    const deleted = await deleteCategorizationRuleById(ruleId);
    if (!deleted) return { success: false, message: "Rule not found", status: 404 };
  } catch (error) {
    return serverActionFailure(error, "deleteCategorizationRuleAction");
  }

  refresh();
  return { success: true, message: "Rule deleted" };
}

/** Applies all household categorization rules to existing uncategorized transactions on accessible accounts. */
export async function applyCategorizationRulesAction(): Promise<ActionResponse & { updated?: number }> {
  let updated: number;
  try {
    const user = await requireUser();
    updated = await applyRulesToUncategorized(user.id);
  } catch (error) {
    return serverActionFailure(error, "applyCategorizationRulesAction");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/analytics");
  return { success: true, message: "Rules applied", updated };
}
