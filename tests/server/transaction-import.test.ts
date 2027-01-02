import { describe, expect, it } from "vitest";

import { parseTransactionImport } from "@/lib/server/transaction-import";

describe("transaction JSON import validation", () => {
  it("accepts a valid v1 import document", () => {
    const result = parseTransactionImport({
      version: 1,
      currency: "EUR",
      transactions: [
        {
          type: "expense",
          amountMinor: -1599,
          bookedOn: "2026-06-01",
          description: "Lunch",
          category: "Food",
        },
      ],
    });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.currency).toBe("EUR");
      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0]?.amountMinor).toBe(-1599);
    }
  });

  it("rejects mismatched signs and unsupported types", () => {
    expect(
      parseTransactionImport({
        version: 1,
        currency: "EUR",
        transactions: [{ type: "expense", amountMinor: 500, bookedOn: "2026-06-01" }],
      }),
    ).toEqual({ error: "Row 1: amountMinor must be negative for an expense" });

    expect(
      parseTransactionImport({
        version: 1,
        currency: "EUR",
        transactions: [{ type: "transfer", amountMinor: -500, bookedOn: "2026-06-01" }],
      }),
    ).toEqual({ error: "Row 1: type must be expense or income; transfers are not supported" });
  });
});
