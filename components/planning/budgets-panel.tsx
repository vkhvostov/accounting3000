"use client";

import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { CategoryIcon } from "@/components/categories/category-icon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/icon-button";
import { deleteBudgetAction, upsertBudgetAction } from "@/lib/actions/planning";
import { formatAmount } from "@/lib/format";
import { budgetProgressPercent } from "@/lib/planning";
import type { Category, CategoryBudget } from "@/lib/types";
import { HEX_COLOR_PATTERN, readableOn, toPositiveMinorUnits } from "@/lib/validation";

export type BudgetProgressRow = {
  budget: CategoryBudget;
  category: Category;
  spentMinor: number;
};

/** Interactive household monthly budgets list + add/update form (denominated in household base currency). */
export function BudgetsPanel({
  rows,
  expenseCategories,
  baseCurrencyCode,
  baseMinorUnit,
  monthLabel,
}: {
  rows: BudgetProgressRow[];
  expenseCategories: Category[];
  baseCurrencyCode: string;
  baseMinorUnit: number;
  monthLabel: string;
}) {
  const t = useTranslations("planning.budgets");
  const locale = useLocale();
  const [selectedCategoryId, setSelectedCategoryId] = useState(
    expenseCategories.find((c) => !rows.some((r) => r.category.id === c.id))?.id ?? expenseCategories[0]?.id ?? "",
  );
  const [limitInput, setLimitInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const totalLimitMinor = rows.reduce((sum, row) => sum + row.budget.monthlyLimitMinor, 0);
  const totalSpentMinor = rows.reduce((sum, row) => sum + row.spentMinor, 0);
  const totalPercent = budgetProgressPercent(totalSpentMinor, totalLimitMinor);

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedCategoryId) return;
    setError(null);
    const parsed = toPositiveMinorUnits(limitInput, baseMinorUnit, locale);
    if (typeof parsed === "string") {
      setError(t("invalidLimit"));
      return;
    }
    startTransition(async () => {
      const result = await upsertBudgetAction({
        categoryId: selectedCategoryId,
        monthlyLimitMinor: parsed,
      });
      if (!result.success) {
        setError(result.message);
        return;
      }
      setLimitInput("");
    });
  }

  function handleDelete(categoryId: string) {
    setError(null);
    startTransition(async () => {
      const result = await deleteBudgetAction(categoryId);
      if (!result.success) setError(result.message);
    });
  }

  const fmt = (minor: number) => formatAmount(minor, baseCurrencyCode, baseMinorUnit, locale);

  return (
    <Card as="section" className="p-4 sm:p-[22px]">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-bold">{t("title")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("subtitle", { month: monthLabel, currency: baseCurrencyCode })}
          </p>
        </div>
        {rows.length > 0 && (
          <div className="text-end text-xs">
            <span className="font-semibold text-foreground">{fmt(totalSpentMinor)}</span>
            <span className="text-muted-foreground"> / {fmt(totalLimitMinor)}</span>
            <span
              className={`ms-2 font-bold ${
                totalPercent >= 100
                  ? "text-destructive"
                  : totalPercent >= 80
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-success"
              }`}
            >
              {totalPercent}%
            </span>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="mb-4 rounded-xl bg-muted/60 px-4 py-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <ul className="mb-5 space-y-3.5">
          {rows.map(({ budget, category, spentMinor }) => {
            const pct = budgetProgressPercent(spentMinor, budget.monthlyLimitMinor);
            const remainingMinor = budget.monthlyLimitMinor - spentMinor;
            const color = HEX_COLOR_PATTERN.test(category.color) ? category.color : undefined;
            const barColorClass =
              pct >= 100
                ? "bg-destructive"
                : pct >= 80
                  ? "bg-amber-500"
                  : "bg-success";

            return (
              <li key={budget.id} className="rounded-xl bg-muted/50 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden
                      className="flex size-8 shrink-0 items-center justify-center rounded-[9px] ring-1 ring-foreground/15 ring-inset"
                      style={color ? { backgroundColor: color, color: readableOn(color) } : undefined}
                    >
                      <CategoryIcon icon={category.icon} size={15} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">
                        <bdi>{category.name}</bdi>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {remainingMinor >= 0
                          ? t("remaining", { amount: fmt(remainingMinor) })
                          : t("overBy", { amount: fmt(Math.abs(remainingMinor)) })}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-end text-xs">
                      <div className="font-semibold text-foreground">{fmt(spentMinor)}</div>
                      <div className="text-muted-foreground">/ {fmt(budget.monthlyLimitMinor)}</div>
                    </div>
                    <IconButton
                      label={t("remove", { category: category.name })}
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => handleDelete(category.id)}
                    >
                      <Trash2 size={14} aria-hidden />
                    </IconButton>
                  </div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                  <div
                    className={`h-full rounded-full transition-all ${barColorClass}`}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {expenseCategories.length > 0 && (
        <form onSubmit={handleSave} className="grid gap-2.5 border-t border-border pt-4 sm:grid-cols-12">
          <label className="block text-xs font-medium sm:col-span-6">
            {t("form.category")}
            <select
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              disabled={pending}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
            >
              {expenseCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium sm:col-span-4">
            {t("form.limit", { currency: baseCurrencyCode })}
            <input
              type="text"
              inputMode="decimal"
              required
              placeholder="500.00"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              disabled={pending}
              className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
            />
          </label>
          <div className="flex items-end sm:col-span-2">
            <Button type="submit" disabled={pending || !limitInput.trim()} className="w-full">
              <Plus size={15} aria-hidden />
              {t("form.save")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-[9px] border border-destructive/40 bg-danger-bg px-3 py-2 text-xs font-semibold text-destructive">
          {error}
        </p>
      )}
    </Card>
  );
}
