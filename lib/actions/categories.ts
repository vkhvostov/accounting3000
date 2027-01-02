"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { isCategoryIconKey } from "@/components/categories/category-icon";
import { pgErrorCode, serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import {
  deleteOwnedCategory,
  findCategoryByName,
  findOwnedCategory,
  insertCategory,
  updateCategory as updateCategoryRow,
} from "@/lib/server/db/categories";
import { countTransactionsByCategory } from "@/lib/server/db/transactions";
import type { ActionResponse } from "@/lib/types";
import {
  CATEGORY_TYPES,
  HEX_COLOR_PATTERN,
  MAX_CATEGORY_NAME_LENGTH,
  changedCategoryFields,
  type CategoryErrorCode,
  type EditableCategoryFields,
} from "@/lib/validation";

const categoryIdSchema = z.uuid();

const CreateCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "nameRequired" satisfies CategoryErrorCode })
    .max(MAX_CATEGORY_NAME_LENGTH, { error: "nameTooLong" satisfies CategoryErrorCode }),
  icon: z.string().refine(isCategoryIconKey, { error: "iconInvalid" satisfies CategoryErrorCode }),
  color: z
    .string()
    .trim()
    .regex(HEX_COLOR_PATTERN, { error: "colorInvalid" satisfies CategoryErrorCode }),
  types: z
    .array(z.enum(CATEGORY_TYPES, { error: "typesInvalid" satisfies CategoryErrorCode }), {
      error: "typesInvalid" satisfies CategoryErrorCode,
    })
    .min(1, { error: "typesInvalid" satisfies CategoryErrorCode }),
});

export type CreateCategoryInput = Record<"name" | "icon" | "color", string> & { types: string[] };

/** Validates input, creates the category in PostgreSQL, and refreshes the page. */
export async function createCategory(data: CreateCategoryInput): Promise<ActionResponse> {
  const parsed = CreateCategorySchema.safeParse({
    name: String(data.name),
    icon: String(data.icon),
    color: String(data.color),
    types: Array.isArray(data.types) ? data.types.map(String) : [],
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const user = await requireUser();
    const types = [...new Set(parsed.data.types)];
    const existing = await findCategoryByName(user.id, parsed.data.name);
    if (existing) {
      return {
        success: false,
        message: "Category name already exists",
        status: 409,
        errors: { name: ["nameTaken"] },
      };
    }
    await insertCategory({
      userId: user.id,
      name: parsed.data.name,
      icon: parsed.data.icon,
      color: parsed.data.color,
      types,
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return {
        success: false,
        message: "Category name already exists",
        status: 409,
        errors: { name: ["nameTaken"] },
      };
    }
    return serverActionFailure(error, "createCategory");
  }

  refresh();
  return { success: true, message: "Category created" };
}

/** Validates the edit form and persists only changed fields on an owned category. */
export async function updateCategory(
  categoryId: string,
  opened: EditableCategoryFields,
  data: CreateCategoryInput,
): Promise<ActionResponse> {
  if (!categoryIdSchema.safeParse(categoryId).success) {
    return { success: false, message: "Category not found", status: 404 };
  }
  const parsed = CreateCategorySchema.safeParse({
    name: String(data.name),
    icon: String(data.icon),
    color: String(data.color),
    types: Array.isArray(data.types) ? data.types.map(String) : [],
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  const updates = changedCategoryFields(opened, {
    ...parsed.data,
    types: [...new Set(parsed.data.types)],
  });
  if (Object.keys(updates).length === 0) return { success: true, message: "No changes" };

  try {
    const user = await requireUser();
    const existing = await findOwnedCategory(categoryId, user.id);
    if (!existing) return { success: false, message: "Category not found", status: 404 };
    if (updates.name !== undefined && updates.name !== existing.name) {
      const duplicate = await findCategoryByName(user.id, updates.name);
      if (duplicate) {
        return {
          success: false,
          message: "Category name already exists",
          status: 409,
          errors: { name: ["nameTaken"] },
        };
      }
    }
    await updateCategoryRow(categoryId, updates);
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return {
        success: false,
        message: "Category name already exists",
        status: 409,
        errors: { name: ["nameTaken"] },
      };
    }
    return serverActionFailure(error, "updateCategory");
  }

  refresh();
  return { success: true, message: "Category updated" };
}

/** How many transactions use the category, for the delete confirmation warning. */
export async function countCategoryTransactions(categoryId: string): Promise<number | null> {
  if (!categoryIdSchema.safeParse(categoryId).success) return null;
  try {
    const user = await requireUser();
    return await countTransactionsByCategory(categoryId, user.id);
  } catch (error) {
    console.error("countCategoryTransactions: failed:", error);
    return null;
  }
}

/** Permanently deletes an owned category; linked transactions keep existing with `categoryId = null`. */
export async function deleteCategory(categoryId: string): Promise<ActionResponse> {
  if (!categoryIdSchema.safeParse(categoryId).success) {
    return { success: false, message: "Category not found", status: 404 };
  }
  try {
    const user = await requireUser();
    const deleted = await deleteOwnedCategory(categoryId, user.id);
    if (!deleted) return { success: false, message: "Category not found", status: 404 };
  } catch (error) {
    return serverActionFailure(error, "deleteCategory");
  }

  refresh();
  return { success: true, message: "Category deleted" };
}
