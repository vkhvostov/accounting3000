import { and, eq } from "drizzle-orm";

import { getDb } from "./client";
import { categories, type NewCategory } from "./schema";

export async function findOwnedCategory(categoryId: string, userId: string) {
  const [category] = await getDb()
    .select()
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
    .limit(1);

  return category;
}

export async function findCategoryByName(userId: string, name: string) {
  const [category] = await getDb()
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.userId, userId), eq(categories.name, name)))
    .limit(1);

  return category;
}

/** Lists the user's categories ordered by name. */
export async function listCategories(userId: string) {
  return getDb().select().from(categories).where(eq(categories.userId, userId)).orderBy(categories.name);
}

export async function insertCategory(values: NewCategory) {
  const [category] = await getDb().insert(categories).values(values).returning();
  return category;
}

export async function updateCategory(
  categoryId: string,
  updates: Partial<Pick<NewCategory, "name" | "icon" | "color" | "types">>,
) {
  const [category] = await getDb().update(categories).set(updates).where(eq(categories.id, categoryId)).returning();
  return category;
}

/** Deletes a category owned by the user; linked transactions keep existing with `categoryId = null`. */
export async function deleteOwnedCategory(categoryId: string, userId: string) {
  const [category] = await getDb()
    .delete(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
    .returning({ id: categories.id });

  return category !== undefined;
}
