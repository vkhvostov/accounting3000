"use client";

import { Plus, Sparkles, Trash2, Wand2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { CategoryIcon } from "@/components/categories/category-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/icon-button";
import {
  applyCategorizationRulesAction,
  createCategorizationRuleAction,
  deleteCategorizationRuleAction,
} from "@/lib/actions/categorization-rules";
import type { CategorizationRule, RuleMatchField, RuleTransactionType } from "@/lib/import/types";
import type { Category } from "@/lib/types";
import { HEX_COLOR_PATTERN, readableOn } from "@/lib/validation";

/**
 * Household auto-categorization rules section displayed on the Categories page.
 * Rules run automatically during import preview and can be applied on demand to existing uncategorized transactions.
 */
export function CategorizationRulesSection({
  categories,
  rules: initialRules,
}: {
  categories: Category[];
  rules: CategorizationRule[];
}) {
  const t = useTranslations("categorizationRules");
  const [rules, setRules] = useState<CategorizationRule[]>(initialRules);
  const [pattern, setPattern] = useState("");
  const [matchField, setMatchField] = useState<RuleMatchField>("any");
  const [transactionType, setTransactionType] = useState<RuleTransactionType>("any");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [priority, setPriority] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const categoriesById = new Map(categories.map((cat) => [cat.id, cat]));
  const compatibleCategories =
    transactionType === "any"
      ? categories
      : categories.filter((cat) => cat.types.includes(transactionType));

  const effectiveCategoryId = compatibleCategories.some((cat) => cat.id === categoryId)
    ? categoryId
    : (compatibleCategories[0]?.id ?? "");

  function handleCreateRule(event: React.FormEvent) {
    event.preventDefault();
    if (!pattern.trim() || !effectiveCategoryId) return;
    setError(null);
    setStatusMessage(null);
    const parsedPriority = Number.parseInt(priority, 10);

    startTransition(async () => {
      const result = await createCategorizationRuleAction({
        pattern: pattern.trim(),
        matchField,
        transactionType,
        categoryId: effectiveCategoryId,
        priority: Number.isFinite(parsedPriority) ? parsedPriority : 0,
      });
      if (!result.success || !result.rule) {
        setError(result.message);
        return;
      }
      setRules((prev) =>
        [result.rule!, ...prev].sort(
          (a, b) => b.priority - a.priority || b.pattern.length - a.pattern.length,
        ),
      );
      setPattern("");
      setPriority("0");
      setStatusMessage(t("created"));
    });
  }

  function handleDeleteRule(ruleId: string) {
    setError(null);
    setStatusMessage(null);
    startTransition(async () => {
      const result = await deleteCategorizationRuleAction(ruleId);
      if (!result.success) {
        setError(result.message);
        return;
      }
      setRules((prev) => prev.filter((rule) => rule.id !== ruleId));
    });
  }

  function handleApplyAll() {
    setError(null);
    setStatusMessage(null);
    startTransition(async () => {
      const result = await applyCategorizationRulesAction();
      if (!result.success) {
        setError(result.message);
        return;
      }
      const updated = result.updated ?? 0;
      setStatusMessage(updated > 0 ? t("applied", { count: updated }) : t("appliedNone"));
    });
  }

  return (
    <Card as="section" className="mt-6 p-4 sm:p-[22px]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Sparkles size={17} aria-hidden className="text-primary" />
            {t("title")}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">{t("subtitle")}</p>
        </div>
        {rules.length > 0 && (
          <Button type="button" variant="outline" disabled={pending} onClick={handleApplyAll}>
            <Wand2 size={15} aria-hidden />
            {t("applyButton")}
          </Button>
        )}
      </div>

      {categories.length > 0 && (
        <form onSubmit={handleCreateRule} className="mb-5 grid gap-2.5 rounded-xl bg-muted/60 p-3.5 sm:grid-cols-12">
          <label className="block text-xs font-medium sm:col-span-4">
            {t("form.pattern")}
            <input
              type="text"
              required
              maxLength={120}
              placeholder={t("form.patternPlaceholder")}
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              disabled={pending}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-medium sm:col-span-2">
            {t("form.matchField")}
            <select
              value={matchField}
              onChange={(e) => setMatchField(e.target.value as RuleMatchField)}
              disabled={pending}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2 py-2 text-sm"
            >
              <option value="any">{t("fields.any")}</option>
              <option value="merchant">{t("fields.merchant")}</option>
              <option value="description">{t("fields.description")}</option>
            </select>
          </label>
          <label className="block text-xs font-medium sm:col-span-2">
            {t("form.type")}
            <select
              value={transactionType}
              onChange={(e) => setTransactionType(e.target.value as RuleTransactionType)}
              disabled={pending}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2 py-2 text-sm"
            >
              <option value="any">{t("types.any")}</option>
              <option value="expense">{t("types.expense")}</option>
              <option value="income">{t("types.income")}</option>
            </select>
          </label>
          <label className="block text-xs font-medium sm:col-span-3">
            {t("form.category")}
            <select
              value={effectiveCategoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              disabled={pending || compatibleCategories.length === 0}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2 py-2 text-sm"
            >
              {compatibleCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end sm:col-span-1">
            <Button
              type="submit"
              disabled={pending || !pattern.trim() || !effectiveCategoryId}
              className="w-full"
              aria-label={t("form.add")}
            >
              <Plus size={16} aria-hidden />
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-[9px] border border-destructive/40 bg-danger-bg px-3 py-2 text-xs font-semibold text-destructive">
          {error}
        </p>
      )}
      {statusMessage && (
        <p role="status" className="mb-3 rounded-[9px] border border-success/40 bg-success-bg px-3 py-2 text-xs font-medium text-success">
          {statusMessage}
        </p>
      )}

      {rules.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rules.map((rule) => {
            const category = categoriesById.get(rule.categoryId);
            const color = category && HEX_COLOR_PATTERN.test(category.color) ? category.color : undefined;
            return (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code className="rounded bg-muted px-2 py-0.5 text-xs font-semibold text-foreground">
                    {rule.pattern}
                  </code>
                  <span className="text-xs text-muted-foreground">
                    {t(`fields.${rule.matchField}`)}
                  </span>
                  {rule.transactionType !== "any" && (
                    <Badge>{t(`types.${rule.transactionType}`)}</Badge>
                  )}
                  <span className="text-muted-foreground">→</span>
                  {category && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted pe-2.5 text-xs font-semibold">
                      <span
                        aria-hidden
                        className="flex size-5 items-center justify-center rounded-full"
                        style={color ? { backgroundColor: color, color: readableOn(color) } : undefined}
                      >
                        <CategoryIcon icon={category.icon} size={11} />
                      </span>
                      <bdi>{category.name}</bdi>
                    </span>
                  )}
                </div>
                <IconButton
                  label={t("delete", { pattern: rule.pattern })}
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => handleDeleteRule(rule.id)}
                >
                  <Trash2 size={14} aria-hidden />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
