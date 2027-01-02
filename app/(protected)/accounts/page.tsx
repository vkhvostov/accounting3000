import {
  Archive,
  Banknote,
  ChevronDown,
  CreditCard,
  HandCoins,
  Home,
  Landmark,
  Lock,
  PiggyBank,
  TrendingUp,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { CreateAccountForm } from "@/components/accounts/account-form";
import { AccountRowActions, UnarchiveButton } from "@/components/accounts/account-row-actions";
import { BaseCurrencyPicker } from "@/components/accounts/base-currency-picker";
import { Badge, badgeToneClassName, type BadgeTone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { LiveStatusProvider } from "@/components/ui/live-status";
import { convertMinorToBase, sumConvertedMinor } from "@/lib/currency-math";
import {
  getAccountBalance,
  getAccounts,
  getArchivedAccounts,
  getCurrencies,
  getCurrentUser,
  getHouseholdExchangeRates,
  getHouseholdMemberCount,
} from "@/lib/dal";
import { formatAmount } from "@/lib/format";
import type { Account } from "@/lib/types";
import type { AccountType } from "@/lib/validation";

const ACCOUNTS_HEADING_ID = "accounts-heading";

type AccountWithBalance = Account & { balanceMinor: number | null };

const TYPE_STYLE: Record<AccountType, { icon: LucideIcon; tone: BadgeTone }> = {
  checking: { icon: Wallet, tone: "info" },
  savings: { icon: PiggyBank, tone: "success" },
  cash: { icon: Banknote, tone: "neutral" },
  credit_card: { icon: CreditCard, tone: "warning" },
  investment: { icon: TrendingUp, tone: "success" },
  mortgage: { icon: Home, tone: "danger" },
  debt: { icon: HandCoins, tone: "danger" },
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return { title: t("accountsTitle") };
}

async function withBalances(accounts: Account[]): Promise<AccountWithBalance[]> {
  const balances = await Promise.all(
    accounts.map((account) =>
      getAccountBalance(account.id).then(
        (balance) => balance.balanceMinor,
        () => null,
      ),
    ),
  );
  return accounts.map((account, i) => ({ ...account, balanceMinor: balances[i] ?? null }));
}

export default async function AccountsPage() {
  const [t, locale, user, accounts, archivedAccounts, currencies, fx, memberCount] = await Promise.all([
    getTranslations("accounts"),
    getLocale(),
    getCurrentUser(),
    getAccounts().then(withBalances),
    getArchivedAccounts().then(withBalances),
    getCurrencies(),
    getHouseholdExchangeRates(),
    getHouseholdMemberCount(),
  ]);

  const minorUnits = new Map(currencies.map((c) => [c.code, c.minorUnit]));
  const money = (amountMinor: number, currency: string) =>
    formatAmount(amountMinor, currency, minorUnits.get(currency) ?? 2, locale);

  const includedAccounts = accounts.filter((account) => account.includeInBalance);
  const totals = new Map<string, bigint>();
  for (const account of includedAccounts) {
    totals.set(
      account.currencyCode,
      (totals.get(account.currencyCode) ?? BigInt(0)) + BigInt(account.balanceMinor ?? 0),
    );
  }
  const allBalancesKnown =
    includedAccounts.every((account) => account.balanceMinor !== null) &&
    [...totals.values()].every((total) => Number.isSafeInteger(Number(total)));

  const baseMinorUnit = minorUnits.get(fx.baseCurrencyCode) ?? 2;
  const convertedParts = includedAccounts.map((account) =>
    account.balanceMinor === null
      ? null
      : convertMinorToBase(
          account.balanceMinor,
          account.currencyCode,
          minorUnits.get(account.currencyCode) ?? 2,
          fx.baseCurrencyCode,
          baseMinorUnit,
          fx.rates,
        ),
  );
  const netWorthMinor =
    includedAccounts.length > 0 && convertedParts.every((part): part is number => part !== null)
      ? sumConvertedMinor(convertedParts)
      : null;

  const currentUserId = user?.id ?? "";
  const showMembers = memberCount > 1;

  return (
    <LiveStatusProvider>
      <div className="mx-auto w-full max-w-5xl pt-2">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-title">{t("title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
          </div>
          <BaseCurrencyPicker
            baseCurrencyCode={fx.baseCurrencyCode}
            rateDate={fx.rateDate}
            currencies={currencies}
          />
        </div>

        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <StatCard
              icon={Wallet}
              iconClassName={badgeToneClassName.info}
              value={t("count", { count: accounts.length })}
              label={accounts.map((account) => account.name).join(", ")}
            />
            <StatCard
              icon={Landmark}
              iconClassName={badgeToneClassName.success}
              value={
                netWorthMinor !== null ? (
                  <span className="whitespace-nowrap">{money(netWorthMinor, fx.baseCurrencyCode)}</span>
                ) : totals.size === 0 || !allBalancesKnown ? (
                  "—"
                ) : (
                  [...totals].map(([currency, minor], index) => (
                    <Fragment key={currency}>
                      {index > 0 && " · "}
                      <span className="whitespace-nowrap">{money(Number(minor), currency)}</span>
                    </Fragment>
                  ))
                )
              }
              label={
                netWorthMinor !== null && totals.size > 1
                  ? [...totals]
                      .map(([currency, minor]) => money(Number(minor), currency))
                      .join(" · ")
                  : t("totalBalance")
              }
            />
          </div>

          <Card as="section" className="p-4 sm:p-6">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id={ACCOUNTS_HEADING_ID} tabIndex={-1} className="text-subheading outline-none">
                {t("listTitle")}
              </h2>
              <CreateAccountForm currencies={currencies} defaultCurrency={fx.baseCurrencyCode} />
            </div>

            {accounts.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <ul className="mt-1.5">
                {accounts.map((account) => (
                  <AccountRow key={account.id} account={account} money={money} showMembers={showMembers}>
                    <AccountRowActions
                      account={account}
                      minorUnit={minorUnits.get(account.currencyCode) ?? 2}
                      balanceMinor={account.balanceMinor}
                      formattedBalance={
                        account.balanceMinor === null ? null : money(account.balanceMinor, account.currencyCode)
                      }
                      currentUserId={currentUserId}
                      headingId={ACCOUNTS_HEADING_ID}
                    />
                  </AccountRow>
                ))}
              </ul>
            )}
          </Card>

          {archivedAccounts.length > 0 && (
            <details className="group rounded-lg border border-transparent p-4 open:border-border open:bg-card sm:p-6">
              <summary className="-mx-3 flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-[9px] px-3 text-muted-foreground transition-colors group-open:bg-muted hover:bg-amber-100 hover:text-amber-900 focus-ring dark:hover:bg-amber-950 dark:hover:text-amber-200 [&::-webkit-details-marker]:hidden">
                <Archive size={18} aria-hidden />
                <h2>{t("archivedTitle", { count: archivedAccounts.length })}</h2>
                <ChevronDown
                  size={17}
                  aria-hidden
                  className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <ul className="mt-1.5">
                {archivedAccounts.map((account) => (
                  <AccountRow key={account.id} account={account} money={money} archived showMembers={showMembers}>
                    <UnarchiveButton account={account} currentUserId={currentUserId} headingId={ACCOUNTS_HEADING_ID} />
                  </AccountRow>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </LiveStatusProvider>
  );
}

async function AccountRow({
  account,
  money,
  archived = false,
  showMembers = false,
  children,
}: {
  account: AccountWithBalance;
  money: (amountMinor: number, currency: string) => string;
  archived?: boolean;
  showMembers?: boolean;
  children: ReactNode;
}) {
  const t = await getTranslations("accounts");
  const { icon: Icon, tone } = TYPE_STYLE[account.type] ?? TYPE_STYLE.checking;
  const rowTone = archived ? "neutral" : tone;
  return (
    <li className="flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-border py-3.5 last:border-b-0">
      <span
        className={`flex size-9.5 shrink-0 items-center justify-center rounded-[10px] ${badgeToneClassName[rowTone]}`}
      >
        <Icon size={17} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={`/transactions?accountId=${account.id}`}
            className="max-w-full truncate text-sm font-semibold hover:underline"
          >
            {account.name}
          </Link>
          <Badge tone={archived ? "warning" : tone} className="shrink-0">
            {archived ? t("archived") : t(`types.${account.type}`)}
          </Badge>
          {showMembers && (
            <Badge tone="neutral" className="shrink-0">
              {account.isShared ? <Users size={11} aria-hidden /> : <Lock size={11} aria-hidden />}
              {account.isShared ? t("shared") : t("personal")}
            </Badge>
          )}
          {!account.includeInBalance && (
            <Badge tone="neutral" className="shrink-0">
              {t("excludedFromTotal")}
            </Badge>
          )}
        </div>
        <div className="truncate text-[13px] text-muted-foreground">
          {[account.currencyCode, account.institution, showMembers ? account.ownerName : null]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
      {account.balanceMinor === null ? (
        <span className="ms-auto shrink-0 text-[13px] text-muted-foreground">{t("balanceUnavailable")}</span>
      ) : (
        <span
          className={`ms-auto shrink-0 text-sm font-semibold tabular-nums ${account.balanceMinor < 0 ? "text-destructive" : ""}`}
        >
          {money(account.balanceMinor, account.currencyCode)}
        </span>
      )}
      {children}
    </li>
  );
}

function StatCard({
  icon: Icon,
  iconClassName,
  value,
  label,
}: {
  icon: LucideIcon;
  iconClassName: string;
  value: ReactNode;
  label: string;
}) {
  return (
    <Card className="flex min-w-0 items-center gap-4 p-5">
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${iconClassName}`}>
        <Icon size={20} aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-[15px] font-semibold break-words tabular-nums">{value}</div>
        {label && <div className="truncate text-[13px] text-muted-foreground">{label}</div>}
      </div>
    </Card>
  );
}
