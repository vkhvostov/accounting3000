import { describe, expect, it } from "vitest";

import { csvCell, formatTransactionsCsv } from "@/lib/server/csv";

describe("CSV export formatting", () => {
  it("neutralizes spreadsheet formulas and escapes quotes", () => {
    expect(csvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(csvCell('  +cmd|"foo"')).toBe('"\'  +cmd|""foo"""');
    expect(csvCell("Coffee")).toBe('"Coffee"');
    expect(csvCell(null)).toBe('""');
  });

  it("formats UTF-8 BOM CSV rows with signed decimal amounts", () => {
    const csv = formatTransactionsCsv([
      {
        account: "Checking",
        currencyCode: "EUR",
        bookedOn: "2026-05-10",
        type: "expense",
        category: "Groceries",
        merchant: "REWE",
        description: "Weekly shop",
        amountMinor: -4250,
        minorUnit: 2,
      },
    ]);
    expect(csv).toBe(
      '\uFEFFaccount,currency,date,type,category,merchant,description,amount\r\n' +
        '"Checking","EUR","2026-05-10","expense","Groceries","REWE","Weekly shop",-42.50\r\n',
    );
  });
});
