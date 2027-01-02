import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTimeZone, getTranslations } from "next-intl/server";
import Link from "next/link";

import { BudgetsPanel, type BudgetProgressRow } from "@/components/planning/budgets-panel";
import { RecurringPanel } from "@/components/planning/recurring-panel";
import { convertMinorToBase } from "@/lib/currency-math";
import {
  getAccounts,
  getCategories,
  getCategoryBudgets,
  getCurrencies,
  getHouseholdExchangeRates,
  getRecurringTransactions,
  getTransactionSummary,
} from "@/lib/dal";
import { currentMonth, monthRange } from "@/lib/dashboard";

const MONTH_PARAM_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function shiftMonth(monthIso: string, delta: number): string {
  const [year, month] = monthIso.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("planning") };
}

/** Unified Budgets & Recurring Payments page for household monthly planning. */
export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const [t, format, locale, timeZone, accounts, categories, budgets, schedules, currencies, fx] = await Promise.all([
    getTranslations("planning"),
    getFormatter(),
    getLocale(),
    getTimeZone(),
    getAccounts(),
    getCategories(),
    getCategoryBudgets(),
    getRecurringTransactions(),
    getCurrencies(),
    getHouseholdExchangeRates(),
  ]);

  const rawMonth = typeof params.month === "string" ? params.month : "";
  const nowMonth = currentMonth(timeZone);
  const [year, month] = MONTH_PARAM_PATTERN.test(rawMonth)
    ? (rawMonth.split("-").map(Number) as [number, number])
    : [nowMonth.year, nowMonth.month];
  const activeMonth = `${year}-${String(month).padStart(2, "0")}`;
  const range = monthRange(year, month);
  const summaryRows = await getTransactionSummary({ from: range.from, to: range.to });

  const minorUnitsMap = new Map(currencies.map((c) => [c.code, c.minorUnit]));
  const minorUnitsRecord = Object.fromEntries(minorUnitsMap);
  const baseCurrency = fx.baseCurrencyCode;
  const baseMinorUnit = minorUnitsMap.get(baseCurrency) ?? 2;

  // Aggregate monthly expenses per category converted into household base currency.
  const spentByCategoryId = new Map<string, number>();
  for (const row of summaryRows) {
    if (row.type !== "expense" || !row.categoryId) continue;
    const sourceCurrency = row.currencyCode ?? baseCurrency;
    const converted = convertMinorToBase(
      Math.abs(row.totalMinor),
      sourceCurrency,
      minorUnitsMap.get(sourceCurrency) ?? 2,
      baseCurrency,
      baseMinorUnit,
      fx.rates,
    );
    if (converted === null) continue;
    spentByCategoryId.set(row.categoryId, (spentByCategoryId.get(row.categoryId) ?? 0) + converted);
  }

  const byName = new Intl.Collator(locale).compare;
  const sortedCategories = categories.toSorted((a, b) => byName(a.name, b.name));
  const categoriesById = new Map(sortedCategories.map((c) => [c.id, c]));
  const expenseCategories = sortedCategories.filter((c) => c.types.includes("expense"));

  const budgetRows: BudgetProgressRow[] = budgets
    .flatMap((budget) => {
      const category = categoriesById.get(budget.categoryId);
      if (!category) return [];
      return [{ budget, category, spentMinor: spentByCategoryId.get(category.id) ?? 0 }];
    })
    .sort((a, b) => b.spentMinor / b.budget.monthlyLimitMinor - a.spentMinor / a.budget.monthlyLimitMinor);

  const monthLabel = format.dateTime(new Date(`${activeMonth}-01T00:00:00Z`), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
    calendar: "gregory",
  });
  const prevMonth = shiftMonth(activeMonth, -1);
  const nextMonth = shiftMonth(activeMonth, 1);
  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-title">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        <nav aria-label={t("monthNavigation")} className="flex items-center gap-1 rounded-[10px] border border-border bg-card p-1">
          <Link
            href={`/planning?month=${prevMonth}`}
            aria-label={t("previousMonth")}
            className="flex size-8 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-ring"
          >
            <ChevronLeft size={16} aria-hidden />
          </Link>
          <span className="min-w-32 px-2 text-center text-sm font-semibold capitalize">{monthLabel}</span>
          <Link
            href={`/planning?month=${nextMonth}`}
            aria-label={t("nextMonth")}
            className="flex size-8 items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-ring"
          >
            <ChevronRight size={16} aria-hidden />
          </Link>
        </nav>
      </div>

      <BudgetsPanel
        rows={budgetRows}
        expenseCategories={expenseCategories}
        baseCurrencyCode={baseCurrency}
        baseMinorUnit={baseMinorUnit}
        monthLabel={monthLabel}
      />

      <RecurringPanel
        schedules={schedules}
        accounts={accounts}
        categories={sortedCategories}
        minorUnits={minorUnitsRecord}
        todayIso={todayIso}
      />
    </div>
  );
}
