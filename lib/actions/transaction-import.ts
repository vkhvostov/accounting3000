"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import { importTransactionsBatch } from "@/lib/server/db/transactions";
import { parseTransactionImport, TRANSACTION_IMPORT_MAX_BYTES } from "@/lib/server/transaction-import";
import type { ActionResponse } from "@/lib/types";

/** Validates the uploaded JSON document and atomically inserts the transactions into PostgreSQL. */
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
