"use client";

import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { ToggleButton } from "@/components/ui/toggle-button";
import type { ActionResponse } from "@/lib/types";
import { MIN_PASSWORD_LENGTH, isValidationErrorCode, type ValidationErrorCode } from "@/lib/validation";

export type FormErrorCode =
  | "emailTaken"
  | "invalidCredentials"
  | "currentPasswordInvalid"
  | "registrationClosed"
  | "network"
  | "generic";
export type AuthNotice = "passwordChanged" | "profileDeleted";

/** Narrows the `?notice=` that the profile page adds to /login after ending the session. */
export function authNoticeFor(param: string | undefined): AuthNotice | null {
  return param === "passwordChanged" || param === "profileDeleted" ? param : null;
}

/** Gives back a function that turns an error code into a message in the user's language. */
export function useAuthErrorText() {
  const t = useTranslations("auth.errors");
  return (code: ValidationErrorCode | FormErrorCode) => t(code, { min: MIN_PASSWORD_LENGTH });
}

/** Keeps the first translatable server validation error per field. */
export function serverFieldErrors(errors: ActionResponse["errors"]): Partial<Record<string, ValidationErrorCode>> {
  if (!errors) return {};
  return Object.fromEntries(
    Object.entries(errors)
      .map(([field, codes]) => [field, codes?.find(isValidationErrorCode)] as const)
      .filter(([, code]) => code),
  );
}

/** Picks the top-of-form error code when sign-in or sign-up fails. */
export function formErrorFor(result: ActionResponse): FormErrorCode {
  if (result.status === 401) return "invalidCredentials";
  if (result.status === 403) return "registrationClosed";
  if (result.status === 409) return "emailTaken";
  if (result.status === undefined && !result.errors) return "network";
  return "generic";
}

export function PasswordVisibilityButton({ visible, onToggle }: { visible: boolean; onToggle: () => void }) {
  const t = useTranslations();
  const Icon = visible ? EyeOff : Eye;
  return (
    <ToggleButton
      label={t("auth.showPassword")}
      pressed={visible}
      onPressedChange={onToggle}
      variant="plain"
      size="inline"
    >
      <Icon size={17} aria-hidden />
    </ToggleButton>
  );
}
