import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  CreditCard,
  HandCoins,
  Home,
  PiggyBank,
  TrendingDown,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { getFormatter, getLocale, getTimeZone, getTranslations } from "next-intl/server";
import Link from "next/link";

import { Avatar } from "@/components/app-shell/app-shell";
import { CategoryIcon, categoryTileStyle } from "@/components/categories/category-icon";
import { AccountSwitcher } from "@/components/transactions/account-switcher";
import { Badge, badgeToneClassName, type BadgeTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { convertMinorToBase, sumConvertedMinor } from "@/lib/currency-math";
import {
  getAccount,
  getAccountBalance,
  getAccounts,
  getCategories,
  getCategoryBudgets,
  getCurrencies,
  getCurrentUser,
  getHouseholdExchangeRates,
  getHouseholdMemberCount,
  getRecurringTransactions,
  getTransactionPage,
  getTransactionSummary,
  notFoundOnMissingResource,
} from "@/lib/dal";
import { currentMonth, monthRange, netChange, summarizeMonth } from "@/lib/dashboard";
import { formatAmount, transactionLabel } from "@/lib/format";
import { budgetProgressPercent } from "@/lib/planning";
import type { Account, Category, Transaction, TransactionSummaryRow } from "@/lib/types";
import type { AccountType } from "@/lib/validation";

const LATEST_TRANSACTIONS_LIMIT = 8;

const NET_HEADING_ID = "net-balance-heading";
const INCOME_EXPENSE_HEADING_ID = "income-expense-heading";
const ACCOUNTS_HEADING_ID = "dashboard-accounts-heading";
const SPENDING_HEADING_ID = "spending-heading";
const LATEST_HEADING_ID = "latest-transactions-heading";

const cardTitleClassName = "text-[15px] font-semibold sm:text-base";
const barTrackClassName = "h-1.5 rounded-md bg-muted sm:h-[7px]";
const barFillClassName = "h-full rounded-md forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none";

const tileColorClassName = (category: Category | undefined) =>
  category ? "ring-1 ring-foreground/15 ring-inset" : "bg-muted text-muted-foreground";

const ACCOUNT_TYPE_STYLE: Record<AccountType, { icon: LucideIcon; tone: BadgeTone }> = {
  checking: { icon: Wallet, tone: "info" },
  savings: { icon: PiggyBank, tone: "success" },
  cash: { icon: Banknote, tone: "neutral" },
  credit_card: { icon: CreditCard, tone: "warning" },
  investment: { icon: TrendingUp, tone: "success" },
  mortgage: { icon: Home, tone: "danger" },
  debt: { icon: HandCoins, tone: "danger" },
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("overview") };
}

/** Converts multi-currency summary rows into a single target currency and merges identical (category, type) rows. */
function convertSummaryRows(
  rows: TransactionSummaryRow[],
  targetCurrency: string,
  minorUnits: Map<string, number>,
  rates: Record<string, number>,
): { rows: TransactionSummaryRow[]; missingCurrencies: string[] } {
  const targetMinorUnit = minorUnits.get(targetCurrency) ?? 2;
  const merged = new Map<string, TransactionSummaryRow>();
  const missing = new Set<string>();

  for (const row of rows) {
    const sourceCurrency = row.currencyCode ?? targetCurrency;
    const converted = convertMinorToBase(
      row.totalMinor,
      sourceCurrency,
      minorUnits.get(sourceCurrency) ?? 2,
      targetCurrency,
      targetMinorUnit,
      rates,
    );
    if (converted === null) {
      missing.add(sourceCurrency);
      continue;
    }
    const key = `${row.type}:${row.categoryId ?? "null"}`;
    const existing = merged.get(key);
    if (existing) {
      existing.totalMinor += converted;
      existing.count += row.count;
    } else {
      merged.set(key, {
        categoryId: row.categoryId,
        type: row.type,
        totalMinor: converted,
        count: row.count,
        currencyCode: targetCurrency,
      });
    }
  }

  return { rows: [...merged.values()], missingCurrencies: [...missing] };
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { accountId } = await searchParams;
  const requestedAccountId = typeof accountId === "string" && accountId !== "" ? accountId : undefined;

  const [t, format, locale, timeZone, user, accounts, categoryList, currencies, fx, memberCount, requestedAccount] =
    await Promise.all([
      getTranslations(),
      getFormatter(),
      getLocale(),
      getTimeZone(),
      getCurrentUser(),
      getAccounts(),
      getCategories(),
      getCurrencies(),
      getHouseholdExchangeRates(),
      getHouseholdMemberCount(),
      requestedAccountId === undefined ? undefined : getAccount(requestedAccountId),
    ]).catch(notFoundOnMissingResource);

  const selectedAccount = requestedAccount;
  const { year, month } = currentMonth(timeZone);

  const monthLabel = format.dateTime(new Date(Date.UTC(year, month - 1, 1)), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
    calendar: "gregory",
  });

  const switcherAccounts =
    selectedAccount && !accounts.some((other) => other.id === selectedAccount.id)
      ? [selectedAccount, ...accounts]
      : accounts;

  const header = (
    <div className="mb-[18px] flex flex-col gap-4 sm:mb-6 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-bold tracking-[-0.02em] break-words sm:text-[26px]">
            {t.rich("dashboard.greeting", {
              displayName: user?.displayName ?? "",
              name: (chunks) => <bdi>{chunks}</bdi>,
            })}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground sm:mt-1 sm:text-sm">
            {t("dashboard.subtitle", { month: monthLabel })}
          </p>
        </div>
        {user && (
          <div className="lg:hidden">
            <Avatar displayName={user.displayName} label={t("nav.profile")} />
          </div>
        )}
      </div>
      {switcherAccounts.length > 0 && (
        <AccountSwitcher
          accounts={switcherAccounts}
          currentAccountId={selectedAccount?.id}
          page="dashboard"
        />
      )}
    </div>
  );

  if (accounts.length === 0 && !selectedAccount) {
    return (
      <div className="mx-auto w-full max-w-6xl pt-2">
        {header}
        <Card as="section" className="px-4 py-8 sm:px-6 sm:py-10">
          <EmptyState href="/accounts">{t("accounts.empty")}</EmptyState>
        </Card>
      </div>
    );
  }

  const summary = (range: { from: string; to: string }) =>
    getTransactionSummary({
      ...(selectedAccount ? { accountId: selectedAccount.id } : {}),
      ...range,
    });

  const balanceTargetAccounts = selectedAccount ? [selectedAccount] : accounts;
  const [thisMonthRaw, lastMonthRaw, latest, accountBalances, budgets, recurringSchedules] = await Promise.all([
    summary(monthRange(year, month)),
    summary(monthRange(year, month - 1)).catch(() => null),
    getTransactionPage({
      ...(selectedAccount ? { accountId: selectedAccount.id } : {}),
      limit: LATEST_TRANSACTIONS_LIMIT,
      offset: 0,
    }),
    Promise.all(
      balanceTargetAccounts.map((acc) =>
        getAccountBalance(acc.id).then(
          (balance) => ({ account: acc, balanceMinor: balance.balanceMinor }),
          () => ({ account: acc, balanceMinor: null as number | null }),
        ),
      ),
    ),
    selectedAccount ? Promise.resolve([]) : getCategoryBudgets(),
    getRecurringTransactions(),
  ]);

  const categories = new Map(categoryList.map((category) => [category.id, category]));
  const minorUnits = new Map(currencies.map((currency) => [currency.code, currency.minorUnit]));
  const accountsById = new Map<string, Account>(switcherAccounts.map((acc) => [acc.id, acc]));

  const displayCurrency = selectedAccount ? selectedAccount.currencyCode : fx.baseCurrencyCode;
  const displayMinorUnit = minorUnits.get(displayCurrency) ?? 2;
  const moneyFor = (amountMinor: number, currencyCode: string, signDisplay?: "exceptZero") =>
    formatAmount(amountMinor, currencyCode, minorUnits.get(currencyCode) ?? 2, locale, signDisplay);
  const money = (amountMinor: number, signDisplay?: "exceptZero") =>
    formatAmount(amountMinor, displayCurrency, displayMinorUnit, locale, signDisplay);
  const percent = (ratio: number, signDisplay?: "exceptZero") =>
    format.number(ratio, { style: "percent", maximumFractionDigits: 0, signDisplay });

  // Convert multi-currency summaries into displayCurrency when showing all accounts.
  const thisMonthRows = selectedAccount
    ? thisMonthRaw
    : convertSummaryRows(thisMonthRaw, displayCurrency, minorUnits, fx.rates).rows;
  const lastMonthRows =
    lastMonthRaw === null
      ? null
      : selectedAccount
        ? lastMonthRaw
        : convertSummaryRows(lastMonthRaw, displayCurrency, minorUnits, fx.rates).rows;

  const { incomeMinor, expenseMinor, netMinor, spending } = summarizeMonth(thisMonthRows);
  const exactChange = lastMonthRows === null ? null : netChange(netMinor, summarizeMonth(lastMonthRows).netMinor);
  const change = exactChange === null ? null : Math.round(exactChange * 100) / 100;
  const incomeExpenseScale = Math.max(incomeMinor, expenseMinor);

  // Calculate total Net Worth in base currency (all-accounts mode) or single account balance.
  const includedBalances = selectedAccount
    ? accountBalances
    : accountBalances.filter(({ account }) => account.includeInBalance);
  const currencySubtotals = new Map<string, bigint>();
  for (const { account, balanceMinor } of includedBalances) {
    if (balanceMinor === null) continue;
    currencySubtotals.set(
      account.currencyCode,
      (currencySubtotals.get(account.currencyCode) ?? BigInt(0)) + BigInt(balanceMinor),
    );
  }

  let heroBalanceMinor: number | null = null;
  if (selectedAccount) {
    heroBalanceMinor = accountBalances[0]?.balanceMinor ?? null;
  } else if (includedBalances.length > 0) {
    const converted = includedBalances.map(({ account, balanceMinor }) =>
      balanceMinor === null
        ? null
        : convertMinorToBase(
            balanceMinor,
            account.currencyCode,
            minorUnits.get(account.currencyCode) ?? 2,
            fx.baseCurrencyCode,
            displayMinorUnit,
            fx.rates,
          ),
    );
    if (converted.every((value): value is number => value !== null)) {
      heroBalanceMinor = sumConvertedMinor(converted);
    }
  }

  const showMembers = memberCount > 1;
  const viewAllHref = selectedAccount ? `/transactions?accountId=${selectedAccount.id}` : "/transactions";

  return (
    <div className="mx-auto w-full max-w-6xl pt-2">
      {header}

      <div className="grid grid-cols-1 items-start gap-3.5 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.18fr)]">
        <div className="flex flex-col gap-3.5 sm:gap-6">
          <Card as="section" aria-labelledby={NET_HEADING_ID} className="p-[18px] sm:p-6">
            <h2
              id={NET_HEADING_ID}
              className="text-xs font-semibold tracking-[.06em] text-muted-foreground uppercase sm:text-[13px]"
            >
              {selectedAccount ? t("dashboard.netTitle") : t("dashboard.netWorthTitle")}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-2 sm:mt-2.5">
              {selectedAccount ? (
                <span
                  className={`text-[34px] leading-tight font-bold tracking-[-0.02em] tabular-nums wrap-anywhere sm:text-[40px] ${
                    netMinor > 0 ? "text-success" : netMinor < 0 ? "text-destructive" : ""
                  }`}
                >
                  {money(netMinor, "exceptZero")}
                </span>
              ) : (
                <span
                  className={`text-[34px] leading-tight font-bold tracking-[-0.02em] tabular-nums wrap-anywhere sm:text-[40px] ${
                    heroBalanceMinor !== null && heroBalanceMinor < 0 ? "text-destructive" : ""
                  }`}
                >
                  {heroBalanceMinor === null ? "—" : money(heroBalanceMinor)}
                </span>
              )}
              {change !== null && (
                <Badge variant="pill" tone={change > 0 ? "success" : change < 0 ? "danger" : "neutral"}>
                  {change !== 0 && <TrendIcon icon={change > 0 ? TrendingUp : TrendingDown} />}
                  {t("dashboard.vsLastMonth", { change: percent(change, "exceptZero") })}
                </Badge>
              )}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground sm:mt-3.5 sm:text-sm">
              {incomeMinor === 0 && expenseMinor === 0
                ? t("dashboard.noActivity")
                : t("dashboard.summary", { income: money(incomeMinor), expenses: money(expenseMinor) })}
            </p>
            {selectedAccount ? (
              <p className="mt-1 text-[13px] text-muted-foreground sm:text-sm">
                {heroBalanceMinor === null
                  ? t("transactions.balanceUnavailable")
                  : t("dashboard.accountBalance", { balance: money(heroBalanceMinor) })}
              </p>
            ) : (
              <p className="mt-1 text-[13px] text-muted-foreground sm:text-sm">
                {t("dashboard.monthNet", { net: money(netMinor, "exceptZero") })}
                {currencySubtotals.size > 1 && (
                  <>
                    {" · "}
                    {[...currencySubtotals]
                      .map(([code, minor]) => moneyFor(Number(minor), code))
                      .join(" · ")}
                  </>
                )}
              </p>
            )}
          </Card>

          <Card as="section" aria-labelledby={INCOME_EXPENSE_HEADING_ID} className="p-[18px] sm:p-6">
            <h2 id={INCOME_EXPENSE_HEADING_ID} className={`mb-3.5 sm:mb-[18px] ${cardTitleClassName}`}>
              {t("dashboard.incomeVsExpense")}
            </h2>
            <dl className="grid grid-cols-2 gap-4 sm:gap-5">
              <IncomeExpenseFigure
                icon={ArrowDownLeft}
                label={t("dashboard.income")}
                value={money(incomeMinor)}
                ratio={incomeExpenseScale === 0 ? 0 : incomeMinor / incomeExpenseScale}
                textClassName="text-success"
                barClassName="bg-success"
              />
              <IncomeExpenseFigure
                icon={ArrowUpRight}
                label={t("dashboard.expenses")}
                value={money(expenseMinor)}
                ratio={incomeExpenseScale === 0 ? 0 : expenseMinor / incomeExpenseScale}
                textClassName="text-destructive"
                barClassName="bg-destructive"
              />
            </dl>
          </Card>

          {!selectedAccount && accountBalances.length > 0 && (
            <Card as="section" aria-labelledby={ACCOUNTS_HEADING_ID} className="p-[18px] sm:p-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 id={ACCOUNTS_HEADING_ID} className={cardTitleClassName}>
                  {t("nav.accounts")}
                </h2>
                <Link
                  href="/accounts"
                  className="focus-ring flex items-center gap-1 rounded-sm text-[13px] font-semibold text-primary hover:underline dark:text-accent-foreground"
                >
                  {t("dashboard.manageAccounts")}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
              <ul className="divide-y divide-border">
                {accountBalances.map(({ account, balanceMinor }) => {
                  const { icon: Icon, tone } = ACCOUNT_TYPE_STYLE[account.type] ?? ACCOUNT_TYPE_STYLE.checking;
                  return (
                    <li key={account.id}>
                      <Link
                        href={`/transactions?accountId=${account.id}`}
                        className="flex items-center gap-3 py-2.5 transition-colors hover:opacity-85 focus-ring"
                      >
                        <span
                          className={`flex size-8 shrink-0 items-center justify-center rounded-[8px] ${badgeToneClassName[tone]}`}
                        >
                          <Icon size={15} aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-semibold">{account.name}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            {[t(`accounts.types.${account.type}`), showMembers ? account.ownerName : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-[13px] font-semibold tabular-nums ${
                            balanceMinor !== null && balanceMinor < 0 ? "text-destructive" : ""
                          }`}
                        >
                          {balanceMinor === null ? "—" : moneyFor(balanceMinor, account.currencyCode)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          {!selectedAccount && budgets.length > 0 && (
            <Card as="section" className="p-[18px] sm:p-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className={cardTitleClassName}>{t("planning.budgets.title")}</h2>
                <Link
                  href="/planning"
                  className="focus-ring flex items-center gap-1 rounded-sm text-[13px] font-semibold text-primary hover:underline dark:text-accent-foreground"
                >
                  {t("dashboard.openPlanning")}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
              <ul className="space-y-3">
                {budgets.slice(0, 4).map((budget) => {
                  const category = categories.get(budget.categoryId);
                  if (!category) return null;
                  const spent = spending.find((row) => row.categoryId === budget.categoryId)?.amountMinor ?? 0;
                  const pct = budgetProgressPercent(spent, budget.monthlyLimitMinor);
                  const barTone = pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-amber-500" : "bg-success";
                  return (
                    <li key={budget.id}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold">
                          <bdi>{category.name}</bdi>
                        </span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          <strong className="text-foreground">{money(spent)}</strong> / {money(budget.monthlyLimitMinor)} ({pct}%)
                        </span>
                      </div>
                      <div aria-hidden className={barTrackClassName}>
                        <div className={`${barTone} ${barFillClassName}`} style={{ width: `${Math.min(pct, 100)}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {recurringSchedules.some((item) => item.isActive && (!selectedAccount || item.accountId === selectedAccount.id)) && (
            <Card as="section" className="p-[18px] sm:p-6">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className={cardTitleClassName}>{t("dashboard.upcomingBills")}</h2>
                <Link
                  href="/planning"
                  className="focus-ring flex items-center gap-1 rounded-sm text-[13px] font-semibold text-primary hover:underline dark:text-accent-foreground"
                >
                  {t("dashboard.openPlanning")}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
              <ul className="divide-y divide-border">
                {recurringSchedules
                  .filter((item) => item.isActive && (!selectedAccount || item.accountId === selectedAccount.id))
                  .slice(0, 4)
                  .map((item) => {
                    const acc = accountsById.get(item.accountId);
                    const signed = item.type === "expense" ? -item.amountMinor : item.amountMinor;
                    return (
                      <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                        <div className="min-w-0">
                          <div className="truncate font-semibold">
                            <bdi>{item.description}</bdi>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {item.nextRunOn}
                            {acc ? ` · ${acc.name}` : ""}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-semibold tabular-nums ${
                            item.type === "income" ? "text-success" : ""
                          }`}
                        >
                          {acc ? moneyFor(signed, acc.currencyCode) : money(signed)}
                        </span>
                      </li>
                    );
                  })}
              </ul>
            </Card>
          )}
        </div>

        <Card as="section" aria-labelledby={SPENDING_HEADING_ID} className="p-[18px] sm:p-6">
          <h2 id={SPENDING_HEADING_ID} className={`mb-3.5 sm:mb-[18px] ${cardTitleClassName}`}>
            {t("dashboard.spendingByCategory")}
          </h2>
          {spending.length === 0 ? (
            <EmptyState className="py-6">{t("dashboard.noSpending")}</EmptyState>
          ) : (
            <ul className="flex flex-col gap-3 sm:gap-4">
              {spending.map(({ categoryId, amountMinor, share }) => {
                const category = categoryId === null ? undefined : categories.get(categoryId);
                return (
                  <li key={categoryId ?? "uncategorised"}>
                    <div className="mb-[7px] flex items-center gap-2.5 sm:mb-2">
                      <span
                        aria-hidden
                        className={`flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-[8px] sm:size-[30px] sm:rounded-[9px] ${tileColorClassName(category)}`}
                        style={category && categoryTileStyle(category.color)}
                      >
                        <CategoryIcon icon={category?.icon ?? "tag"} size={15} />
                      </span>
                      <span className="min-w-0 flex-1 text-[13px] font-medium break-words sm:text-sm">
                        {category ? <bdi>{category.name}</bdi> : t("transactions.uncategorised")}
                      </span>
                      <span className="shrink-0 text-[13px] font-semibold whitespace-nowrap tabular-nums sm:text-sm">
                        {money(amountMinor)}
                      </span>
                      <span className="min-w-9 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
                        {percent(share)}
                      </span>
                    </div>
                    <div aria-hidden className={barTrackClassName}>
                      <div className={`bg-primary ${barFillClassName}`} style={{ width: `${share * 100}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card as="section" aria-labelledby={LATEST_HEADING_ID} className="mt-3.5 p-[18px] sm:mt-6 sm:p-6">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 sm:mb-2">
          <h2 id={LATEST_HEADING_ID} className={cardTitleClassName}>
            {t("dashboard.latestTransactions")}
          </h2>
          {latest.total > 0 && (
            <Link
              href={viewAllHref}
              aria-describedby={LATEST_HEADING_ID}
              className="focus-ring flex items-center gap-1 rounded-sm text-[13px] font-semibold text-primary hover:underline dark:text-accent-foreground"
            >
              {t("dashboard.viewAll")}
              <ArrowRight size={14} aria-hidden />
            </Link>
          )}
        </div>

        {latest.items.length === 0 ? (
          <EmptyState className="py-6">{t("transactions.empty")}</EmptyState>
        ) : (
          <table className="w-full text-[13px] sm:text-sm">
            <caption className="sr-only">
              {t("dashboard.latestCaption", { account: selectedAccount?.name ?? t("transactions.allAccounts") })}
            </caption>
            <thead className="max-sm:sr-only">
              <tr className="border-b border-border text-[11px] font-semibold tracking-[.05em] text-muted-foreground uppercase">
                <th scope="col" className="py-3 pe-3 text-start">
                  {t("transactions.columns.description")}
                </th>
                <th scope="col" className="hidden px-3 py-3 text-start sm:table-cell">
                  {t("transactions.columns.category")}
                </th>
                <th scope="col" className="hidden px-3 py-3 text-start sm:table-cell">
                  {t("transactions.columns.date")}
                </th>
                <th scope="col" className="py-3 ps-3 text-end">
                  {t("transactions.columns.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {latest.items.map((tx) => {
                const txAccount = accountsById.get(tx.accountId);
                const txCurrency = txAccount?.currencyCode ?? displayCurrency;
                return (
                  <LatestTransactionRow
                    key={tx.id}
                    transaction={tx}
                    accountName={!selectedAccount ? txAccount?.name : undefined}
                    authorName={showMembers ? tx.createdByName : undefined}
                    typeLabel={t(`transactions.form.types.${tx.type}`)}
                    category={tx.categoryId === null ? undefined : categories.get(tx.categoryId)}
                    noCategoryLabel={
                      tx.type === "transfer" ? t("transactions.form.types.transfer") : t("transactions.uncategorised")
                    }
                    date={format.dateTime(new Date(tx.bookedOn), {
                      dateStyle: "medium",
                      timeZone: "UTC",
                      calendar: "gregory",
                    })}
                    amount={moneyFor(tx.amountMinor, txCurrency, "exceptZero")}
                  />
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function TrendIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon size={14} aria-hidden />;
}

function IncomeExpenseFigure({
  icon: Icon,
  label,
  value,
  ratio,
  textClassName,
  barClassName,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  ratio: number;
  textClassName: string;
  barClassName: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground sm:text-[13px]">
        <Icon size={15} aria-hidden className={`shrink-0 ${textClassName}`} />
        {label}
      </dt>
      <dd
        className={`mt-1 mb-1.5 text-xl font-bold tabular-nums wrap-anywhere sm:mt-1.5 sm:mb-2 sm:text-2xl ${textClassName}`}
      >
        {value}
      </dd>
      <dd aria-hidden className={barTrackClassName}>
        <div className={`${barClassName} ${barFillClassName}`} style={{ width: `${ratio * 100}%` }} />
      </dd>
    </div>
  );
}

function LatestTransactionRow({
  transaction: tx,
  accountName,
  authorName,
  category,
  noCategoryLabel,
  typeLabel,
  date,
  amount,
}: {
  transaction: Transaction;
  accountName?: string;
  authorName?: string;
  category: Category | undefined;
  noCategoryLabel: string;
  typeLabel: string;
  date: string;
  amount: string;
}) {
  const categoryLabel = category ? <bdi>{category.name}</bdi> : noCategoryLabel;
  const metaParts = [accountName, authorName].filter(Boolean);
  return (
    <tr className="border-b border-border last:border-b-0">
      <td className="py-[11px] pe-3 sm:py-3.5">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className={`flex size-[34px] shrink-0 items-center justify-center overflow-hidden rounded-[9px] ${tileColorClassName(category)}`}
            style={category && categoryTileStyle(category.color)}
          >
            {tx.type === "transfer" ? (
              <ArrowLeftRight size={16} aria-hidden />
            ) : (
              <CategoryIcon icon={category?.icon ?? "tag"} size={16} />
            )}
          </span>
          <div className="min-w-0">
            <div className="font-semibold break-words sm:font-medium">
              <bdi>{transactionLabel(tx, category?.name, typeLabel)}</bdi>
            </div>
            {metaParts.length > 0 && (
              <div className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{metaParts.join(" · ")}</div>
            )}
            <div className="mt-0.5 text-xs text-muted-foreground sm:hidden">
              {categoryLabel}
              <span aria-hidden> · </span>
              <time dateTime={tx.bookedOn}>{date}</time>
              {metaParts.length > 0 && (
                <>
                  <span aria-hidden> · </span>
                  {metaParts.join(" · ")}
                </>
              )}
            </div>
          </div>
        </div>
      </td>
      <td className="hidden px-3 py-3.5 text-[13px] text-muted-foreground sm:table-cell">{categoryLabel}</td>
      <td className="hidden px-3 py-3.5 text-[13px] whitespace-nowrap text-muted-foreground sm:table-cell">
        <time dateTime={tx.bookedOn}>{date}</time>
      </td>
      <td
        className={`py-[11px] ps-3 text-end font-semibold whitespace-nowrap tabular-nums sm:py-3.5 ${
          tx.amountMinor > 0 ? "text-success" : "text-destructive"
        }`}
      >
        {amount}
      </td>
    </tr>
  );
}
