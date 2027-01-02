import type {
  ColumnSelector,
  CsvDelimiter,
  CsvTemplateConfig,
  DecimalSeparator,
  ImportDateFormat,
  ImportParseResult,
  NormalizedImportRow,
} from "./types";
import {
  MAX_CATEGORY_NAME_LENGTH,
  MAX_NOTES_LENGTH,
  MAX_TRANSACTION_DESCRIPTION_LENGTH,
  MAX_TRANSACTION_MERCHANT_LENGTH,
} from "../validation";

const MAX_PREVIEW_SAMPLE_ROWS = 3;
const MAX_HEADER_SCAN_LINES = 25;

/** Strips UTF-8 BOM and normalizes line endings to LF. */
export function normalizeCsvText(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** Auto-detects comma, semicolon, or tab delimiter by counting unquoted separators across non-empty lines. */
export function detectCsvDelimiter(text: string): "," | ";" | "\t" {
  const candidates: ("," | ";" | "\t")[] = [";", ",", "\t"];
  const lines = normalizeCsvText(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_HEADER_SCAN_LINES);

  let bestDelimiter: "," | ";" | "\t" = ",";
  let bestScore = -1;

  for (const delimiter of candidates) {
    const counts = lines.map((line) => countUnquoted(line, delimiter)).filter((count) => count > 0);
    if (counts.length === 0) continue;
    // Prefer delimiters that appear consistently across multiple lines with a healthy column count.
    const frequency = new Map<number, number>();
    for (const count of counts) {
      frequency.set(count, (frequency.get(count) ?? 0) + 1);
    }
    let modalFreq = 0;
    let modalCount = 0;
    for (const [count, freq] of frequency) {
      if (freq > modalFreq || (freq === modalFreq && count > modalCount)) {
        modalFreq = freq;
        modalCount = count;
      }
    }
    const score = modalFreq * 10 + Math.min(modalCount, 12);
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delimiter;
    }
  }

  return bestDelimiter;
}

function countUnquoted(line: string, delimiter: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
}

/** RFC 4180 CSV/TSV parser supporting quoted fields, escaped quotes (`""`), and multiline quoted cells. */
export function parseCsvGrid(rawText: string, delimiter: CsvDelimiter = "auto"): { delimiter: "," | ";" | "\t"; rows: string[][] } {
  const text = normalizeCsvText(rawText);
  const resolvedDelimiter = delimiter === "auto" ? detectCsvDelimiter(text) : delimiter;

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === resolvedDelimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((value) => value.length > 0)) {
      rows.push(row);
    }
  }

  return { delimiter: resolvedDelimiter, rows };
}

function normalizeHeaderName(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Resolves a column selector (header name, alias list, or 0-based index) against parsed headers. */
export function resolveColumnIndex(headers: string[], selector: ColumnSelector | undefined): number {
  if (selector === undefined) return -1;
  if (typeof selector === "number") {
    return Number.isInteger(selector) && selector >= 0 && selector < headers.length ? selector : -1;
  }
  const normalizedHeaders = headers.map(normalizeHeaderName);
  const candidates = (Array.isArray(selector) ? selector : [selector]).map(normalizeHeaderName);

  // Exact match first
  for (const candidate of candidates) {
    if (!candidate) continue;
    const exactIndex = normalizedHeaders.indexOf(candidate);
    if (exactIndex !== -1) return exactIndex;
  }
  // Prefix match fallback (useful when banks append currency to headers like "Сума в валюті картки (UAH)")
  for (const candidate of candidates) {
    if (candidate.length < 4) continue;
    const prefixIndex = normalizedHeaders.findIndex((header) => header.startsWith(candidate));
    if (prefixIndex !== -1) return prefixIndex;
  }
  return -1;
}

/** Finds the header row index, skipping bank metadata preambles (e.g. Deutsche Bank's 4-row account header). */
export function findHeaderRowIndex(rows: string[][], config?: CsvTemplateConfig): number {
  if (rows.length === 0) return -1;
  if (typeof config?.skipRows === "number") {
    return config.skipRows < rows.length ? config.skipRows : -1;
  }

  const scanLimit = Math.min(rows.length, MAX_HEADER_SCAN_LINES);

  // If template specifies column names, pick the first row matching its date + amount/debit/credit selectors.
  if (config) {
    for (let i = 0; i < scanLimit; i++) {
      const candidateHeaders = rows[i]!;
      const hasDate = resolveColumnIndex(candidateHeaders, config.columns.date) !== -1;
      const hasAmount =
        config.amountMode === "split"
          ? resolveColumnIndex(candidateHeaders, config.columns.debit) !== -1 ||
            resolveColumnIndex(candidateHeaders, config.columns.credit) !== -1
          : resolveColumnIndex(candidateHeaders, config.columns.amount) !== -1;
      if (hasDate && hasAmount) return i;
    }
  }

  // Otherwise choose the first row with at least 3 columns whose column count matches the table body.
  const maxWidth = rows.slice(0, scanLimit).reduce((max, row) => Math.max(max, row.length), 0);
  const threshold = Math.max(2, Math.floor(maxWidth * 0.6));
  for (let i = 0; i < scanLimit; i++) {
    const row = rows[i]!;
    if (row.length >= threshold) {
      return i;
    }
  }
  return 0;
}

/** Validates a calendar YYYY-MM-DD date string. */
function buildIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return parsed.toJSON()?.slice(0, 10) === iso ? iso : null;
}

/** Parses dates across ISO, German (`DD.MM.YYYY`), slash (`DD/MM/YYYY` or `MM/DD/YYYY`), and timestamp variants. */
export function parseFlexibleDate(
  rawValue: string,
  format: ImportDateFormat = "auto",
): { bookedOn: string; occurredAt: string | null } | null {
  const value = rawValue.trim();
  if (!value) return null;

  // ISO date or ISO datetime: 2026-05-14 or 2026-05-14T10:30:00Z or 2026-05-14 10:30:00
  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (isoMatch && (format === "auto" || format === "YYYY-MM-DD")) {
    const bookedOn = buildIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (!bookedOn) return null;
    const occurredAt = isoMatch[4]
      ? new Date(`${bookedOn}T${isoMatch[4]}:${isoMatch[5]}:${isoMatch[6] ?? "00"}Z`).toISOString()
      : null;
    return { bookedOn, occurredAt };
  }

  // European dot format: DD.MM.YYYY [HH:mm[:ss]]
  const dotMatch = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dotMatch && (format === "auto" || format === "DD.MM.YYYY")) {
    const bookedOn = buildIsoDate(Number(dotMatch[3]), Number(dotMatch[2]), Number(dotMatch[1]));
    if (!bookedOn) return null;
    const occurredAt = dotMatch[4]
      ? new Date(`${bookedOn}T${dotMatch[4]}:${dotMatch[5]}:${dotMatch[6] ?? "00"}Z`).toISOString()
      : null;
    return { bookedOn, occurredAt };
  }

  // Slash format: DD/MM/YYYY or MM/DD/YYYY (default DD/MM/YYYY in auto mode unless first part > 12 or second > 12)
  const slashMatch = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (slashMatch && (format === "auto" || format === "DD/MM/YYYY" || format === "MM/DD/YYYY")) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    const useMonthFirst = format === "MM/DD/YYYY" || (format === "auto" && first <= 12 && second > 12);
    const bookedOn = useMonthFirst ? buildIsoDate(year, first, second) : buildIsoDate(year, second, first);
    if (!bookedOn) return null;
    const occurredAt = slashMatch[4]
      ? new Date(`${bookedOn}T${slashMatch[4]}:${slashMatch[5]}:${slashMatch[6] ?? "00"}Z`).toISOString()
      : null;
    return { bookedOn, occurredAt };
  }

  return null;
}

/**
 * Parses localized monetary strings (`-1.234,56`, `1 234,56 UAH`, `1,234.56`, `−45.20 €`) into signed minor units.
 * Returns `null` if blank or unparseable.
 */
export function parseFlexibleAmountMinor(
  rawValue: string,
  minorUnit = 2,
  decimalSeparator: DecimalSeparator = "auto",
): number | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Normalize unicode minus signs and strip spaces / non-breaking spaces / currency labels.
  let cleaned = trimmed
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/[\s\u00A0\u202F']/g, "");

  // Handle accounting parentheses like (12.50) -> -12.50
  let negative = false;
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }

  // Strip currency codes/symbols from prefix or suffix (e.g. "EUR", "UAH", "€", "$", "₴")
  cleaned = cleaned.replace(/^(?:[A-Z]{3}|[€$£₴¥₹₽])+/i, "").replace(/(?:[A-Z]{3}|[€$£₴¥₹₽])+$/i, "");

  if (cleaned.startsWith("-")) {
    negative = !negative;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith("+")) {
    cleaned = cleaned.slice(1);
  }

  if (!cleaned || !/^[\d.,]+$/.test(cleaned)) return null;

  let normalized: string;
  if (decimalSeparator === ",") {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (decimalSeparator === ".") {
    normalized = cleaned.replace(/,/g, "");
  } else {
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");
    if (lastComma !== -1 && lastDot !== -1) {
      // Whichever appears last is the decimal separator.
      normalized = lastComma > lastDot ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned.replace(/,/g, "");
    } else if (lastComma !== -1) {
      const decimals = cleaned.length - lastComma - 1;
      const commaCount = (cleaned.match(/,/g) ?? []).length;
      // Single comma with 1-2 digits after it (or matching minorUnit) is decimal; otherwise thousands separator.
      normalized =
        commaCount === 1 && decimals > 0 && decimals <= Math.max(minorUnit, 2)
          ? cleaned.replace(",", ".")
          : cleaned.replace(/,/g, "");
    } else {
      const dotCount = (cleaned.match(/\./g) ?? []).length;
      normalized = dotCount > 1 ? cleaned.replace(/\./g, "") : cleaned;
    }
  }

  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;

  const scale = 10 ** minorUnit;
  const minor = Math.round(parsed * scale);
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

function clampText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).trim() : cleaned;
}

function normalizeCurrencyCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : null;
}

/** Extracts an optional ISO currency code embedded in a header like `Amount (EUR)` or `Сума в валюті картки (UAH)`. */
function currencyFromHeader(header: string | undefined): string | null {
  if (!header) return null;
  const match = header.match(/\(([A-Z]{3})\)/);
  return match ? match[1]! : null;
}

/** Guesses a reasonable CsvTemplateConfig from arbitrary CSV headers and sample rows. */
export function inferCsvTemplateConfig(headers: string[], sampleRows: string[][]): CsvTemplateConfig {
  const findFirst = (patterns: RegExp[]): string | undefined =>
    headers.find((header) => patterns.some((pattern) => pattern.test(header)));

  const dateCol =
    findFirst([/booking\s*date/i, /buchungstag/i, /дата/i, /^date$/i, /datum/i, /time/i, /created/i]) ??
    headers[0] ??
    "";
  const debitCol = findFirst([/^soll$/i, /^outcome$/i, /^debit$/i, /витрат/i, /outflow/i]);
  const creditCol = findFirst([/^haben$/i, /^income$/i, /^credit$/i, /дохід/i, /inflow/i]);
  const amountCol =
    findFirst([/amount/i, /сума/i, /betrag/i, /sum/i, /value/i, /total/i]) ??
    headers.find((header) => {
      const idx = headers.indexOf(header);
      return idx !== -1 && sampleRows.some((row) => parseFlexibleAmountMinor(row[idx] ?? "") !== null);
    });

  const amountMode = !amountCol && (debitCol || creditCol) ? "split" : "signed";
  const merchantCol = findFirst([/partner/i, /payee/i, /merchant/i, /begünstig/i, /auftraggeber/i, /counterparty/i, /отримувач/i]);
  const descriptionCol = findFirst([/reference/i, /verwendungszweck/i, /деталі/i, /description/i, /memo/i, /comment/i, /опис/i, /title/i]);
  const categoryCol = findFirst([/category/i, /категор/i]);
  const currencyCol = findFirst([/currency/i, /валют/i, /währung/i]);
  const notesCol = findFirst([/^notes?$/i, /коментар/i, /comment/i]);
  const externalIdCol = findFirst([/transaction\s*id/i, /^id$/i, /reference\s*id/i]);

  return {
    delimiter: "auto",
    skipRows: "auto",
    dateFormat: "auto",
    decimalSeparator: "auto",
    amountMode,
    columns: {
      date: dateCol,
      ...(amountMode === "split"
        ? { ...(debitCol ? { debit: debitCol } : {}), ...(creditCol ? { credit: creditCol } : {}) }
        : { ...(amountCol ? { amount: amountCol } : {}) }),
      ...(descriptionCol ? { description: descriptionCol } : {}),
      ...(merchantCol ? { merchant: merchantCol } : {}),
      ...(categoryCol ? { category: categoryCol } : {}),
      ...(currencyCol ? { currency: currencyCol } : {}),
      ...(notesCol && notesCol !== descriptionCol ? { notes: notesCol } : {}),
      ...(externalIdCol ? { externalId: externalIdCol } : {}),
    },
  };
}

/** Applies any declarative CsvTemplateConfig to raw CSV text and returns normalized import rows + metadata. */
export function applyCsvTemplate(
  rawText: string,
  config: CsvTemplateConfig,
  options: {
    templateId: string;
    minorUnit?: number;
    sourceAccountFilter?: string | null;
  },
): ImportParseResult | { error: string } {
  const minorUnit = options.minorUnit ?? 2;
  const { delimiter, rows: grid } = parseCsvGrid(rawText, config.delimiter);
  if (grid.length < 2) {
    return { error: "CSV file has no transaction rows" };
  }

  const headerIndex = findHeaderRowIndex(grid, config);
  if (headerIndex === -1 || headerIndex >= grid.length - 1) {
    return { error: "Could not locate CSV header row" };
  }

  const headers = grid[headerIndex]!;
  const dataRows = grid.slice(headerIndex + 1);
  const sampleRows = dataRows.slice(0, MAX_PREVIEW_SAMPLE_ROWS);

  const dateIdx = resolveColumnIndex(headers, config.columns.date);
  const amountIdx = resolveColumnIndex(headers, config.columns.amount);
  const debitIdx = resolveColumnIndex(headers, config.columns.debit);
  const creditIdx = resolveColumnIndex(headers, config.columns.credit);
  const descIdx = resolveColumnIndex(headers, config.columns.description);
  const merchantIdx = resolveColumnIndex(headers, config.columns.merchant);
  const notesIdx = resolveColumnIndex(headers, config.columns.notes);
  const categoryIdx = resolveColumnIndex(headers, config.columns.category);
  const currencyIdx = resolveColumnIndex(headers, config.columns.currency);
  const externalIdIdx = resolveColumnIndex(headers, config.columns.externalId);
  const sourceAccountIdx = resolveColumnIndex(headers, config.columns.sourceAccount);
  const debitAccountIdx = resolveColumnIndex(headers, config.columns.debitAccount);
  const creditAccountIdx = resolveColumnIndex(headers, config.columns.creditAccount);
  const debitCurrencyIdx = resolveColumnIndex(headers, config.columns.debitCurrency);
  const creditCurrencyIdx = resolveColumnIndex(headers, config.columns.creditCurrency);

  if (dateIdx === -1) {
    return { error: "Date column not found in CSV headers" };
  }
  if (config.amountMode === "signed" && amountIdx === -1) {
    return { error: "Amount column not found in CSV headers" };
  }
  if (config.amountMode === "split" && debitIdx === -1 && creditIdx === -1) {
    return { error: "Debit/Credit columns not found in CSV headers" };
  }

  const headerCurrency =
    currencyFromHeader(headers[amountIdx]) ??
    currencyFromHeader(headers[debitIdx]) ??
    currencyFromHeader(headers[creditIdx]);

  const skipPatterns = (config.skipRowPatterns ?? []).map((p) => p.toLowerCase());
  const normalizedRows: NormalizedImportRow[] = [];
  const sourceAccountSet = new Set<string>();
  const currencyCounts = new Map<string, number>();
  const warnings: string[] = [];
  let skippedRows = 0;

  const cell = (row: string[], idx: number): string => (idx >= 0 && idx < row.length ? (row[idx] ?? "").trim() : "");

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i]!;
    const rowNumber = headerIndex + i + 2; // 1-based line estimate

    const firstCellLower = (row.find((value) => value.length > 0) ?? "").toLowerCase();
    if (!firstCellLower || skipPatterns.some((pattern) => firstCellLower.includes(pattern))) {
      skippedRows++;
      continue;
    }

    const parsedDate = parseFlexibleDate(cell(row, dateIdx), config.dateFormat);
    if (!parsedDate) {
      skippedRows++;
      continue;
    }

    // Collect source account labels before filtering so the UI can show all available source accounts.
    const singleAccount = cell(row, sourceAccountIdx) || null;
    const debitAccount = cell(row, debitAccountIdx) || null;
    const creditAccount = cell(row, creditAccountIdx) || null;
    if (singleAccount) sourceAccountSet.add(singleAccount);
    if (debitAccount) sourceAccountSet.add(debitAccount);
    if (creditAccount) sourceAccountSet.add(creditAccount);

    let amountMinor: number | null = null;
    let rowCurrency = normalizeCurrencyCode(cell(row, currencyIdx)) ?? headerCurrency;
    let rowSourceAccount = singleAccount;

    if (config.amountMode === "signed") {
      amountMinor = parseFlexibleAmountMinor(cell(row, amountIdx), minorUnit, config.decimalSeparator);
      if (amountMinor !== null && config.invertSign) {
        amountMinor = -amountMinor;
      }
      if (options.sourceAccountFilter && rowSourceAccount && rowSourceAccount !== options.sourceAccountFilter) {
        skippedRows++;
        continue;
      }
    } else {
      const debitRaw = parseFlexibleAmountMinor(cell(row, debitIdx), minorUnit, config.decimalSeparator);
      const creditRaw = parseFlexibleAmountMinor(cell(row, creditIdx), minorUnit, config.decimalSeparator);
      const debitAbs = debitRaw !== null ? Math.abs(debitRaw) : 0;
      const creditAbs = creditRaw !== null ? Math.abs(creditRaw) : 0;

      if (debitAbs > 0 && creditAbs > 0) {
        // Dual-side row (e.g. Zenmoney transfer between two accounts).
        if (options.sourceAccountFilter) {
          if (debitAccount === options.sourceAccountFilter) {
            amountMinor = -debitAbs;
            rowSourceAccount = debitAccount;
            rowCurrency = normalizeCurrencyCode(cell(row, debitCurrencyIdx)) ?? rowCurrency;
          } else if (creditAccount === options.sourceAccountFilter) {
            amountMinor = creditAbs;
            rowSourceAccount = creditAccount;
            rowCurrency = normalizeCurrencyCode(cell(row, creditCurrencyIdx)) ?? rowCurrency;
          } else {
            skippedRows++;
            continue;
          }
        } else {
          // Without an account filter, skip internal dual-account transfer rows to avoid double counting.
          skippedRows++;
          continue;
        }
      } else if (debitAbs > 0) {
        rowSourceAccount = debitAccount ?? singleAccount;
        if (options.sourceAccountFilter && rowSourceAccount !== options.sourceAccountFilter) {
          skippedRows++;
          continue;
        }
        amountMinor = -debitAbs;
        rowCurrency = normalizeCurrencyCode(cell(row, debitCurrencyIdx)) ?? rowCurrency;
      } else if (creditAbs > 0) {
        rowSourceAccount = creditAccount ?? singleAccount;
        if (options.sourceAccountFilter && rowSourceAccount !== options.sourceAccountFilter) {
          skippedRows++;
          continue;
        }
        amountMinor = creditAbs;
        rowCurrency = normalizeCurrencyCode(cell(row, creditCurrencyIdx)) ?? rowCurrency;
      }
    }

    if (amountMinor === null || amountMinor === 0) {
      skippedRows++;
      continue;
    }

    if (rowCurrency) {
      currencyCounts.set(rowCurrency, (currencyCounts.get(rowCurrency) ?? 0) + 1);
    }

    const description = clampText(cell(row, descIdx), MAX_TRANSACTION_DESCRIPTION_LENGTH);
    const merchant = clampText(cell(row, merchantIdx), MAX_TRANSACTION_MERCHANT_LENGTH);
    const notes = clampText(cell(row, notesIdx), MAX_NOTES_LENGTH);
    const categoryName = clampText(cell(row, categoryIdx), MAX_CATEGORY_NAME_LENGTH);
    const externalId = clampText(cell(row, externalIdIdx), 120);

    normalizedRows.push({
      externalId,
      type: amountMinor < 0 ? "expense" : "income",
      amountMinor,
      currencyCode: rowCurrency,
      bookedOn: parsedDate.bookedOn,
      occurredAt: parsedDate.occurredAt,
      description: description ?? merchant,
      merchant,
      notes,
      categoryName,
      sourceAccount: rowSourceAccount,
      rowNumber,
    });
  }

  let detectedCurrency: string | null = null;
  let maxCurrencyCount = 0;
  for (const [code, count] of currencyCounts) {
    if (count > maxCurrencyCount) {
      maxCurrencyCount = count;
      detectedCurrency = code;
    }
  }

  if (normalizedRows.length === 0) {
    warnings.push("No valid non-zero transactions found with the selected template.");
  }

  return {
    resolvedTemplateId: options.templateId,
    rows: normalizedRows,
    detectedCurrency,
    sourceAccounts: [...sourceAccountSet].sort(),
    skippedRows,
    warnings,
    headers,
    sampleRows,
    effectiveCsvConfig: { ...config, delimiter },
  };
}
