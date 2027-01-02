import { describe, expect, it } from "vitest";

import { advanceRecurringDate, budgetProgressPercent, normalizeTags } from "@/lib/planning";
import { hashApiToken } from "@/lib/server/db/api-tokens";

describe("recurring schedule date advancement", () => {
  it("advances weekly and biweekly dates across month and year boundaries", () => {
    expect(advanceRecurringDate("2026-12-28", "weekly")).toBe("2027-01-04");
    expect(advanceRecurringDate("2026-02-20", "biweekly")).toBe("2026-03-06");
  });

  it("clamps month-end and leap-day transitions without overflowing into the next month", () => {
    expect(advanceRecurringDate("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(advanceRecurringDate("2024-01-31", "monthly")).toBe("2024-02-29");
    expect(advanceRecurringDate("2026-05-31", "quarterly")).toBe("2026-08-31");
    expect(advanceRecurringDate("2026-08-31", "quarterly")).toBe("2026-11-30");
    expect(advanceRecurringDate("2024-02-29", "yearly")).toBe("2025-02-28");
  });
});

describe("tag normalization and budget progress", () => {
  it("normalizes, deduplicates, supports Unicode, and caps tag count", () => {
    expect(normalizeTags("#Vacation, tax-2026  #vacation; Подорож!")).toEqual([
      "vacation",
      "tax-2026",
      "подорож",
    ]);
    expect(normalizeTags(["A", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"])).toHaveLength(10);
    expect(normalizeTags("")).toEqual([]);
  });

  it("calculates rounded budget percentages safely", () => {
    expect(budgetProgressPercent(0, 50000)).toBe(0);
    expect(budgetProgressPercent(25000, 50000)).toBe(50);
    expect(budgetProgressPercent(62500, 50000)).toBe(125);
    expect(budgetProgressPercent(1000, 0)).toBe(0);
  });

  it("hashes API tokens deterministically as 64-char hex SHA-256", () => {
    const hash = hashApiToken("a3k_example_token");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(hashApiToken("a3k_example_token"));
    expect(hash).not.toBe(hashApiToken("a3k_different_token"));
  });
});
