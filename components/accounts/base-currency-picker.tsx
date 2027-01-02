"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";

import { IconButton } from "@/components/ui/icon-button";
import { refreshExchangeRates, updateBaseCurrency } from "@/lib/actions/settings";
import type { Currency } from "@/lib/types";

export function BaseCurrencyPicker({
  baseCurrencyCode,
  rateDate,
  currencies,
}: {
  baseCurrencyCode: string;
  rateDate: string | null;
  currencies: Currency[];
}) {
  const t = useTranslations("accounts");
  const selectId = useId();
  const [selected, setSelected] = useState(baseCurrencyCode);
  const [isPending, startTransition] = useTransition();

  function onChange(nextCode: string) {
    setSelected(nextCode);
    startTransition(async () => {
      await updateBaseCurrency(nextCode);
    });
  }

  function onRefresh() {
    startTransition(async () => {
      await refreshExchangeRates();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <label htmlFor={selectId} className="font-medium">
        {t("baseCurrency")}
      </label>
      <select
        id={selectId}
        value={selected}
        disabled={isPending}
        onChange={(event) => onChange(event.target.value)}
        className="cursor-pointer rounded-[9px] border border-border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {currencies.map((currency) => (
          <option key={currency.code} value={currency.code}>
            {currency.code} ({currency.symbol})
          </option>
        ))}
      </select>
      <IconButton
        label={t("refreshRates")}
        onClick={onRefresh}
        disabled={isPending}
        className={isPending ? "animate-spin" : undefined}
      >
        <RefreshCw size={14} aria-hidden />
      </IconButton>
      {rateDate && <span className="tabular-nums">{t("ratesDate", { date: rateDate })}</span>}
    </div>
  );
}
