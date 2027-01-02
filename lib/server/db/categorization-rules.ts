import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";

import { accessibleAccountCondition } from "./accounts";
import { getDb } from "./client";
import {
  accounts,
  categories,
  categorizationRules,
  transactions,
  type CategorizationRuleRow,
  type NewCategorizationRule,
} from "./schema";
import { matchCategorizationRule } from "../../import/rules";
import type { CategorizationRule, RuleMatchField, RuleTransactionType } from "../../import/types";

export async function listCategorizationRules(): Promise<CategorizationRuleRow[]> {
  return getDb()
    .select()
    .from(categorizationRules)
    .orderBy(desc(categorizationRules.priority), desc(sql`length(${categorizationRules.pattern})`), categorizationRules.createdAt);
}

export async function insertCategorizationRule(values: NewCategorizationRule): Promise<CategorizationRuleRow> {
  const [row] = await getDb().insert(categorizationRules).values(values).returning();
  return row!;
}

export async function deleteCategorizationRuleById(ruleId: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(categorizationRules)
    .where(eq(categorizationRules.id, ruleId))
    .returning({ id: categorizationRules.id });
  return deleted.length > 0;
}

/** Applies all household categorization rules to existing uncategorized non-transfer transactions on accessible accounts. */
export async function applyRulesToUncategorized(userId: string): Promise<number> {
  const db = getDb();
  const [ruleRows, categoryRows, uncategorized] = await Promise.all([
    listCategorizationRules(),
    db.select({ id: categories.id, name: categories.name, types: categories.types }).from(categories),
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        merchant: transactions.merchant,
        description: transactions.description,
        notes: transactions.notes,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(
        and(
          accessibleAccountCondition(userId),
          isNull(transactions.categoryId),
          ne(transactions.type, "transfer"),
        ),
      ),
  ]);

  if (ruleRows.length === 0 || uncategorized.length === 0) return 0;

  const rules: CategorizationRule[] = ruleRows.map((row) => ({
    id: row.id,
    pattern: row.pattern,
    matchField: row.matchField as RuleMatchField,
    transactionType: row.transactionType as RuleTransactionType,
    categoryId: row.categoryId,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
  }));
  const categoriesById = new Map(
    categoryRows.map((cat) => [cat.id, { id: cat.id, name: cat.name, types: cat.types as ("expense" | "income")[] }]),
  );

  // ponytail: updates matched rows inside one transaction; batch with CASE WHEN if family ledger exceeds tens of thousands of uncategorized rows.
  const updates: { id: string; categoryId: string }[] = [];
  for (const tx of uncategorized) {
    if (tx.type !== "expense" && tx.type !== "income") continue;
    const match = matchCategorizationRule(
      { type: tx.type, merchant: tx.merchant, description: tx.description, notes: tx.notes },
      rules,
      categoriesById,
    );
    if (match) {
      updates.push({ id: tx.id, categoryId: match.id });
    }
  }

  if (updates.length === 0) return 0;
  const now = new Date();
  await db.transaction(async (trx) => {
    for (const item of updates) {
      await trx
        .update(transactions)
        .set({ categoryId: item.categoryId, updatedAt: now })
        .where(eq(transactions.id, item.id));
    }
  });
  return updates.length;
}
