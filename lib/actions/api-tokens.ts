"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import { findAccessibleAccount } from "@/lib/server/db/accounts";
import { createUserApiToken, deleteUserApiToken } from "@/lib/server/db/api-tokens";
import type { ActionResponse, ApiTokenSummary } from "@/lib/types";

/** Creates a personal bearer token for quick-add webhooks (e.g. Apple Pay iOS Shortcuts). Returns raw secret once. */
export async function createApiTokenAction(input: {
  name: string;
  defaultAccountId: string | null;
}): Promise<ActionResponse & { token?: ApiTokenSummary; rawToken?: string }> {
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80),
      defaultAccountId: z.uuid().nullable(),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { success: false, message: "Enter a valid token name", status: 400 };
  }

  let result: { token: ApiTokenSummary; rawToken: string };
  try {
    const user = await requireUser();
    let defaultAccountId: string | null = null;
    if (parsed.data.defaultAccountId) {
      const account = await findAccessibleAccount(parsed.data.defaultAccountId, user.id);
      if (!account || account.isArchived) {
        return { success: false, message: "Default account not available", status: 404 };
      }
      defaultAccountId = account.id;
    }
    const { row, rawToken } = await createUserApiToken(user.id, parsed.data.name, defaultAccountId);
    result = {
      rawToken,
      token: {
        id: row.id,
        name: row.name,
        defaultAccountId: row.defaultAccountId,
        lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      },
    };
  } catch (error) {
    return serverActionFailure(error, "createApiTokenAction");
  }

  refresh();
  return { success: true, message: "Webhook token created", ...result };
}

/** Revokes and permanently deletes one of the current user's API tokens. */
export async function deleteApiTokenAction(tokenId: string): Promise<ActionResponse> {
  if (!z.uuid().safeParse(tokenId).success) {
    return { success: false, message: "Invalid token ID", status: 400 };
  }

  try {
    const user = await requireUser();
    const deleted = await deleteUserApiToken(tokenId, user.id);
    if (!deleted) return { success: false, message: "Token not found", status: 404 };
  } catch (error) {
    return serverActionFailure(error, "deleteApiTokenAction");
  }

  refresh();
  return { success: true, message: "Webhook token revoked" };
}
