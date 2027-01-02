import { createHash } from "node:crypto";

import type { NormalizedImportRow } from "../import/types";

function normalizeFingerprintText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim()
    .slice(0, 80);
}

/**
 * Computes deterministic SHA-256 deduplication hashes for a batch of normalized import rows.
 *
 * - Rows with a provider `externalId` (e.g. Monobank API id, bank reference) hash on `(sourceNamespace, externalId)`.
 * - Rows without an external ID hash on `(bookedOn, amountMinor, normalized merchant/description, occurrenceIndex)`,
 *   so two identical purchases on the same day both import cleanly while overlapping CSV re-uploads still deduplicate.
 */
export function computeImportHashes(rows: NormalizedImportRow[], sourceNamespace: string): string[] {
  const occurrences = new Map<string, number>();

  return rows.map((row) => {
    if (row.externalId && row.externalId.trim().length > 0) {
      return createHash("sha256")
        .update(`ext:${sourceNamespace}:${row.externalId.trim()}`)
        .digest("hex");
    }
    const label = normalizeFingerprintText(row.merchant || row.description);
    const baseKey = `${row.bookedOn}|${row.amountMinor}|${label}`;
    const count = (occurrences.get(baseKey) ?? 0) + 1;
    occurrences.set(baseKey, count);
    return createHash("sha256").update(`row:${baseKey}#${count}`).digest("hex");
  });
}
