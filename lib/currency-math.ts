/**
 * Pure currency conversion helpers.
 *
 * `ratesFromBase` follows the standard FX convention: `ratesFromBase[quoteCode]` is
 * how many units of `quoteCode` equal 1 unit of `baseCurrency` (e.g. base = EUR,
 * `ratesFromBase.USD = 1.08`, `ratesFromBase.UAH = 45.2`).
 */
export function convertMinorToBase(
  amountMinor: number,
  fromCurrency: string,
  fromMinorUnit: number,
  baseCurrency: string,
  baseMinorUnit: number,
  ratesFromBase: Readonly<Record<string, number>>,
): number | null {
  if (fromCurrency === baseCurrency) {
    if (fromMinorUnit === baseMinorUnit) return amountMinor;
    const scaled = Math.round(amountMinor * 10 ** (baseMinorUnit - fromMinorUnit));
    return Number.isSafeInteger(scaled) ? scaled : null;
  }

  const rate = ratesFromBase[fromCurrency];
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;

  const amountMajor = amountMinor / 10 ** fromMinorUnit;
  const convertedMajor = amountMajor / rate;
  const convertedMinor = Math.round(convertedMajor * 10 ** baseMinorUnit);
  return Number.isSafeInteger(convertedMinor) ? convertedMinor : null;
}

/** Sums minor units using BigInt before converting back to a checked safe integer. */
export function sumConvertedMinor(amounts: readonly number[]): number | null {
  let total = BigInt(0);
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount)) return null;
    total += BigInt(amount);
  }
  const result = Number(total);
  return Number.isSafeInteger(result) ? result : null;
}
