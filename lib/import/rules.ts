import type { CategorizationRule, NormalizedImportRow } from "./types";

type CategoryCompatibility = {
  id: string;
  name: string;
  types: ("expense" | "income")[];
};

/**
 * Evaluates household auto-categorization rules against a transaction.
 * Higher `priority` wins; ties break by longest `pattern` so more specific matches take precedence.
 */
export function matchCategorizationRule(
  row: Pick<NormalizedImportRow, "type" | "merchant" | "description" | "notes">,
  rules: CategorizationRule[],
  categoriesById: Map<string, CategoryCompatibility>,
): CategoryCompatibility | null {
  if (rules.length === 0) return null;

  const merchantText = (row.merchant ?? "").toLowerCase();
  const descriptionText = (row.description ?? "").toLowerCase();
  const combinedText = `${merchantText} ${descriptionText} ${(row.notes ?? "").toLowerCase()}`;

  const ordered = rules.toSorted(
    (a, b) => b.priority - a.priority || b.pattern.length - a.pattern.length || a.pattern.localeCompare(b.pattern),
  );

  for (const rule of ordered) {
    if (rule.transactionType !== "any" && rule.transactionType !== row.type) continue;
    const category = categoriesById.get(rule.categoryId);
    if (!category || !category.types.includes(row.type)) continue;

    const needle = rule.pattern.trim().toLowerCase();
    if (!needle) continue;

    const haystack =
      rule.matchField === "merchant"
        ? merchantText
        : rule.matchField === "description"
          ? descriptionText
          : combinedText;

    if (haystack.includes(needle)) {
      return category;
    }
  }

  return null;
}
