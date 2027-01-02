const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
const REPORT_TYPES = ["expense", "income"] as const;
const GRANULARITIES = ["day", "week", "month"] as const;
const MILLISECONDS_PER_DAY = 86_400_000;
const MAX_ANALYTICS_RANGE_DAYS = 1827;

/** Maximum lengths of text fields (UTF-16 units, after trimming). Mirrored in lib/validation.ts. */
export const TEXT_LIMITS = {
  email: 254,
  displayName: 100,
  accountName: 100,
  institution: 100,
  accountRef: 50,
  categoryName: 80,
  categoryIcon: 100,
  description: 500,
  merchant: 100,
  notes: 2000,
} as const;

export type ReportType = (typeof REPORT_TYPES)[number];
export type Granularity = (typeof GRANULARITIES)[number];

export type AnalyticsFilters = {
  from: string;
  to: string;
  accountId?: string;
  categoryId?: string;
  type?: ReportType;
};

/** A monetary result cannot be represented by the integer number contract. */
export class MoneyRangeError extends RangeError {
  constructor() {
    super("Monetary total exceeds the safe integer range");
    this.name = "MoneyRangeError";
  }
}

/** Converts an exact SQL/BigInt monetary result without silently rounding it. */
export function toSafeMoneyNumber(value: string | bigint): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) throw new MoneyRangeError();
  return amount;
}

/** Returns whether a value is a valid UUID string. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** Returns whether a normalized email meets the registration rules. */
export function isEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !value.includes("\0") &&
    value.length <= TEXT_LIMITS.email &&
    /^\S+@\S+\.\S+$/.test(value)
  );
}

/** Returns whether a value has the three-uppercase-letter ISO 4217 format. */
export function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && CURRENCY_CODE_PATTERN.test(value);
}

/** Returns whether a value is a YYYY-MM-DD date string. */
export function isDateOnly(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= "0001-01-01" &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

/** Accepts real ISO dates or millisecond timestamps whose UTC year fits 0001–9999. */
export function isIsoTimestamp(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(
      value,
    ) ||
    !isDateOnly(value.slice(0, 10)) ||
    Number.isNaN(Date.parse(value))
  ) {
    return false;
  }
  return isDateOnly(new Date(value).toISOString().slice(0, 10));
}

/** Returns whether a value is a CSS hex color string (e.g. #2563EB). */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

/** Uses registration's character minimum and bcrypt's UTF-8 byte limit. */
export function isValidPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && Buffer.byteLength(value, "utf8") <= 72;
}

export function isReportType(value: unknown): value is ReportType {
  return REPORT_TYPES.includes(value as ReportType);
}

export function isGranularity(value: unknown): value is Granularity {
  return GRANULARITIES.includes(value as Granularity);
}

/**
 * Validates optional free text: trims it and maps blank or `null` to `null`.
 * Returns `undefined` when the input is not a string, contains NUL, or exceeds `maxLength`.
 */
export function parseOptionalText(value: unknown, maxLength: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string" || value.includes("\0")) return undefined;
  const text = value.trim();
  if (text.length > maxLength) return undefined;
  return text === "" ? null : text;
}

/** Validates required free text: returns it trimmed, or `undefined` when invalid or blank. */
export function parseRequiredText(value: unknown, maxLength: number): string | undefined {
  return parseOptionalText(value, maxLength) ?? undefined;
}

/** Returns an error message when the sign of the amount contradicts an expense or income type. */
export function signError(type: string, amountMinor: number): string | undefined {
  if (type === "expense" && amountMinor > 0) return "amountMinor must be negative for an expense";
  if (type === "income" && amountMinor < 0) return "amountMinor must be positive for an income";
  return undefined;
}

/** Validates the fields shared by regular transactions and transfers. */
export function parseEntryFields({
  description,
  bookedOn,
  notes,
  occurredAt,
}: Record<string, unknown>): { error: string } | { description: string | null; notes: string | null } {
  const descriptionText = parseOptionalText(description ?? null, TEXT_LIMITS.description);
  if (descriptionText === undefined) {
    return { error: `description must be a string of at most ${TEXT_LIMITS.description} characters or null` };
  }
  if (!isDateOnly(bookedOn)) return { error: "bookedOn must use YYYY-MM-DD format" };
  const notesText = parseOptionalText(notes ?? null, TEXT_LIMITS.notes);
  if (notesText === undefined) {
    return { error: `notes must be a string of at most ${TEXT_LIMITS.notes} characters or null` };
  }
  if (occurredAt !== undefined && occurredAt !== null && !isIsoTimestamp(occurredAt)) {
    return { error: "occurredAt must be a valid ISO 8601 timestamp or null" };
  }
  return { description: descriptionText, notes: notesText };
}

/** Validates a bounded, inclusive reporting range and optional transaction filters. */
export function parseAnalyticsFilters(query: Record<string, unknown>): AnalyticsFilters | { error: string } {
  const { from, to, accountId, categoryId, type } = query;
  if (!isDateOnly(from)) return { error: "from must be a valid YYYY-MM-DD date" };
  if (!isDateOnly(to)) return { error: "to must be a valid YYYY-MM-DD date" };
  if (from > to) return { error: "from must be on or before to" };
  if ((Date.parse(to) - Date.parse(from)) / MILLISECONDS_PER_DAY > MAX_ANALYTICS_RANGE_DAYS) {
    return { error: `Date range must not exceed ${MAX_ANALYTICS_RANGE_DAYS} days (about five years)` };
  }
  if (accountId !== undefined && !isUuid(accountId)) return { error: "accountId must be a valid UUID" };
  if (categoryId !== undefined && !isUuid(categoryId)) return { error: "categoryId must be a valid UUID" };
  if (type !== undefined && !isReportType(type)) return { error: "type must be expense or income" };
  return {
    from,
    to,
    ...(accountId === undefined ? {} : { accountId }),
    ...(categoryId === undefined ? {} : { categoryId }),
    ...(type === undefined ? {} : { type }),
  };
}
