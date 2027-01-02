export type CsvDelimiter = "auto" | "," | ";" | "\t";
export type ImportDateFormat = "auto" | "YYYY-MM-DD" | "DD.MM.YYYY" | "DD/MM/YYYY" | "MM/DD/YYYY";
export type DecimalSeparator = "auto" | "." | ",";
export type AmountMode = "signed" | "split";

/** Matches a CSV column by exact/alias header name (case-insensitive) or 0-based column index. */
export type ColumnSelector = string | string[] | number;

/**
 * Declarative, JSON-serializable CSV import template.
 * Any bank or broker CSV format can be described with this config — built-in or user-saved.
 */
export type CsvTemplateConfig = {
  delimiter: CsvDelimiter;
  /** Number of preamble rows to skip before the header, or "auto" to detect the header row. */
  skipRows?: number | "auto";
  dateFormat: ImportDateFormat;
  decimalSeparator: DecimalSeparator;
  amountMode: AmountMode;
  /** Flip sign of parsed amounts (useful for credit card exports where expenses are positive). */
  invertSign?: boolean;
  /** Case-insensitive substrings in the first non-empty cell that mark footer/summary rows to skip. */
  skipRowPatterns?: string[];
  columns: {
    date: ColumnSelector;
    amount?: ColumnSelector;
    debit?: ColumnSelector;
    credit?: ColumnSelector;
    description?: ColumnSelector;
    merchant?: ColumnSelector;
    notes?: ColumnSelector;
    category?: ColumnSelector;
    currency?: ColumnSelector;
    externalId?: ColumnSelector;
    sourceAccount?: ColumnSelector;
    /** Dual-account exports (e.g. Zenmoney): account & currency columns for debit/outcome and credit/income sides. */
    debitAccount?: ColumnSelector;
    creditAccount?: ColumnSelector;
    debitCurrency?: ColumnSelector;
    creditCurrency?: ColumnSelector;
  };
};

export type SavedImportTemplate = {
  id: string;
  name: string;
  format: "csv";
  config: CsvTemplateConfig;
  createdAt: string;
  updatedAt: string;
};

/** Common intermediate representation produced by every file adapter and bank API connector. */
export type NormalizedImportRow = {
  /** Provider-assigned ID when available (e.g. Monobank API id or bank reference); null otherwise. */
  externalId: string | null;
  type: "expense" | "income";
  /** Signed minor units: negative for expense, positive for income. */
  amountMinor: number;
  currencyCode: string | null;
  /** YYYY-MM-DD */
  bookedOn: string;
  /** Optional ISO-8601 timestamp */
  occurredAt: string | null;
  description: string | null;
  merchant: string | null;
  notes: string | null;
  /** Raw category name from the import source (if present). */
  categoryName: string | null;
  /** Optional source account label (e.g. Zenmoney multi-account export). */
  sourceAccount: string | null;
  /** 1-based row number in the source file or feed. */
  rowNumber: number;
};

export type ImportParseResult = {
  resolvedTemplateId: string;
  rows: NormalizedImportRow[];
  detectedCurrency: string | null;
  sourceAccounts: string[];
  skippedRows: number;
  warnings: string[];
  headers?: string[];
  sampleRows?: string[][];
  effectiveCsvConfig?: CsvTemplateConfig;
};

export type RuleMatchField = "any" | "merchant" | "description";
export type RuleTransactionType = "any" | "expense" | "income";

export type CategorizationRule = {
  id: string;
  pattern: string;
  matchField: RuleMatchField;
  transactionType: RuleTransactionType;
  categoryId: string;
  priority: number;
  createdAt: string;
};

export type ImportPreviewRow = NormalizedImportRow & {
  /** Deterministic deduplication hash stored in `transaction.import_hash`. */
  importHash: string;
  /** True when `importHash` already exists in the destination account. */
  isDuplicate: boolean;
  /** True when a manual transaction with the same date and amount already exists on the account. */
  isPossibleManualDuplicate: boolean;
  /** Resolved household category ID (from source category name or auto-categorization rule). */
  resolvedCategoryId: string | null;
  /** Display name of the resolved category (or new category name to create). */
  resolvedCategoryName: string | null;
  /** How the category was resolved. */
  categorySource: "source" | "rule" | "new" | "none";
};

export type ImportPreviewSummary = {
  rows: ImportPreviewRow[];
  newCount: number;
  duplicateCount: number;
  possibleDuplicateCount: number;
  autoCategorizedCount: number;
  newCategories: string[];
};
