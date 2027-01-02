import { eq, sql } from "drizzle-orm";

import { getDb } from "./client";
import { categories, type NewCategory } from "./schema";

/** Finds a shared household category by ID. */
export async function findCategoryById(categoryId: string) {
  const [category] = await getDb().select().from(categories).where(eq(categories.id, categoryId)).limit(1);
  return category;
}

/** Checks for a case-insensitive duplicate category name across the household. */
export async function findCategoryByName(name: string) {
  const [category] = await getDb()
    .select({ id: categories.id })
    .from(categories)
    .where(eq(sql`lower(${categories.name})`, name.toLowerCase()))
    .limit(1);

  return category;
}

/** Lists all household categories ordered by name. */
export async function listCategories() {
  return getDb().select().from(categories).orderBy(categories.name);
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

/** Deletes a household category; linked transactions keep existing with `categoryId = null`. */
export async function deleteCategoryById(categoryId: string) {
  const [category] = await getDb()
    .delete(categories)
    .where(eq(categories.id, categoryId))
    .returning({ id: categories.id });

  return category !== undefined;
}
