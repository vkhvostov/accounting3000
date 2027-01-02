import { eq } from "drizzle-orm";

import { getDb } from "./client";
import { categoryBudgets, type CategoryBudgetRow } from "./schema";

export async function listCategoryBudgets(): Promise<CategoryBudgetRow[]> {
  return getDb().select().from(categoryBudgets);
}

export async function upsertCategoryBudget(
  categoryId: string,
  monthlyLimitMinor: number,
  userId: string,
): Promise<CategoryBudgetRow> {
  const now = new Date();
  const [row] = await getDb()
    .insert(categoryBudgets)
    .values({
      categoryId,
      monthlyLimitMinor,
      createdById: userId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: categoryBudgets.categoryId,
      set: {
        monthlyLimitMinor,
        updatedAt: now,
      },
    })
    .returning();
  return row!;
}

export async function deleteCategoryBudgetByCategoryId(categoryId: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(categoryBudgets)
    .where(eq(categoryBudgets.categoryId, categoryId))
    .returning({ id: categoryBudgets.id });
  return deleted.length > 0;
}
