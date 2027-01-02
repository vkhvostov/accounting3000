"use client";

import { ChevronLeft, LockKeyhole, Mail, Pencil, Trash2, UserRound, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useId, useState, type ReactNode } from "react";

import { formErrorFor, serverFieldErrors, useAuthErrorText } from "@/components/auth/form-parts";
import { ChangePasswordButton, DeleteProfileButton } from "@/components/profile/profile-row-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormAlert } from "@/components/ui/form-alert";
import { useAnnounce } from "@/components/ui/live-status";
import { Modal } from "@/components/ui/modal";
import { TextField } from "@/components/ui/text-field";
import { UserAvatar } from "@/components/ui/user-avatar";
import { updateDisplayName } from "@/lib/actions/profile";
import type { ActionResponse, User } from "@/lib/types";
import { MAX_DISPLAY_NAME_LENGTH, validateDisplayName, type ValidationErrorCode } from "@/lib/validation";

/**
 * Profile header card and account details (display name, email, password, and deletion).
 */
export function ProfileDetails({ user }: { user: User }) {
  const t = useTranslations();
  const [isEditingName, setIsEditingName] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);

  return (
    <div className="mx-auto w-full max-w-4xl pt-2">
      <div className="min-w-0 max-lg:sr-only lg:mb-6">
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">{t("nav.profile")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("profile.subtitle")}</p>
      </div>

      <Card as="section" className="mb-5 overflow-hidden">
        <div className="relative h-[110px] bg-(image:--grad) lg:h-[120px]">
          <Link
            href="/more"
            className="absolute start-4 top-4 flex size-9 items-center justify-center rounded-[10px] bg-white/15 text-white transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none lg:hidden"
          >
            <ChevronLeft size={18} aria-hidden />
            <span className="sr-only">{t("nav.back")}</span>
          </Link>
        </div>
        <div className="flex flex-col items-start gap-3 px-4 pt-[18px] pb-[22px] lg:flex-row lg:gap-[22px] lg:px-7">
          <div className="relative -mt-14 shrink-0 lg:-mt-16">
            <UserAvatar
              displayName={user.displayName}
              alt={t("profile.photoAlt", { name: user.displayName })}
              className="size-20 border-4 border-card bg-primary text-[26px] font-bold text-primary-foreground shadow-[0_10px_28px_rgba(8,14,25,.3)] lg:size-[104px] lg:text-[32px]"
            />
          </div>
          <div className="min-w-0 flex-1 lg:pt-1.5">
            <div className="text-lg font-bold break-words lg:text-[22px]">{user.displayName}</div>
            <div className="mt-0.5 text-xs wrap-anywhere text-muted-foreground lg:mt-[5px] lg:text-sm">
              {user.email}
            </div>
          </div>
        </div>
      </Card>

      <Card as="section" aria-labelledby="profile-info" className="min-w-0 p-[18px] lg:p-6">
        <h2 id="profile-info" className="mb-1.5 text-base font-semibold">
          {t("profile.profileInfo")}
        </h2>
        <div>
          <InfoRow
            icon={UserRound}
            label={t("profile.name")}
            action={
              <button
                type="button"
                onClick={() => setIsEditingName(true)}
                className="flex cursor-pointer items-center gap-[5px] rounded-[6px] text-[13px] font-semibold text-primary hover:opacity-80 focus-ring dark:text-accent-foreground"
              >
                <Pencil size={13} aria-hidden />
                {t("profile.edit")}
              </button>
            }
          >
            {user.displayName}
          </InfoRow>
          <InfoRow icon={Mail} label={t("profile.email")}>
            {user.email}
          </InfoRow>
          <InfoRow icon={LockKeyhole} label={t("auth.fields.password")} action={<ChangePasswordButton />}>
            <span aria-hidden>••••••••••••</span>
          </InfoRow>
          <InfoRow icon={Trash2} label={t("profile.deleteProfile.title")} action={<DeleteProfileButton />}>
            <span className="font-normal text-muted-foreground">{t("profile.deleteProfile.description")}</span>
          </InfoRow>
        </div>
      </Card>

      <Modal
        open={isEditingName}
        title={t("profile.nameDialog.title")}
        onClose={() => setIsEditingName(false)}
        busy={isSavingName}
      >
        {isEditingName && (
          <NameForm
            displayName={user.displayName}
            onDone={() => setIsEditingName(false)}
            onPendingChange={setIsSavingName}
          />
        )}
      </Modal>
    </div>
  );
}

/** One row of the Profile Information card; `action` is an optional button at its end. */
function InfoRow({
  icon: Icon,
  label,
  action,
  children,
}: {
  icon: LucideIcon;
  label: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-border py-[11px] last:border-b-0 lg:gap-3.5 lg:py-3.5">
      <span className="flex size-[38px] shrink-0 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">
        <Icon size={17} aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-[11px] font-semibold tracking-[.05em] text-muted-foreground uppercase">{label}</div>
        <div className="mt-0.5 text-[13px] font-medium wrap-anywhere lg:text-sm">{children}</div>
      </div>
      {action && <div className="ms-auto shrink-0">{action}</div>}
    </div>
  );
}

type NameFormState = {
  fieldError: ValidationErrorCode | { message: string } | null;
  error: "network" | "generic" | null;
};

const initialNameState: NameFormState = { fieldError: null, error: null };

/** Display-name form in the edit dialog: saves with the updateDisplayName action. */
function NameForm({
  displayName,
  onDone,
  onPendingChange,
}: {
  displayName: string;
  onDone: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const t = useTranslations();
  const errorText = useAuthErrorText();
  const announce = useAnnounce();
  const fieldId = useId();
  const [value, setValue] = useState(displayName);

  const [submission, submitAction, isPending] = useActionState(
    async (_prev: NameFormState, submitted: string): Promise<NameFormState> => {
      const validationError = validateDisplayName(submitted);
      if (validationError) return { fieldError: validationError, error: null };
      let result: ActionResponse;
      try {
        result = await updateDisplayName(submitted);
      } catch {
        return { fieldError: null, error: "network" };
      }
      if (result.success) {
        announce(t("profile.announcements.nameSaved"));
        onDone();
        return initialNameState;
      }
      const code = serverFieldErrors(result.errors).displayName;
      if (code) return { fieldError: code, error: null };
      if (result.status === 400) return { fieldError: { message: result.message }, error: null };
      return { fieldError: null, error: formErrorFor(result) === "network" ? "network" : "generic" };
    },
    initialNameState,
  );
  const { fieldError, error } = submission;

  useEffect(() => {
    onPendingChange(isPending);
    return () => onPendingChange(false);
  }, [isPending, onPendingChange]);

  useEffect(() => {
    if (!isPending && fieldError) document.getElementById(fieldId)?.focus();
  }, [submission, fieldError, fieldId, isPending]);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(() => submitAction(value));
      }}
    >
      <fieldset disabled={isPending}>
        <FormAlert message={error && errorText(error)} />
        <TextField
          id={fieldId}
          data-autofocus
          label={t("profile.name")}
          type="text"
          required
          autoComplete="name"
          maxLength={MAX_DISPLAY_NAME_LENGTH}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          error={fieldError ? (typeof fieldError === "string" ? errorText(fieldError) : fieldError.message) : undefined}
        />
        <div className="flex gap-3">
          <Button variant="outline" onClick={onDone}>
            {t("common.cancel")}
          </Button>
          <Button type="submit">{isPending ? t("profile.nameDialog.saving") : t("profile.nameDialog.save")}</Button>
        </div>
      </fieldset>
    </form>
  );
}
