"use server";

import { z } from "zod";

import { pgErrorCode, serverActionFailure } from "@/lib/action-errors";
import {
  createSession,
  hashPassword,
  isRegistrationAllowed,
  revokeCurrentSession,
  verifyPassword,
} from "@/lib/server/auth";
import { createUser, findUserByEmail } from "@/lib/server/db/users";
import type { ActionResponse } from "@/lib/types";
import {
  MAX_DISPLAY_NAME_LENGTH,
  MAX_PASSWORD_BYTES,
  MIN_PASSWORD_LENGTH,
  passwordByteLength,
  type ValidationErrorCode,
} from "@/lib/validation";

const SignInSchema = z.object({
  email: z.email({ error: "emailInvalid" satisfies ValidationErrorCode }),
  password: z.string().min(1, { error: "passwordRequired" satisfies ValidationErrorCode }),
});

const SignUpSchema = z.object({
  email: z.email({ error: "emailInvalid" satisfies ValidationErrorCode }),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, { error: "passwordTooShort" satisfies ValidationErrorCode })
    .refine((p) => passwordByteLength(p) <= MAX_PASSWORD_BYTES, {
      error: "passwordTooLong" satisfies ValidationErrorCode,
    }),
  displayName: z
    .string()
    .trim()
    .min(1, { error: "displayNameRequired" satisfies ValidationErrorCode })
    .max(MAX_DISPLAY_NAME_LENGTH, { error: "displayNameTooLong" satisfies ValidationErrorCode }),
});

export type SignInInput = z.infer<typeof SignInSchema>;
export type SignUpInput = z.infer<typeof SignUpSchema>;

/** Validates credentials, logs the user in, and starts a session. */
export async function signIn(data: SignInInput): Promise<ActionResponse> {
  const parsed = SignInSchema.safeParse({
    email: String(data?.email ?? "").trim().toLowerCase(),
    password: String(data?.password ?? ""),
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    const user = await findUserByEmail(parsed.data.email);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      return { success: false, message: "Invalid email or password", status: 401 };
    }

    await createSession(user.id);
    return {
      success: true,
      message: "Signed in successfully",
      user: { id: user.id, email: user.email, displayName: user.displayName },
    };
  } catch (error) {
    return serverActionFailure(error, "signIn");
  }
}

/** Validates input, registers a new user when registration is enabled, and starts a session. */
export async function signUp(data: SignUpInput): Promise<ActionResponse> {
  const parsed = SignUpSchema.safeParse({
    email: String(data?.email ?? "").trim().toLowerCase(),
    password: String(data?.password ?? ""),
    displayName: String(data?.displayName ?? ""),
  });
  if (!parsed.success) {
    return {
      success: false,
      message: "Validation failed",
      errors: z.flattenError(parsed.error).fieldErrors as Record<string, string[]>,
    };
  }

  try {
    if (!(await isRegistrationAllowed())) {
      return { success: false, message: "Registration is disabled", status: 403 };
    }

    const existing = await findUserByEmail(parsed.data.email);
    if (existing) {
      return { success: false, message: "An account with this email already exists", status: 409 };
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const user = await createUser(parsed.data.email, passwordHash, parsed.data.displayName);
    if (!user) {
      return { success: false, message: "Failed to create account", status: 500 };
    }

    await createSession(user.id);
    return {
      success: true,
      message: "Account created successfully",
      user,
    };
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return { success: false, message: "An account with this email already exists", status: 409 };
    }
    return serverActionFailure(error, "signUp");
  }
}

/** Revokes the current session in PostgreSQL and clears the session cookie. */
export async function signOut(): Promise<ActionResponse> {
  await revokeCurrentSession();
  return { success: true, message: "Signed out" };
}
