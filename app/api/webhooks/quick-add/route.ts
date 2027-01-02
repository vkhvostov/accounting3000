import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { parseFlexibleAmountMinor } from "@/lib/import/csv";
import { matchCategorizationRule } from "@/lib/import/rules";
import type { CategorizationRule, RuleMatchField, RuleTransactionType } from "@/lib/import/types";
import { normalizeTags } from "@/lib/planning";
import { findAccessibleAccount, listAccounts } from "@/lib/server/db/accounts";
import { authenticateApiToken } from "@/lib/server/db/api-tokens";
import { listCategories } from "@/lib/server/db/categories";
import { listCategorizationRules } from "@/lib/server/db/categorization-rules";
import { getDb } from "@/lib/server/db/client";
import { listCurrencies } from "@/lib/server/db/currencies";
import { transactions } from "@/lib/server/db/schema";
import { insertTransaction } from "@/lib/server/db/transactions";
import { isDateOnly, isUuid, TEXT_LIMITS } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

const webhookPayloadSchema = z.object({
  amount: z.union([z.number(), z.string()]).optional(),
  amountMinor: z.number().int().optional(),
  type: z.enum(["expense", "income"]).optional(),
  account: z.string().trim().min(1).max(120).optional(),
  accountId: z.uuid().optional(),
  merchant: z.string().trim().max(TEXT_LIMITS.merchant).optional().nullable(),
  description: z.string().trim().max(TEXT_LIMITS.description).optional().nullable(),
  notes: z.string().trim().max(TEXT_LIMITS.notes).optional().nullable(),
  category: z.string().trim().max(TEXT_LIMITS.categoryName).optional().nullable(),
  bookedOn: z.string().optional(),
  tags: z.union([z.string(), z.array(z.string())]).optional(),
  externalId: z.string().trim().min(1).max(120).optional(),
});

/**
 * Authenticated quick-add webhook for mobile automations (Apple Pay iOS Shortcuts, Android Tasker, Home Assistant).
 *
 * Auth: `Authorization: Bearer a3k_...`
 * Body JSON example:
 *   { "amount": "12.50", "merchant": "REWE", "account": "N26", "tags": ["apple-pay"] }
 */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return NextResponse.json({ error: "Missing Authorization: Bearer token" }, { status: 401 });
  }

  const auth = await authenticateApiToken(match[1]!);
  if (!auth) {
    return NextResponse.json({ error: "Invalid API token" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = webhookPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 });
  }
  const data = parsed.data;

  // Resolve destination account: explicit accountId/account name -> token default -> first active account.
  const activeAccounts = await listAccounts(auth.user.id, false);
  let targetAccount =
    (data.accountId ? activeAccounts.find((a) => a.id === data.accountId) : undefined) ??
    (data.account
      ? isUuid(data.account)
        ? activeAccounts.find((a) => a.id === data.account)
        : activeAccounts.find((a) => a.name.toLowerCase() === data.account!.toLowerCase())
      : undefined);

  if (!targetAccount && !data.accountId && !data.account && auth.token.defaultAccountId) {
    const fallback = await findAccessibleAccount(auth.token.defaultAccountId, auth.user.id);
    if (fallback && !fallback.isArchived) targetAccount = fallback;
  }
  if (!targetAccount && !data.accountId && !data.account) {
    targetAccount = activeAccounts[0];
  }
  if (!targetAccount) {
    return NextResponse.json({ error: "Destination account not found" }, { status: 404 });
  }

  const currencies = await listCurrencies();
  const minorUnit = currencies.find((c) => c.code === targetAccount.currencyCode)?.minorUnit ?? 2;

  let rawMinor: number | null = null;
  if (typeof data.amountMinor === "number") {
    rawMinor = Number.isSafeInteger(data.amountMinor) ? data.amountMinor : null;
  } else if (typeof data.amount === "number") {
    const scaled = Math.round(data.amount * 10 ** minorUnit);
    rawMinor = Number.isSafeInteger(scaled) ? scaled : null;
  } else if (typeof data.amount === "string") {
    rawMinor = parseFlexibleAmountMinor(data.amount, minorUnit);
  }

  if (rawMinor === null || rawMinor === 0) {
    return NextResponse.json({ error: "A non-zero amount or amountMinor is required" }, { status: 400 });
  }

  const resolvedType: "expense" | "income" =
    data.type ?? (typeof data.amountMinor === "number" && data.amountMinor > 0 ? "income" : "expense");
  const magnitude = Math.abs(rawMinor);
  const amountMinor = resolvedType === "expense" ? -magnitude : magnitude;

  const bookedOn = data.bookedOn && isDateOnly(data.bookedOn) ? data.bookedOn : new Date().toISOString().slice(0, 10);
  const merchant = data.merchant?.trim() || null;
  const description = data.description?.trim() || merchant || null;
  const notes = data.notes?.trim() || null;
  const tags = normalizeTags(data.tags);

  // Optional idempotency via externalId
  const importHash = data.externalId
    ? createHash("sha256").update(`webhook:${auth.token.id}:${data.externalId}`).digest("hex")
    : null;
  if (importHash) {
    const existing = await getDb()
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.accountId, targetAccount.id), eq(transactions.importHash, importHash)))
      .limit(1);
    if (existing[0]) {
      return NextResponse.json({ id: existing[0].id, duplicate: true }, { status: 200 });
    }
  }

  // Resolve category: explicit category ID/name -> household auto-categorization rules.
  const allCategories = await listCategories();
  let categoryId: string | null = null;
  let categoryName: string | null = null;
  if (data.category) {
    const queryLower = data.category.toLowerCase();
    const found = isUuid(data.category)
      ? allCategories.find((c) => c.id === data.category)
      : allCategories.find((c) => c.name.toLowerCase() === queryLower);
    if (found && found.types.includes(resolvedType)) {
      categoryId = found.id;
      categoryName = found.name;
    }
  }
  if (!categoryId) {
    const ruleRows = await listCategorizationRules();
    const categoriesById = new Map(
      allCategories.map((c) => [c.id, { id: c.id, name: c.name, types: c.types as ("expense" | "income")[] }]),
    );
    const rules: CategorizationRule[] = ruleRows.map((row) => ({
      id: row.id,
      pattern: row.pattern,
      matchField: row.matchField as RuleMatchField,
      transactionType: row.transactionType as RuleTransactionType,
      categoryId: row.categoryId,
      priority: row.priority,
      createdAt: row.createdAt.toISOString(),
    }));
    const matched = matchCategorizationRule(
      { type: resolvedType, merchant, description, notes },
      rules,
      categoriesById,
    );
    if (matched) {
      categoryId = matched.id;
      categoryName = matched.name;
    }
  }

  const inserted = await insertTransaction({
    accountId: targetAccount.id,
    categoryId,
    createdById: auth.user.id,
    type: resolvedType,
    amountMinor,
    description,
    merchant,
    notes,
    tags,
    bookedOn,
    occurredAt: new Date(),
    importHash,
  });

  return NextResponse.json(
    {
      id: inserted?.id,
      accountId: targetAccount.id,
      accountName: targetAccount.name,
      currencyCode: targetAccount.currencyCode,
      type: resolvedType,
      amountMinor,
      categoryId,
      categoryName,
      bookedOn,
      tags,
    },
    { status: 201 },
  );
}
