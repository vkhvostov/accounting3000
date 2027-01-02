import { describe, expect, it } from "vitest";

import { convertMinorToBase, sumConvertedMinor } from "@/lib/currency-math";

describe("currency conversion math", () => {
  const ratesFromEur = { EUR: 1, USD: 1.08, UAH: 45.0, JPY: 160 };

  it("preserves exact minor units for same currency", () => {
    expect(convertMinorToBase(12345, "EUR", 2, "EUR", 2, ratesFromEur)).toBe(12345);
    expect(convertMinorToBase(-500, "EUR", 2, "EUR", 2, ratesFromEur)).toBe(-500);
  });

  it("converts USD and UAH into EUR minor units accurately", () => {
    // 108.00 USD / 1.08 = 100.00 EUR (10000 cents)
    expect(convertMinorToBase(10800, "USD", 2, "EUR", 2, ratesFromEur)).toBe(10000);
    // 4500.00 UAH / 45 = 100.00 EUR
    expect(convertMinorToBase(450000, "UAH", 2, "EUR", 2, ratesFromEur)).toBe(10000);
    // 16000 JPY (0 minor units) / 160 = 100.00 EUR (10000 cents)
    expect(convertMinorToBase(16000, "JPY", 0, "EUR", 2, ratesFromEur)).toBe(10000);
  });

  it("returns null when exchange rate is missing or invalid", () => {
    expect(convertMinorToBase(1000, "GBP", 2, "EUR", 2, ratesFromEur)).toBeNull();
    expect(convertMinorToBase(1000, "USD", 2, "EUR", 2, { USD: 0 })).toBeNull();
    expect(convertMinorToBase(1000, "USD", 2, "EUR", 2, { USD: -1 })).toBeNull();
  });

  it("sums converted values safely using BigInt", () => {
    expect(sumConvertedMinor([1000, -250, 500])).toBe(1250);
    expect(sumConvertedMinor([Number.MAX_SAFE_INTEGER, 1])).toBeNull();
  });
});
