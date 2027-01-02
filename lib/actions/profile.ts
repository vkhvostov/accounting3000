"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { serverActionFailure } from "@/lib/action-errors";
import { requireUser } from "@/lib/dal";
import { clearSessionCookie, hashPassword, verifyPassword } from "@/lib/server/auth";
import { deleteUser, findUserPasswordHash, updateUserPassword, updateUserProfile } from "@/lib/server/db/users";
import type { ActionResponse } from "@/lib/types";
import {
  MAX_DISPLAY_NAME_LENGTH,
  validateChangePassword,
  type ChangePasswordFields,
  type ValidationErrorCode,
} from "@/lib/validation";

const UpdateNameSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, { error: "displayNameRequired" satisfies ValidationErrorCode })
    .max(MAX_DISPLAY_NAME_LENGTH, { error: "displayNameTooLong" satisfies ValidationErrorCode }),
});

/** Validates the display name and saves it directly in PostgreSQL. */
export async function updateDisplayName(displayName: string): Promise<ActionResponse> {
  const parsed = UpdateNameSchema.safeParse({ displayName: String(displayName) });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const user = await requireUser();
    await updateUserProfile(user.id, parsed.data);
  } catch (error) {
    return serverActionFailure(error, "updateDisplayName");
  }

  refresh();
  return { success: true, message: "Name saved" };
}

/** Verifies the current password, updates the hash, revokes all sessions, and clears the cookie. */
export async function changePassword(fields: ChangePasswordFields): Promise<ActionResponse> {
  const values = {
    currentPassword: String(fields?.currentPassword ?? ""),
    newPassword: String(fields?.newPassword ?? ""),
    confirmPassword: String(fields?.confirmPassword ?? ""),
  };
  const errors = validateChangePassword(values);
  if (Object.keys(errors).length > 0) {
    return {
      success: false,
      message: "Validation failed",
      errors: Object.fromEntries(Object.entries(errors).map(([field, code]) => [field, [code]])),
    };
  }

  try {
    const user = await requireUser();
    const currentHash = await findUserPasswordHash(user.id);
    if (!currentHash || !(await verifyPassword(values.currentPassword, currentHash))) {
      return { success: false, message: "Current password is incorrect", status: 401 };
    }

    const nextHash = await hashPassword(values.newPassword);
    const updated = await updateUserPassword(user.id, currentHash, nextHash);
    if (!updated) {
      return { success: false, message: "Current password is incorrect", status: 401 };
    }
  } catch (error) {
    return serverActionFailure(error, "changePassword");
  }

  await clearSessionCookie();
  return { success: true, message: "Password changed" };
}

/** Permanently deletes the authenticated user and cascades all owned data. */
export async function deleteProfile(): Promise<ActionResponse> {
  try {
    const user = await requireUser();
    await deleteUser(user.id);
  } catch (error) {
    return serverActionFailure(error, "deleteProfile");
  }

  await clearSessionCookie();
  return { success: true, message: "Profile deleted" };
}
