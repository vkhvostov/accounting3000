"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import type {
  CsvTemplateConfig,
  ImportPreviewSummary,
  NormalizedImportRow,
  SavedImportTemplate,
} from "@/lib/import/types";
import {
  fetchMonobankAccounts,
  fetchMonobankTransactions,
  type MonobankAccountSummary,
} from "@/lib/server/connectors/monobank";
import {
  deleteImportTemplateById,
  findImportTemplateByName,
  insertImportTemplate,
} from "@/lib/server/db/import-templates";
import {
  commitNormalizedImport,
  importTransactionsBatch,
  previewNormalizedImport,
  type CommitImportItem,
} from "@/lib/server/db/transactions";
import { parseTransactionImport, TRANSACTION_IMPORT_MAX_BYTES } from "@/lib/server/transaction-import";
import { isDateOnly, TEXT_LIMITS } from "@/lib/server/validation";
import type { ActionResponse } from "@/lib/types";

const EXTENSIBLE_IMPORT_MAX_ROWS = 5000;

const columnSelectorSchema = z.union([
  z.string().trim().min(1).max(120),
  z.array(z.string().trim().min(1).max(120)).min(1).max(10),
  z.number().int().min(0).max(100),
]);

const csvTemplateConfigSchema: z.ZodType<CsvTemplateConfig> = z.object({
  delimiter: z.enum(["auto", ",", ";", "\t"]),
  skipRows: z.union([z.number().int().min(0).max(50), z.literal("auto")]).optional(),
  dateFormat: z.enum(["auto", "YYYY-MM-DD", "DD.MM.YYYY", "DD/MM/YYYY", "MM/DD/YYYY"]),
  decimalSeparator: z.enum(["auto", ".", ","]),
  amountMode: z.enum(["signed", "split"]),
  invertSign: z.boolean().optional(),
  skipRowPatterns: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  columns: z.object({
    date: columnSelectorSchema,
    amount: columnSelectorSchema.optional(),
    debit: columnSelectorSchema.optional(),
    credit: columnSelectorSchema.optional(),
    description: columnSelectorSchema.optional(),
    merchant: columnSelectorSchema.optional(),
    notes: columnSelectorSchema.optional(),
    category: columnSelectorSchema.optional(),
    currency: columnSelectorSchema.optional(),
    externalId: columnSelectorSchema.optional(),
    sourceAccount: columnSelectorSchema.optional(),
    debitAccount: columnSelectorSchema.optional(),
    creditAccount: columnSelectorSchema.optional(),
    debitCurrency: columnSelectorSchema.optional(),
    creditCurrency: columnSelectorSchema.optional(),
  }),
});

const normalizedRowSchema = z
  .object({
    externalId: z.string().max(120).nullable(),
    type: z.enum(["expense", "income"]),
    amountMinor: z.number().int().refine((v) => Number.isSafeInteger(v) && v !== 0),
    currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable(),
    bookedOn: z.string().refine((value) => isDateOnly(value)),
    occurredAt: z.string().datetime().nullable(),
    description: z.string().max(TEXT_LIMITS.description).nullable(),
    merchant: z.string().max(TEXT_LIMITS.merchant).nullable(),
    notes: z.string().max(TEXT_LIMITS.notes).nullable(),
    categoryName: z.string().max(TEXT_LIMITS.categoryName).nullable(),
    sourceAccount: z.string().max(120).nullable(),
    rowNumber: z.number().int().min(1),
  })
  .refine((row) => (row.type === "expense" ? row.amountMinor < 0 : row.amountMinor > 0), {
    message: "amountMinor sign must match transaction type",
  });

const commitItemSchema = z
  .object({
    importHash: z.string().regex(/^[a-f0-9]{64}$/),
    type: z.enum(["expense", "income"]),
    amountMinor: z.number().int().refine((v) => Number.isSafeInteger(v) && v !== 0),
    bookedOn: z.string().refine((value) => isDateOnly(value)),
    occurredAt: z.string().datetime().nullable(),
    description: z.string().max(TEXT_LIMITS.description).nullable(),
    merchant: z.string().max(TEXT_LIMITS.merchant).nullable(),
    notes: z.string().max(TEXT_LIMITS.notes).nullable(),
    categoryId: z.uuid().nullable(),
    categoryName: z.string().max(TEXT_LIMITS.categoryName).nullable(),
  })
  .refine((row) => (row.type === "expense" ? row.amountMinor < 0 : row.amountMinor > 0), {
    message: "amountMinor sign must match transaction type",
  });

/** Legacy single-account JSON v1 import action (kept for backwards compatibility). */
export async function importTransactions(formData: FormData): Promise<ActionResponse & { imported?: number }> {
  const accountId = formData.get("accountId");
  const file = formData.get("file");
  if (!z.uuid().safeParse(accountId).success || !(file instanceof File)) {
    return { success: false, message: "Invalid account or file", status: 400 };
  }
  if (file.size > TRANSACTION_IMPORT_MAX_BYTES) {
    return { success: false, message: "File exceeds 5 MiB", status: 413 };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(await file.text());
  } catch {
    return { success: false, message: "Malformed JSON", status: 400 };
  }

  const document = parseTransactionImport(parsedJson);
  if ("error" in document) {
    return { success: false, message: document.error, status: 400 };
  }

  let imported: number;
  try {
    const user = await requireUser();
    const result = await importTransactionsBatch(String(accountId), user.id, document);
    if ("error" in result) {
      return { success: false, message: result.error, status: result.status };
    }
    imported = result.imported;
  } catch (error) {
    return serverActionFailure(error, "importTransactions");
  }

  refresh();
  revalidatePath("/analytics");
  return { success: true, message: "Transactions imported", imported };
}

/** Evaluates deduplication and household auto-categorization rules without writing to PostgreSQL. */
export async function previewTransactionImportAction(input: {
  accountId: string;
  sourceNamespace: string;
  rows: NormalizedImportRow[];
}): Promise<ActionResponse & { preview?: ImportPreviewSummary }> {
  const parsed = z
    .object({
      accountId: z.uuid(),
      sourceNamespace: z.string().trim().min(1).max(80),
      rows: z.array(normalizedRowSchema).max(EXTENSIBLE_IMPORT_MAX_ROWS),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { success: false, message: "Invalid import preview payload", status: 400 };
  }

  try {
    const user = await requireUser();
    const result = await previewNormalizedImport(
      parsed.data.accountId,
      user.id,
      parsed.data.rows,
      parsed.data.sourceNamespace,
    );
    if ("error" in result) {
      return { success: false, message: result.error, status: result.status };
    }
    return { success: true, message: "Preview ready", preview: result };
  } catch (error) {
    return serverActionFailure(error, "previewTransactionImportAction");
  }
}

/** Atomically commits selected normalized import rows with deduplication and optional category creation. */
export async function commitTransactionImportAction(input: {
  accountId: string;
  items: CommitImportItem[];
  createMissingCategories: boolean;
}): Promise<ActionResponse & { imported?: number; skippedDuplicates?: number; createdCategories?: number }> {
  const parsed = z
    .object({
      accountId: z.uuid(),
      items: z.array(commitItemSchema).min(1).max(EXTENSIBLE_IMPORT_MAX_ROWS),
      createMissingCategories: z.boolean(),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { success: false, message: "Invalid import rows", status: 400 };
  }

  let outcome: { imported: number; skippedDuplicates: number; createdCategories: number };
  try {
    const user = await requireUser();
    const result = await commitNormalizedImport(parsed.data.accountId, user.id, parsed.data.items, {
      createMissingCategories: parsed.data.createMissingCategories,
    });
    if ("error" in result) {
      return { success: false, message: result.error, status: result.status };
    }
    outcome = result;
  } catch (error) {
    return serverActionFailure(error, "commitTransactionImportAction");
  }

  refresh();
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/categories");
  revalidatePath("/analytics");
  return {
    success: true,
    message: "Transactions imported",
    ...outcome,
  };
}

/** Saves a reusable household CSV import template for any bank or broker format. */
export async function saveImportTemplateAction(
  name: string,
  config: CsvTemplateConfig,
): Promise<ActionResponse & { template?: SavedImportTemplate }> {
  const parsedName = z.string().trim().min(1).max(80).safeParse(name);
  const parsedConfig = csvTemplateConfigSchema.safeParse(config);
  if (!parsedName.success || !parsedConfig.success) {
    return { success: false, message: "Invalid template name or column mapping", status: 400 };
  }

  let template: SavedImportTemplate;
  try {
    const user = await requireUser();
    const existing = await findImportTemplateByName(parsedName.data);
    if (existing) {
      return { success: false, message: "A template with this name already exists", status: 409 };
    }
    const row = await insertImportTemplate({
      name: parsedName.data,
      format: "csv",
      config: parsedConfig.data as unknown as Record<string, unknown>,
      createdById: user.id,
    });
    template = {
      id: row.id,
      name: row.name,
      format: "csv",
      config: row.config as unknown as CsvTemplateConfig,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    return serverActionFailure(error, "saveImportTemplateAction");
  }

  refresh();
  return { success: true, message: "Template saved", template };
}

/** Deletes a saved custom import template. */
export async function deleteImportTemplateAction(templateId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(templateId).success) {
    return { success: false, message: "Invalid template ID", status: 400 };
  }

  try {
    await requireUser();
    const deleted = await deleteImportTemplateById(templateId);
    if (!deleted) return { success: false, message: "Template not found", status: 404 };
  } catch (error) {
    return serverActionFailure(error, "deleteImportTemplateAction");
  }

  refresh();
  return { success: true, message: "Template deleted" };
}

/** Loads available cards/accounts from Monobank Personal API (token is used transiently and never stored). */
export async function loadMonobankAccountsAction(
  token: string,
): Promise<ActionResponse & { clientName?: string; accounts?: MonobankAccountSummary[] }> {
  try {
    await requireUser();
    const result = await fetchMonobankAccounts(token);
    if ("error" in result) {
      return { success: false, message: result.error, status: result.status };
    }
    return {
      success: true,
      message: "Monobank accounts loaded",
      clientName: result.clientName,
      accounts: result.accounts,
    };
  } catch (error) {
    return serverActionFailure(error, "loadMonobankAccountsAction");
  }
}

/** Fetches a Monobank statement window and runs the shared deduplication + rules preview pipeline. */
export async function previewMonobankImportAction(input: {
  token: string;
  monobankAccountId: string;
  currencyCode: string;
  fromIsoDate: string;
  toIsoDate: string;
  destinationAccountId: string;
}): Promise<ActionResponse & { preview?: ImportPreviewSummary }> {
  const parsed = z
    .object({
      token: z.string().trim().min(10).max(200),
      monobankAccountId: z.string().trim().min(1).max(120),
      currencyCode: z.string().regex(/^[A-Z]{3}$/),
      fromIsoDate: z.string().refine((value) => isDateOnly(value)),
      toIsoDate: z.string().refine((value) => isDateOnly(value)),
      destinationAccountId: z.uuid(),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { success: false, message: "Invalid Monobank sync parameters", status: 400 };
  }

  try {
    const user = await requireUser();
    const fetched = await fetchMonobankTransactions(parsed.data);
    if ("error" in fetched) {
      return { success: false, message: fetched.error, status: fetched.status };
    }
    const preview = await previewNormalizedImport(
      parsed.data.destinationAccountId,
      user.id,
      fetched.rows,
      "monobank-api",
    );
    if ("error" in preview) {
      return { success: false, message: preview.error, status: preview.status };
    }
    return { success: true, message: "Monobank preview ready", preview };
  } catch (error) {
    return serverActionFailure(error, "previewMonobankImportAction");
  }
}
