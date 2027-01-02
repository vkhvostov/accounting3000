import "server-only";

import type { NormalizedImportRow } from "../../import/types";
import { TEXT_LIMITS } from "../validation";

const MONOBANK_API_BASE = "https://api.monobank.ua";
const MONOBANK_FETCH_TIMEOUT_MS = 10_000;
/** Monobank Personal API limits statement queries to 31 days + 1 hour per call. */
export const MONOBANK_MAX_WINDOW_DAYS = 31;

/** ISO 4217 numeric code -> ISO 4217 alpha-3 currency code for currencies used in Monobank & accounting3000. */
const ISO_NUMERIC_CURRENCY: Record<number, string> = {
  980: "UAH",
  978: "EUR",
  840: "USD",
  826: "GBP",
  985: "PLN",
  756: "CHF",
  203: "CZK",
  124: "CAD",
  36: "AUD",
  752: "SEK",
  578: "NOK",
  208: "DKK",
  949: "TRY",
};

export type MonobankAccountSummary = {
  id: string;
  currencyCode: string;
  balanceMinor: number;
  type: string;
  label: string;
  iban: string | null;
};

type MonobankClientInfoResponse = {
  name?: string;
  accounts?: {
    id: string;
    currencyCode: number;
    balance: number;
    type?: string;
    maskedPan?: string[];
    iban?: string;
  }[];
};

type MonobankStatementItem = {
  id: string;
  time: number;
  description: string;
  mcc?: number;
  amount: number;
  currencyCode?: number;
  comment?: string;
  counterName?: string;
};

function clamp(value: string | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max).trim() : trimmed;
}

async function monobankFetch<T>(path: string, token: string): Promise<{ data: T } | { error: string; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MONOBANK_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${MONOBANK_API_BASE}${path}`, {
      headers: { "X-Token": token.trim() },
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 403 || response.status === 401) {
      return { error: "Invalid Monobank Personal API token", status: 403 };
    }
    if (response.status === 429) {
      return { error: "Monobank rate limit reached — please wait 60 seconds and try again", status: 429 };
    }
    if (!response.ok) {
      return { error: `Monobank API returned HTTP ${response.status}`, status: response.status };
    }
    const data = (await response.json()) as T;
    return { data };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { error: "Monobank API request timed out", status: 504 };
    }
    return { error: "Could not reach api.monobank.ua", status: 502 };
  } finally {
    clearTimeout(timer);
  }
}

/** Fetches available Monobank cards/accounts using the user's personal read-only X-Token (never persisted). */
export async function fetchMonobankAccounts(
  token: string,
): Promise<{ clientName: string; accounts: MonobankAccountSummary[] } | { error: string; status: number }> {
  if (!token.trim()) return { error: "Monobank token is required", status: 400 };
  const result = await monobankFetch<MonobankClientInfoResponse>("/personal/client-info", token);
  if ("error" in result) return result;

  const accounts: MonobankAccountSummary[] = (result.data.accounts ?? []).map((account) => {
    const currencyCode = ISO_NUMERIC_CURRENCY[account.currencyCode] ?? String(account.currencyCode);
    const pan = account.maskedPan?.[0];
    const typeLabel = account.type ? account.type.toUpperCase() : "CARD";
    const label = pan ? `${typeLabel} ${pan} (${currencyCode})` : `${typeLabel} (${currencyCode})`;
    return {
      id: account.id,
      currencyCode,
      balanceMinor: account.balance,
      type: account.type ?? "other",
      label,
      iban: account.iban ?? null,
    };
  });

  return {
    clientName: result.data.name ?? "Monobank",
    accounts,
  };
}

/** Fetches Monobank statement entries for a date window (max 31 days) and normalizes them into `NormalizedImportRow[]`. */
export async function fetchMonobankTransactions(options: {
  token: string;
  monobankAccountId: string;
  currencyCode: string;
  fromIsoDate: string;
  toIsoDate: string;
}): Promise<{ rows: NormalizedImportRow[] } | { error: string; status: number }> {
  const fromMs = Date.parse(`${options.fromIsoDate}T00:00:00Z`);
  const toMs = Date.parse(`${options.toIsoDate}T23:59:59Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) {
    return { error: "Invalid date range", status: 400 };
  }
  const maxWindowMs = (MONOBANK_MAX_WINDOW_DAYS + 0.05) * 24 * 60 * 60 * 1000;
  if (toMs - fromMs > maxWindowMs) {
    return { error: `Monobank supports at most ${MONOBANK_MAX_WINDOW_DAYS} days per request`, status: 400 };
  }

  const fromUnix = Math.floor(fromMs / 1000);
  const toUnix = Math.floor(toMs / 1000);
  const accountId = encodeURIComponent(options.monobankAccountId);
  const result = await monobankFetch<MonobankStatementItem[]>(
    `/personal/statement/${accountId}/${fromUnix}/${toUnix}`,
    options.token,
  );
  if ("error" in result) return result;

  const rows: NormalizedImportRow[] = [];
  for (let index = 0; index < result.data.length; index++) {
    const item = result.data[index]!;
    if (!Number.isSafeInteger(item.amount) || item.amount === 0) continue;
    const occurred = new Date(item.time * 1000);
    const bookedOn = occurred.toISOString().slice(0, 10);
    const merchant = clamp(item.counterName || item.description, TEXT_LIMITS.merchant);
    const description = clamp(item.description, TEXT_LIMITS.description);
    const notesParts = [item.comment?.trim(), item.mcc ? `MCC ${item.mcc}` : ""].filter(Boolean);
    const notes = clamp(notesParts.join(" · "), TEXT_LIMITS.notes);

    rows.push({
      externalId: item.id,
      type: item.amount < 0 ? "expense" : "income",
      amountMinor: item.amount,
      currencyCode: options.currencyCode,
      bookedOn,
      occurredAt: occurred.toISOString(),
      description,
      merchant,
      notes,
      categoryName: null,
      sourceAccount: options.monobankAccountId,
      rowNumber: index + 1,
    });
  }

  return { rows };
}
