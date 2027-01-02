"use client";

import { Check, Pause, Play, Plus, Repeat, SkipForward, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/icon-button";
import {
  createRecurringAction,
  deleteRecurringAction,
  runRecurringAction,
  toggleRecurringActiveAction,
} from "@/lib/actions/planning";
import { formatAmount } from "@/lib/format";
import { normalizeTags, RECURRING_CADENCES, type RecurringCadence } from "@/lib/planning";
import type { Account, Category, RecurringTransaction } from "@/lib/types";
import { toPositiveMinorUnits, type TransactionType } from "@/lib/validation";

/** Interactive planned & recurring payments manager (supports expense, income, and recurring transfers). */
export function RecurringPanel({
  schedules,
  accounts,
  categories,
  minorUnits,
  todayIso,
}: {
  schedules: RecurringTransaction[];
  accounts: Account[];
  categories: Category[];
  minorUnits: Record<string, number>;
  todayIso: string;
}) {
  const t = useTranslations("planning.recurring");
  const txTypes = useTranslations("transactions.form.types");
  const locale = useLocale();

  const [showForm, setShowForm] = useState(schedules.length === 0);
  const [type, setType] = useState<TransactionType>("expense");
  const [description, setDescription] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [cadence, setCadence] = useState<RecurringCadence>("monthly");
  const [nextRunOn, setNextRunOn] = useState(todayIso);
  const [tagsInput, setTagsInput] = useState("");
  const [autoPost, setAutoPost] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const accountsById = new Map(accounts.map((a) => [a.id, a]));
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const selectedAccount = accountsById.get(accountId);
  const sameCurrencyTransferTargets = accounts.filter(
    (a) => a.id !== accountId && a.currencyCode === selectedAccount?.currencyCode,
  );
  const compatibleCategories =
    type === "transfer" ? [] : categories.filter((c) => c.types.includes(type));

  function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedAccount) return;
    setError(null);
    setNotice(null);

    const minorUnit = minorUnits[selectedAccount.currencyCode] ?? 2;
    const amountMinor = toPositiveMinorUnits(amountInput, minorUnit, locale);
    if (typeof amountMinor === "string") {
      setError(t("invalidAmount"));
      return;
    }

    const effectiveToAccountId =
      type === "transfer"
        ? sameCurrencyTransferTargets.some((a) => a.id === toAccountId)
          ? toAccountId
          : (sameCurrencyTransferTargets[0]?.id ?? "")
        : null;

    if (type === "transfer" && !effectiveToAccountId) {
      setError(t("transferSameCurrencyRequired"));
      return;
    }

    startTransition(async () => {
      const result = await createRecurringAction({
        accountId: selectedAccount.id,
        toAccountId: effectiveToAccountId,
        categoryId: type === "transfer" ? null : categoryId || null,
        type,
        amountMinor,
        description: description.trim(),
        tags: normalizeTags(tagsInput),
        cadence,
        nextRunOn,
        autoPost,
      });
      if (!result.success) {
        setError(result.message);
        return;
      }
      setDescription("");
      setAmountInput("");
      setTagsInput("");
      setCategoryId("");
      setShowForm(false);
      setNotice(t("created"));
    });
  }

  function handleRun(id: string, mode: "post" | "skip") {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await runRecurringAction(id, mode);
      if (!result.success) {
        setError(result.message);
        return;
      }
      setNotice(mode === "post" ? t("recorded") : t("skipped"));
    });
  }

  function handleToggle(id: string, isActive: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await toggleRecurringActiveAction(id, isActive);
      if (!result.success) setError(result.message);
    });
  }

  function handleDelete(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await deleteRecurringAction(id);
      if (!result.success) setError(result.message);
    });
  }

  return (
    <Card as="section" className="p-4 sm:p-[22px]">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold">
            <Repeat size={17} aria-hidden className="text-primary" />
            {t("title")}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("subtitle")}</p>
        </div>
        {accounts.length > 0 && (
          <Button type="button" variant="outline" onClick={() => setShowForm((v) => !v)}>
            <Plus size={15} aria-hidden />
            {showForm ? t("closeForm") : t("addButton")}
          </Button>
        )}
      </div>

      {showForm && accounts.length > 0 && (
        <form onSubmit={handleCreate} className="mb-5 space-y-3 rounded-xl border border-border bg-muted/50 p-4">
          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="block text-xs font-medium">
              {t("form.type")}
              <select
                value={type}
                onChange={(e) => {
                  setType(e.target.value as TransactionType);
                  setCategoryId("");
                }}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              >
                <option value="expense">{txTypes("expense")}</option>
                <option value="income">{txTypes("income")}</option>
                <option value="transfer">{txTypes("transfer")}</option>
              </select>
            </label>
            <label className="block text-xs font-medium">
              {t("form.description")}
              <input
                type="text"
                required
                maxLength={500}
                placeholder={t("form.descriptionPlaceholder")}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium">
              {t("form.amount", { currency: selectedAccount?.currencyCode ?? "EUR" })}
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="100.00"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              />
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="block text-xs font-medium">
              {type === "transfer" ? t("form.fromAccount") : t("form.account")}
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.currencyCode})
                  </option>
                ))}
              </select>
            </label>

            {type === "transfer" ? (
              <label className="block text-xs font-medium">
                {t("form.toAccount")}
                <select
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  disabled={pending || sameCurrencyTransferTargets.length === 0}
                  className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
                >
                  {sameCurrencyTransferTargets.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({acc.currencyCode})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="block text-xs font-medium">
                {t("form.category")}
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  disabled={pending}
                  className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
                >
                  <option value="">{t("form.noCategory")}</option>
                  {compatibleCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block text-xs font-medium">
              {t("form.cadence")}
              <select
                value={cadence}
                onChange={(e) => setCadence(e.target.value as RecurringCadence)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              >
                {RECURRING_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {t(`cadences.${c}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            <label className="block text-xs font-medium">
              {t("form.nextRunOn")}
              <input
                type="date"
                required
                value={nextRunOn}
                onChange={(e) => setNextRunOn(e.target.value)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium sm:col-span-2">
              {t("form.tags")}
              <input
                type="text"
                placeholder={t("form.tagsPlaceholder")}
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                disabled={pending}
                className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={autoPost}
                onChange={(e) => setAutoPost(e.target.checked)}
                disabled={pending}
              />
              {t("form.autoPost")}
            </label>
            <Button type="submit" disabled={pending || !description.trim() || !amountInput.trim()}>
              {t("form.submit")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-[9px] border border-destructive/40 bg-danger-bg px-3 py-2 text-xs font-semibold text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-3 rounded-[9px] border border-success/40 bg-success-bg px-3 py-2 text-xs font-medium text-success">
          {notice}
        </p>
      )}

      {schedules.length === 0 ? (
        <p className="rounded-xl bg-muted/60 px-4 py-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {schedules.map((item) => {
            const acc = accountsById.get(item.accountId);
            const dest = item.toAccountId ? accountsById.get(item.toAccountId) : undefined;
            const cat = item.categoryId ? categoriesById.get(item.categoryId) : undefined;
            const isDue = item.isActive && item.nextRunOn <= todayIso;
            const currencyCode = acc?.currencyCode ?? "EUR";
            const minorUnit = minorUnits[currencyCode] ?? 2;
            const signedAmount = item.type === "expense" ? -item.amountMinor : item.amountMinor;

            return (
              <li
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-3 py-3 ${item.isActive ? "" : "opacity-60"}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      <bdi>{item.description}</bdi>
                    </span>
                    <Badge>{t(`cadences.${item.cadence}`)}</Badge>
                    {isDue && <Badge tone="warning">{t("dueBadge")}</Badge>}
                    {item.autoPost && <Badge tone="info">{t("autoBadge")}</Badge>}
                    {!item.isActive && <Badge>{t("pausedBadge")}</Badge>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{t("nextDate", { date: item.nextRunOn })}</span>
                    {acc && (
                      <span>
                        {dest ? `${acc.name} → ${dest.name}` : acc.name}
                      </span>
                    )}
                    {cat && <span>{cat.name}</span>}
                    {item.tags.map((tag) => (
                      <span key={tag} className="rounded bg-muted px-1.5 py-px text-[11px]">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`me-1 text-sm font-bold whitespace-nowrap ${
                      item.type === "income"
                        ? "text-success"
                        : item.type === "expense"
                          ? "text-foreground"
                          : "text-primary"
                    }`}
                  >
                    {formatAmount(signedAmount, currencyCode, minorUnit, locale)}
                  </span>
                  {item.isActive && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={pending}
                        onClick={() => handleRun(item.id, "post")}
                        className="px-2.5 py-1 text-xs"
                      >
                        <Check size={13} aria-hidden />
                        {t("recordNow")}
                      </Button>
                      <IconButton
                        label={t("skipOccurrence")}
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => handleRun(item.id, "skip")}
                      >
                        <SkipForward size={14} aria-hidden />
                      </IconButton>
                    </>
                  )}
                  <IconButton
                    label={item.isActive ? t("pause") : t("resume")}
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => handleToggle(item.id, !item.isActive)}
                  >
                    {item.isActive ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
                  </IconButton>
                  <IconButton
                    label={t("delete", { description: item.description })}
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => handleDelete(item.id)}
                  >
                    <Trash2 size={14} aria-hidden />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
