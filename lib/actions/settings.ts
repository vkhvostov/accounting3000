"use server";

import { refresh, revalidatePath } from "next/cache";

import { serverActionFailure } from "@/lib/action-errors";
import { getCurrencies, requireUser } from "@/lib/dal";
import { getBaseCurrencyCode, getExchangeRates, saveBaseCurrencyCode } from "@/lib/server/exchange-rates";
import type { ActionResponse } from "@/lib/types";

/** Changes the household base currency and fetches fresh FX rates for it. */
export async function updateBaseCurrency(currencyCode: string): Promise<ActionResponse> {
  const normalized = String(currencyCode).trim().toUpperCase();
  try {
    const [, currencies] = await Promise.all([requireUser(), getCurrencies()]);
    if (!currencies.some((currency) => currency.code === normalized)) {
      return { success: false, message: "Invalid currency code", status: 400 };
    }
    await saveBaseCurrencyCode(normalized);
    await getExchangeRates(normalized, true);
  } catch (error) {
    return serverActionFailure(error, "updateBaseCurrency");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  return { success: true, message: "Base currency updated" };
}

/** Forces a fresh fetch of FX rates for the household base currency. */
export async function refreshExchangeRates(): Promise<ActionResponse> {
  try {
    await requireUser();
    const baseCurrency = await getBaseCurrencyCode();
    await getExchangeRates(baseCurrency, true);
  } catch (error) {
    return serverActionFailure(error, "refreshExchangeRates");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/accounts");
  return { success: true, message: "Exchange rates updated" };
}
