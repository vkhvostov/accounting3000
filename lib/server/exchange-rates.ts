import { eq, sql } from "drizzle-orm";

import type { ExchangeRateSnapshot } from "@/lib/types";
import { getDb } from "./db/client";
import { appSettings, exchangeRates } from "./db/schema";

const RATES_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;
const DEFAULT_BASE_CURRENCY = "EUR";

type FetchedRates = {
  rateDate: string;
  rates: Record<string, number>;
};

/** Reads the household base currency, defaulting to EUR. */
export async function getBaseCurrencyCode(): Promise<string> {
  const [row] = await getDb()
    .select({ baseCurrencyCode: appSettings.baseCurrencyCode })
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .limit(1);
  return row?.baseCurrencyCode ?? DEFAULT_BASE_CURRENCY;
}

/** Updates the household base currency singleton row. */
export async function saveBaseCurrencyCode(baseCurrencyCode: string): Promise<void> {
  await getDb()
    .insert(appSettings)
    .values({ id: 1, baseCurrencyCode, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: appSettings.id,
      set: { baseCurrencyCode, updatedAt: new Date() },
    });
}

/** Fetches live FX rates (supports UAH + major currencies via open.er-api, falling back to Frankfurter/ECB). */
async function fetchRemoteRates(baseCurrency: string): Promise<FetchedRates | null> {
  const encoded = encodeURIComponent(baseCurrency);
  const providers: Array<() => Promise<FetchedRates | null>> = [
    async () => {
      const res = await fetch(`https://open.er-api.com/v6/latest/${encoded}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        result?: string;
        time_last_update_utc?: string;
        rates?: Record<string, unknown>;
      };
      if (body.result !== "success" || !body.rates || typeof body.rates !== "object") return null;
      const parsedDate = body.time_last_update_utc ? new Date(body.time_last_update_utc) : new Date();
      const rateDate = Number.isNaN(parsedDate.getTime())
        ? new Date().toISOString().slice(0, 10)
        : parsedDate.toISOString().slice(0, 10);
      return { rateDate, rates: sanitizeRates(body.rates) };
    },
    async () => {
      const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${encoded}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { date?: string; rates?: Record<string, unknown> };
      if (!body.rates || typeof body.rates !== "object") return null;
      const rateDate =
        typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
          ? body.date
          : new Date().toISOString().slice(0, 10);
      return { rateDate, rates: sanitizeRates(body.rates) };
    },
  ];

  for (const fetchProvider of providers) {
    try {
      const result = await fetchProvider();
      if (result && Object.keys(result.rates).length > 0) return result;
    } catch {
      // Offline or blocked network: fall through to next provider or cached DB rates.
    }
  }
  return null;
}

function sanitizeRates(raw: Record<string, unknown>): Record<string, number> {
  const cleaned: Record<string, number> = {};
  for (const [code, value] of Object.entries(raw)) {
    if (/^[A-Z]{3}$/.test(code) && typeof value === "number" && Number.isFinite(value) && value > 0) {
      cleaned[code] = value;
    }
  }
  return cleaned;
}

async function persistRates(baseCurrency: string, fetched: FetchedRates): Promise<Date> {
  const now = new Date();
  const rows = Object.entries(fetched.rates).map(([quoteCode, rate]) => ({
    baseCode: baseCurrency,
    quoteCode,
    rateDate: fetched.rateDate,
    rate: String(rate),
    fetchedAt: now,
  }));
  if (rows.length === 0) return now;

  await getDb()
    .insert(exchangeRates)
    .values(rows)
    .onConflictDoUpdate({
      target: [exchangeRates.baseCode, exchangeRates.quoteCode],
      set: {
        rateDate: sql`excluded.rate_date`,
        rate: sql`excluded.rate`,
        fetchedAt: sql`excluded.fetched_at`,
      },
    });
  return now;
}

/**
 * Returns cached exchange rates for `baseCurrency`. Refreshes automatically when the cache
 * is missing or older than 24 hours; degrades gracefully to cached rates if offline.
 */
export async function getExchangeRates(baseCurrency: string, forceRefresh = false): Promise<ExchangeRateSnapshot> {
  const cached = await getDb()
    .select()
    .from(exchangeRates)
    .where(eq(exchangeRates.baseCode, baseCurrency));

  const latestFetchedAt = cached.reduce<Date | null>(
    (latest, row) => (!latest || row.fetchedAt > latest ? row.fetchedAt : latest),
    null,
  );
  const isStale = !latestFetchedAt || Date.now() - latestFetchedAt.getTime() > RATES_TTL_MS;

  if (forceRefresh || isStale) {
    const fetched = await fetchRemoteRates(baseCurrency);
    if (fetched) {
      const fetchedAt = await persistRates(baseCurrency, fetched);
      return {
        baseCurrencyCode: baseCurrency,
        rateDate: fetched.rateDate,
        fetchedAt: fetchedAt.toISOString(),
        rates: { ...fetched.rates, [baseCurrency]: 1 },
      };
    }
  }

  const rates: Record<string, number> = { [baseCurrency]: 1 };
  let rateDate: string | null = null;
  for (const row of cached) {
    const numeric = Number(row.rate);
    if (Number.isFinite(numeric) && numeric > 0) {
      rates[row.quoteCode] = numeric;
      if (!rateDate || row.rateDate > rateDate) rateDate = row.rateDate;
    }
  }

  return {
    baseCurrencyCode: baseCurrency,
    rateDate,
    fetchedAt: latestFetchedAt ? latestFetchedAt.toISOString() : null,
    rates,
  };
}
