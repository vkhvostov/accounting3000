import { describe, expect, it } from "vitest";

import {
  isCurrencyCode,
  isDateOnly,
  isEmail,
  isValidPassword,
  MoneyRangeError,
  parseAnalyticsFilters,
  parseOptionalText,
  parseRequiredText,
  signError,
  toSafeMoneyNumber,
} from "@/lib/server/validation";

describe("server validation", () => {
  it("validates currency codes and dates strictly", () => {
    expect(isCurrencyCode("EUR")).toBe(true);
    expect(isCurrencyCode("eur")).toBe(false);
    expect(isCurrencyCode("EURO")).toBe(false);

    expect(isDateOnly("2026-02-28")).toBe(true);
    expect(isDateOnly("2026-02-29")).toBe(false);
    expect(isDateOnly("2024-02-29")).toBe(true);
  });

  it("enforces email and password bounds", () => {
    expect(isEmail("alice@example.com")).toBe(true);
    expect(isEmail("alice@example.com\0")).toBe(false);

    expect(isValidPassword("short")).toBe(false);
    expect(isValidPassword("correct-horse-battery")).toBe(true);
    expect(isValidPassword("ä".repeat(37))).toBe(false); // 74 UTF-8 bytes
  });

  it("guards monetary safe integer conversions", () => {
    expect(toSafeMoneyNumber("12345")).toBe(12345);
    expect(toSafeMoneyNumber(BigInt(-999))).toBe(-999);
    expect(() => toSafeMoneyNumber(BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1))).toThrow(MoneyRangeError);
  });

  it("trims text and rejects NUL bytes", () => {
    expect(parseRequiredText("  Groceries  ", 80)).toBe("Groceries");
    expect(parseRequiredText("   ", 80)).toBeUndefined();
    expect(parseOptionalText("   ", 80)).toBeNull();
    expect(parseOptionalText("bad\0text", 80)).toBeUndefined();
  });

  it("enforces amount sign matching transaction type", () => {
    expect(signError("expense", -100)).toBeUndefined();
    expect(signError("expense", 100)).toMatch(/negative/);
    expect(signError("income", 100)).toBeUndefined();
    expect(signError("income", -100)).toMatch(/positive/);
  });

  it("validates analytics date bounds and max range", () => {
    expect(parseAnalyticsFilters({ from: "2026-01-01", to: "2026-12-31" })).toEqual({
      from: "2026-01-01",
      to: "2026-12-31",
    });
    expect(parseAnalyticsFilters({ from: "2026-12-31", to: "2026-01-01" })).toEqual({
      error: "from must be on or before to",
    });
    const tooWide = parseAnalyticsFilters({ from: "2020-01-01", to: "2026-01-01" });
    expect("error" in tooWide).toBe(true);
  });
});
