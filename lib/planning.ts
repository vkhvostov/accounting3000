export const RECURRING_CADENCES = ["weekly", "biweekly", "monthly", "quarterly", "yearly"] as const;
export type RecurringCadence = (typeof RECURRING_CADENCES)[number];

export const MAX_TAGS_PER_TRANSACTION = 10;
export const MAX_TAG_LENGTH = 32;

/** Number of days in a given Gregorian calendar month (1-indexed month). */
function daysInUtcMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function formatUtcIsoDate(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month1Based).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Advances a `YYYY-MM-DD` date by one recurring cadence step.
 * Clamps month/year jumps to the last valid day of the destination month (e.g. Jan 31 + monthly -> Feb 28).
 */
export function advanceRecurringDate(isoDate: string, cadence: RecurringCadence): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new RangeError(`Invalid ISO date: ${isoDate}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (cadence === "weekly" || cadence === "biweekly") {
    const deltaDays = cadence === "weekly" ? 7 : 14;
    const next = new Date(Date.UTC(year, month - 1, day + deltaDays));
    return next.toISOString().slice(0, 10);
  }

  const monthDelta = cadence === "monthly" ? 1 : cadence === "quarterly" ? 3 : 12;
  const zeroBasedMonth = month - 1 + monthDelta;
  const targetYear = year + Math.floor(zeroBasedMonth / 12);
  const targetMonth = ((zeroBasedMonth % 12) + 12) % 12 + 1;
  const clampedDay = Math.min(day, daysInUtcMonth(targetYear, targetMonth));
  return formatUtcIsoDate(targetYear, targetMonth, clampedDay);
}

/**
 * Normalizes comma- or space-separated tags (e.g. `"#Vacation, tax-2026"` -> `["vacation", "tax-2026"]`).
 * Keeps Unicode letters, digits, hyphens, and underscores; deduplicates and caps count/length.
 */
export function normalizeTags(input: string | readonly string[] | null | undefined): string[] {
  if (!input) return [];
  const rawParts = typeof input === "string" ? input.split(/[\s,;]+/) : input;
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of rawParts) {
    const cleaned = String(part)
      .trim()
      .replace(/^#+/, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_TAG_LENGTH);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= MAX_TAGS_PER_TRANSACTION) break;
  }

  return result;
}

/** Formats normalized tags for a text input field. */
export function formatTagsInput(tags: readonly string[] | undefined): string {
  return tags && tags.length > 0 ? tags.join(", ") : "";
}

/** Computes rounded integer budget utilization percentage (clamped >= 0). */
export function budgetProgressPercent(spentMinor: number, limitMinor: number): number {
  if (limitMinor <= 0 || spentMinor <= 0) return 0;
  return Math.round((spentMinor / limitMinor) * 100);
}
