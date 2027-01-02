import { applyCsvTemplate, findHeaderRowIndex, inferCsvTemplateConfig, parseCsvGrid, resolveColumnIndex } from "./csv";
import type { CsvTemplateConfig, ImportParseResult, SavedImportTemplate } from "./types";
import { parseImportPreview } from "../transaction-import";

export type BuiltinTemplateId =
  | "auto"
  | "n26-csv"
  | "deutsche-bank-csv"
  | "monobank-csv"
  | "zenmoney-csv"
  | "accounting3000-json"
  | "generic-csv";

export type BuiltinCsvPreset = {
  id: Exclude<BuiltinTemplateId, "auto" | "accounting3000-json" | "generic-csv">;
  label: string;
  config: CsvTemplateConfig;
  /** Header signatures used by auto-detection (case-insensitive). */
  signatureHeaders: string[];
};

/**
 * Built-in declarative CSV presets.
 * Adding support for a new bank CSV only requires appending one config entry here —
 * or saving a custom template in the UI without touching code.
 */
export const BUILTIN_CSV_PRESETS: BuiltinCsvPreset[] = [
  {
    id: "n26-csv",
    label: "N26 (CSV)",
    signatureHeaders: ["booking date", "partner name", "payment reference", "amount (eur)", "value date", "empfänger"],
    config: {
      delimiter: "auto",
      skipRows: "auto",
      dateFormat: "auto",
      decimalSeparator: "auto",
      amountMode: "signed",
      columns: {
        date: ["Booking Date", "Date", "Buchungsdatum", "Datum", "Value Date"],
        amount: ["Amount (EUR)", "Betrag (EUR)", "Amount", "Betrag"],
        merchant: ["Partner Name", "Payee", "Empfänger", "Kontoinhaber"],
        description: ["Payment Reference", "Verwendungszweck", "Reference", "Transaction Type"],
        notes: ["Transaction Type", "Type", "Typ"],
        currency: ["Original Currency", "Currency", "Währung"],
        sourceAccount: ["Account Name", "Kontoname"],
      },
    },
  },
  {
    id: "deutsche-bank-csv",
    label: "Deutsche Bank (CSV)",
    signatureHeaders: ["buchungstag", "verwendungszweck", "soll", "haben", "begünstigter / auftraggeber"],
    config: {
      delimiter: ";",
      skipRows: "auto",
      dateFormat: "DD.MM.YYYY",
      decimalSeparator: ",",
      amountMode: "split",
      skipRowPatterns: ["kontostand", "alter saldo", "neuer saldo", "umsätze", "filiale"],
      columns: {
        date: ["Buchungstag", "Wert", "Booking date"],
        debit: ["Soll", "Debit"],
        credit: ["Haben", "Credit"],
        merchant: ["Begünstigter / Auftraggeber", "Begünstigter/Auftraggeber", "Beneficiary / Originator"],
        description: ["Verwendungszweck", "Purpose", "Umsatzart"],
        notes: ["Umsatzart", "Kundenreferenz"],
        currency: ["Währung", "Currency"],
        externalId: ["Kundenreferenz", "Mandatsreferenz"],
      },
    },
  },
  {
    id: "monobank-csv",
    label: "Monobank (CSV)",
    signatureHeaders: [
      "дата i час операції",
      "дата і час операції",
      "деталі операції",
      "сума в валюті картки",
      "date and time",
      "card currency amount",
    ],
    config: {
      delimiter: "auto",
      skipRows: "auto",
      dateFormat: "DD.MM.YYYY",
      decimalSeparator: "auto",
      amountMode: "signed",
      columns: {
        date: ["Дата i час операції", "Дата і час операції", "Date and time", "Дата"],
        amount: [
          "Сума в валюті картки (UAH)",
          "Сума в валюті картки (EUR)",
          "Сума в валюті картки (USD)",
          "Сума в валюті картки",
          "Card currency amount",
          "Сума",
        ],
        description: ["Деталі операції", "Description", "Опис"],
        merchant: ["Деталі операції", "Description"],
        notes: ["Коментар", "Comment", "MCC"],
        currency: ["Валюта", "Currency"],
      },
    },
  },
  {
    id: "zenmoney-csv",
    label: "Zenmoney (CSV)",
    signatureHeaders: [
      "outcomeaccountname",
      "incomeaccountname",
      "categoryname",
      "outcomecurrencyshorttitle",
      "incomecurrencyshorttitle",
    ],
    config: {
      delimiter: "auto",
      skipRows: "auto",
      dateFormat: "auto",
      decimalSeparator: "auto",
      amountMode: "split",
      columns: {
        date: ["date", "Дата"],
        debit: ["outcome", "Расход", "Витрата"],
        credit: ["income", "Доход", "Дохід"],
        debitAccount: ["outcomeAccountName", "Счет расхода"],
        creditAccount: ["incomeAccountName", "Счет дохода"],
        debitCurrency: ["outcomeCurrencyShortTitle", "Валюта расхода"],
        creditCurrency: ["incomeCurrencyShortTitle", "Валюта дохода"],
        category: ["categoryName", "Категория", "Категорія"],
        merchant: ["payee", "Получатель", "Отримувач"],
        description: ["comment", "Комментарий", "Коментар", "payee"],
        notes: ["comment", "Комментарий"],
      },
    },
  },
];

function scorePreset(headers: string[], preset: BuiltinCsvPreset): number {
  const normalized = new Set(headers.map((h) => h.trim().toLowerCase().replace(/\s+/g, " ")));
  let score = 0;
  for (const signature of preset.signatureHeaders) {
    if (normalized.has(signature) || [...normalized].some((h) => h.startsWith(signature))) {
      score += 2;
    }
  }
  if (resolveColumnIndex(headers, preset.config.columns.date) !== -1) score += 1;
  if (preset.config.amountMode === "split") {
    if (
      resolveColumnIndex(headers, preset.config.columns.debit) !== -1 &&
      resolveColumnIndex(headers, preset.config.columns.credit) !== -1
    ) {
      score += 2;
    }
  } else if (resolveColumnIndex(headers, preset.config.columns.amount) !== -1) {
    score += 2;
  }
  return score;
}

function scoreSavedTemplate(headers: string[], template: SavedImportTemplate): number {
  let score = 0;
  const cols = template.config.columns;
  if (resolveColumnIndex(headers, cols.date) !== -1) score += 2;
  if (template.config.amountMode === "split") {
    if (resolveColumnIndex(headers, cols.debit) !== -1) score += 2;
    if (resolveColumnIndex(headers, cols.credit) !== -1) score += 2;
  } else if (resolveColumnIndex(headers, cols.amount) !== -1) {
    score += 3;
  }
  if (cols.description && resolveColumnIndex(headers, cols.description) !== -1) score += 1;
  if (cols.merchant && resolveColumnIndex(headers, cols.merchant) !== -1) score += 1;
  return score;
}

/** Auto-detects the best matching template ID (JSON, built-in CSV preset, saved CSV template, or generic CSV). */
export function detectBestTemplate(text: string, savedTemplates: SavedImportTemplate[] = []): string {
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("{")) {
    const jsonAttempt = parseImportPreview(text);
    if (!("error" in jsonAttempt)) return "accounting3000-json";
  }

  let bestId = "generic-csv";
  let bestScore = 3; // Require strong confidence over generic fallback

  for (const preset of BUILTIN_CSV_PRESETS) {
    const { rows } = parseCsvGrid(text, preset.config.delimiter);
    const headerIdx = findHeaderRowIndex(rows, preset.config);
    if (headerIdx === -1) continue;
    const score = scorePreset(rows[headerIdx]!, preset);
    if (score > bestScore) {
      bestScore = score;
      bestId = preset.id;
    }
  }

  for (const saved of savedTemplates) {
    const { rows } = parseCsvGrid(text, saved.config.delimiter);
    const headerIdx = findHeaderRowIndex(rows, saved.config);
    if (headerIdx === -1) continue;
    const score = scoreSavedTemplate(rows[headerIdx]!, saved);
    if (score > bestScore) {
      bestScore = score;
      bestId = `saved:${saved.id}`;
    }
  }

  return bestId;
}

/**
 * Unified entry point: parses any supported file text (JSON or CSV) using either:
 * - `"auto"` detection,
 * - a built-in preset ID (`"n26-csv"`, `"deutsche-bank-csv"`, `"monobank-csv"`, `"zenmoney-csv"`, `"accounting3000-json"`),
 * - a saved template (`"saved:<uuid>"`),
 * - `"generic-csv"` (auto-inferred or overridden via `customCsvConfig`).
 */
export function parseImportText(
  text: string,
  options: {
    templateId: string;
    customCsvConfig?: CsvTemplateConfig;
    savedTemplates?: SavedImportTemplate[];
    minorUnit?: number;
    sourceAccountFilter?: string | null;
  },
): ImportParseResult | { error: string } {
  const savedTemplates = options.savedTemplates ?? [];
  const effectiveId =
    options.templateId === "auto" ? detectBestTemplate(text, savedTemplates) : options.templateId;

  if (effectiveId === "accounting3000-json") {
    const doc = parseImportPreview(text);
    if ("error" in doc) {
      return { error: doc.row ? `Row ${doc.row}: invalid JSON transaction entry` : "Invalid Accounting3000 JSON file" };
    }
    return {
      resolvedTemplateId: "accounting3000-json",
      rows: doc.transactions.map((entry, index) => ({
        externalId: null,
        type: entry.type,
        amountMinor: entry.amountMinor,
        currencyCode: doc.currency,
        bookedOn: entry.bookedOn,
        occurredAt: entry.occurredAt ?? null,
        description: entry.description ?? null,
        merchant: null,
        notes: entry.notes ?? null,
        categoryName: entry.category ?? null,
        sourceAccount: null,
        rowNumber: index + 1,
      })),
      detectedCurrency: doc.currency,
      sourceAccounts: [],
      skippedRows: 0,
      warnings: [],
    };
  }

  if (options.customCsvConfig) {
    return applyCsvTemplate(text, options.customCsvConfig, {
      templateId: effectiveId,
      minorUnit: options.minorUnit,
      sourceAccountFilter: options.sourceAccountFilter,
    });
  }

  const builtin = BUILTIN_CSV_PRESETS.find((preset) => preset.id === effectiveId);
  if (builtin) {
    return applyCsvTemplate(text, builtin.config, {
      templateId: builtin.id,
      minorUnit: options.minorUnit,
      sourceAccountFilter: options.sourceAccountFilter,
    });
  }

  if (effectiveId.startsWith("saved:")) {
    const savedId = effectiveId.slice("saved:".length);
    const saved = savedTemplates.find((entry) => entry.id === savedId);
    if (!saved) return { error: "Selected import template was not found" };
    return applyCsvTemplate(text, saved.config, {
      templateId: effectiveId,
      minorUnit: options.minorUnit,
      sourceAccountFilter: options.sourceAccountFilter,
    });
  }

  // Generic CSV: auto-infer columns from headers and sample rows.
  const { delimiter, rows } = parseCsvGrid(text, "auto");
  if (rows.length < 2) {
    return { error: "CSV file has no transaction rows" };
  }
  const headerIdx = findHeaderRowIndex(rows);
  if (headerIdx === -1 || headerIdx >= rows.length - 1) {
    return { error: "Could not locate CSV header row" };
  }
  const headers = rows[headerIdx]!;
  const inferred = {
    ...inferCsvTemplateConfig(headers, rows.slice(headerIdx + 1, headerIdx + 4)),
    delimiter,
  };
  return applyCsvTemplate(text, inferred, {
    templateId: "generic-csv",
    minorUnit: options.minorUnit,
    sourceAccountFilter: options.sourceAccountFilter,
  });
}
