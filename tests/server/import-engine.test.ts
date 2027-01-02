import { describe, expect, it } from "vitest";

import { applyCsvTemplate, parseCsvGrid, parseFlexibleAmountMinor, parseFlexibleDate } from "@/lib/import/csv";
import { detectBestTemplate, parseImportText } from "@/lib/import/presets";
import { matchCategorizationRule } from "@/lib/import/rules";
import type { CategorizationRule, CsvTemplateConfig, SavedImportTemplate } from "@/lib/import/types";
import { computeImportHashes } from "@/lib/server/import-fingerprint";

describe("CSV parser and value parsers", () => {
  it("parses RFC 4180 CSV with BOM, quoted delimiters, and escaped quotes", () => {
    const csv = '\uFEFFDate;Payee;Notes;Amount\r\n2026-05-01;"Cafe ""A;B""";"Line 1\nLine 2";-12,50\r\n';
    const { delimiter, rows } = parseCsvGrid(csv, "auto");
    expect(delimiter).toBe(";");
    expect(rows).toEqual([
      ["Date", "Payee", "Notes", "Amount"],
      ["2026-05-01", 'Cafe "A;B"', "Line 1\nLine 2", "-12,50"],
    ]);
  });

  it("parses ISO, German dot, and slash dates with optional timestamps", () => {
    expect(parseFlexibleDate("2026-05-14")).toEqual({ bookedOn: "2026-05-14", occurredAt: null });
    expect(parseFlexibleDate("14.05.2026 09:42:10", "DD.MM.YYYY")).toEqual({
      bookedOn: "2026-05-14",
      occurredAt: "2026-05-14T09:42:10.000Z",
    });
    expect(parseFlexibleDate("25/12/2026")).toEqual({ bookedOn: "2026-12-25", occurredAt: null });
    expect(parseFlexibleDate("12/25/2026")).toEqual({ bookedOn: "2026-12-25", occurredAt: null });
    expect(parseFlexibleDate("31.02.2026")).toBeNull();
  });

  it("parses localized monetary amounts into minor units", () => {
    expect(parseFlexibleAmountMinor("-1.234,56")).toBe(-123456);
    expect(parseFlexibleAmountMinor("1 234,56 UAH")).toBe(123456);
    expect(parseFlexibleAmountMinor("1,234.56 EUR")).toBe(123456);
    expect(parseFlexibleAmountMinor("−45.20 €")).toBe(-4520);
    expect(parseFlexibleAmountMinor("(19.99)")).toBe(-1999);
    expect(parseFlexibleAmountMinor("0,00")).toBe(0);
    expect(parseFlexibleAmountMinor("")).toBeNull();
  });
});

describe("Extensible import presets and custom templates", () => {
  it("auto-detects and parses Deutsche Bank CSV with preamble and footer rows", () => {
    const dbCsv = [
      "Kontoumsätze Girokonto;DE89370400440532013000",
      "Kundennummer;123456",
      "",
      "Buchungstag;Wert;Umsatzart;Begünstigter / Auftraggeber;Verwendungszweck;IBAN;BIC;Kundenreferenz;Mandatsreferenz;Gläubiger ID;Fremde Gebühren;Betrag;Abweichender Empfänger;Anzahl der Aufträge;Anzahl der Schecks;Soll;Haben;Währung",
      "14.05.2026;14.05.2026;SEPA-Lastschrift;REWE Markt GmbH;REWE SAGT DANKE;;;REF-1;;;;;;;;-42,85;;EUR",
      "15.05.2026;15.05.2026;Gehalt;ACME GmbH;Salary May;;;REF-2;;;;;;;;;3.250,00;EUR",
      "Kontostand;15.05.2026;;;;;;;;;;;;;;;5.000,00;EUR",
    ].join("\n");

    expect(detectBestTemplate(dbCsv)).toBe("deutsche-bank-csv");
    const result = parseImportText(dbCsv, { templateId: "auto" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.resolvedTemplateId).toBe("deutsche-bank-csv");
      expect(result.detectedCurrency).toBe("EUR");
      expect(result.rows).toHaveLength(2);
      expect(result.rows[0]).toMatchObject({
        type: "expense",
        amountMinor: -4285,
        bookedOn: "2026-05-14",
        merchant: "REWE Markt GmbH",
        description: "REWE SAGT DANKE",
        externalId: "REF-1",
      });
      expect(result.rows[1]).toMatchObject({
        type: "income",
        amountMinor: 325000,
        bookedOn: "2026-05-15",
      });
    }
  });

  it("auto-detects and parses N26 CSV", () => {
    const n26Csv = [
      "Booking Date,Value Date,Partner Name,Partner Iban,Type,Payment Reference,Account Name,Amount (EUR),Original Amount,Original Currency,Exchange Rate",
      "2026-05-10,2026-05-10,Lidl Stiftung,,MasterCard Payment,Groceries,Main Account,-28.40,,,",
    ].join("\n");

    expect(detectBestTemplate(n26Csv)).toBe("n26-csv");
    const result = parseImportText(n26Csv, { templateId: "auto" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.rows).toHaveLength(1);
      expect(result.detectedCurrency).toBe("EUR");
      expect(result.rows[0]).toMatchObject({
        type: "expense",
        amountMinor: -2840,
        merchant: "Lidl Stiftung",
        description: "Groceries",
      });
    }
  });

  it("auto-detects and parses Monobank CSV", () => {
    const monoCsv = [
      "Дата i час операції,Деталі операції,MCC,Сума в валюті картки (UAH),Сума в валюті операції,Валюта,Курс,Сума комісій (UAH),Сума кешбеку (UAH),Залишок після операції,Коментар",
      "12.05.2026 18:15:00,Сільпо,5411,-540.25,-540.25,UAH,1,0,5.40,12000.00,Продукти",
    ].join("\n");

    expect(detectBestTemplate(monoCsv)).toBe("monobank-csv");
    const result = parseImportText(monoCsv, { templateId: "auto" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.rows).toHaveLength(1);
      expect(result.detectedCurrency).toBe("UAH");
      expect(result.rows[0]).toMatchObject({
        type: "expense",
        amountMinor: -54025,
        bookedOn: "2026-05-12",
        merchant: "Сільпо",
        notes: "Продукти",
      });
    }
  });

  it("parses Zenmoney CSV and filters by source account including transfer legs", () => {
    const zmCsv = [
      "date,categoryName,payee,comment,outcomeAccountName,outcome,outcomeCurrencyShortTitle,incomeAccountName,income,incomeCurrencyShortTitle",
      "2026-05-01,Groceries,REWE,Weekly shop,N26 EUR,55.10,EUR,,,",
      "2026-05-02,Salary,Employer,, ,0,,N26 EUR,3000.00,EUR",
      "2026-05-03,,Transfer,Move to savings,N26 EUR,500.00,EUR,Scalable,500.00,EUR",
      "2026-05-04,Food,Silpo,,Monobank,300.00,UAH,,,",
    ].join("\n");

    expect(detectBestTemplate(zmCsv)).toBe("zenmoney-csv");
    const filtered = parseImportText(zmCsv, { templateId: "auto", sourceAccountFilter: "N26 EUR" });
    expect("error" in filtered).toBe(false);
    if (!("error" in filtered)) {
      expect(filtered.sourceAccounts).toEqual(["Monobank", "N26 EUR", "Scalable"]);
      expect(filtered.rows).toHaveLength(3);
      expect(filtered.rows.map((r) => r.amountMinor)).toEqual([-5510, 300000, -50000]);
      expect(filtered.rows[0]?.categoryName).toBe("Groceries");
    }
  });

  it("supports arbitrary user-saved custom CSV templates", () => {
    const brokerCsv = [
      "TradeDate|Symbol|CashFlow|Curr|OrderID",
      "2026-05-20|VWCE ETF|250.00|EUR|ORD-99",
    ].join("\n");

    const customConfig: CsvTemplateConfig = {
      delimiter: ",",
      dateFormat: "YYYY-MM-DD",
      decimalSeparator: ".",
      amountMode: "signed",
      invertSign: true,
      columns: {
        date: "TradeDate",
        amount: "CashFlow",
        description: "Symbol",
        currency: "Curr",
        externalId: "OrderID",
      },
    };
    const csvWithCommas = brokerCsv.replace(/\|/g, ",");
    const saved: SavedImportTemplate = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Scalable Capital",
      format: "csv",
      config: customConfig,
      createdAt: "2026-05-01T00:00:00Z",
      updatedAt: "2026-05-01T00:00:00Z",
    };

    expect(detectBestTemplate(csvWithCommas, [saved])).toBe(`saved:${saved.id}`);
    const parsed = applyCsvTemplate(csvWithCommas, customConfig, { templateId: `saved:${saved.id}` });
    expect("error" in parsed).toBe(false);
    if (!("error" in parsed)) {
      expect(parsed.rows[0]).toMatchObject({
        type: "expense",
        amountMinor: -25000,
        description: "VWCE ETF",
        currencyCode: "EUR",
        externalId: "ORD-99",
      });
    }
  });
});

describe("Deduplication hashes and auto-categorization rules", () => {
  it("keeps duplicate same-day coffees distinct within one batch while staying stable across re-imports", () => {
    const coffee = {
      externalId: null,
      type: "expense" as const,
      amountMinor: -350,
      currencyCode: "EUR",
      bookedOn: "2026-05-10",
      occurredAt: null,
      description: "Coffee",
      merchant: "Cafe",
      notes: null,
      categoryName: null,
      sourceAccount: null,
      rowNumber: 1,
    };
    const firstBatch = computeImportHashes([coffee, { ...coffee, rowNumber: 2 }], "n26-csv");
    const secondBatch = computeImportHashes([coffee, { ...coffee, rowNumber: 2 }], "n26-csv");
    expect(firstBatch[0]).not.toBe(firstBatch[1]);
    expect(firstBatch).toEqual(secondBatch);
  });

  it("matches rules by priority, specificity, field, and transaction type", () => {
    const categoriesById = new Map([
      ["cat-groceries", { id: "cat-groceries", name: "Groceries", types: ["expense" as const] }],
      ["cat-bakery", { id: "cat-bakery", name: "Bakery", types: ["expense" as const] }],
      ["cat-salary", { id: "cat-salary", name: "Salary", types: ["income" as const] }],
    ]);
    const rules: CategorizationRule[] = [
      {
        id: "r1",
        pattern: "rewe",
        matchField: "any",
        transactionType: "expense",
        categoryId: "cat-groceries",
        priority: 0,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "r2",
        pattern: "rewe bakery",
        matchField: "merchant",
        transactionType: "expense",
        categoryId: "cat-bakery",
        priority: 0,
        createdAt: "2026-01-01T00:00:00Z",
      },
      {
        id: "r3",
        pattern: "rewe",
        matchField: "any",
        transactionType: "income",
        categoryId: "cat-salary",
        priority: 10,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];

    expect(
      matchCategorizationRule(
        { type: "expense", merchant: "REWE Bakery Berlin", description: "Card", notes: null },
        rules,
        categoriesById,
      )?.id,
    ).toBe("cat-bakery");

    expect(
      matchCategorizationRule(
        { type: "expense", merchant: "REWE Markt", description: "Groceries", notes: null },
        rules,
        categoriesById,
      )?.id,
    ).toBe("cat-groceries");

    expect(
      matchCategorizationRule(
        { type: "income", merchant: "REWE Refund", description: "Refund", notes: null },
        rules,
        categoriesById,
      )?.id,
    ).toBe("cat-salary");
  });
});
