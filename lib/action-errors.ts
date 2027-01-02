import { DrizzleQueryError } from "drizzle-orm";

import { MoneyRangeError } from "@/lib/server/validation";
import type { ActionResponse } from "@/lib/types";

/** Domain error carrying an HTTP-like status code for server actions and pages. */
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Extracts the PostgreSQL error code from a DrizzleQueryError when present. */
export function pgErrorCode(error: unknown): string | undefined {
  if (!(error instanceof DrizzleQueryError)) return undefined;
  const cause = error.cause;
  if (typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string") {
    return cause.code;
  }
  return undefined;
}

/** Turns a server error inside a server action into a consistent ActionResponse. */
export function serverActionFailure(error: unknown, action: string): ActionResponse {
  if (error instanceof AppError) {
    return { success: false, message: error.message, status: error.status };
  }
  if (error instanceof MoneyRangeError) {
    return { success: false, message: error.message, status: 422 };
  }
  console.error(`${action}: failed:`, error);
  return { success: false, message: "An unexpected server error occurred.", status: 500 };
}
