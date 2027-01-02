"use client";

import { Archive, ArchiveRestore, Pencil, Scale, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { AccountForm } from "@/components/accounts/account-form";
import { formErrorFor } from "@/components/auth/form-parts";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormAlert } from "@/components/ui/form-alert";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnounce } from "@/components/ui/live-status";
import { Modal } from "@/components/ui/modal";
import { TextField } from "@/components/ui/text-field";
import { deleteAccount, reconcileAccountBalance, setAccountArchived } from "@/lib/actions/accounts";
import type { Account } from "@/lib/types";
import { amountInputValue, filterAmountInput, toMinorUnits, type AccountErrorCode } from "@/lib/validation";

export function AccountRowActions({
  account,
  minorUnit,
  balanceMinor,
  formattedBalance,
  currentUserId,
  headingId,
}: {
  account: Account;
  minorUnit: number;
  balanceMinor: number | null;
  formattedBalance: string | null;
  currentUserId: string;
  headingId: string;
}) {
  const t = useTranslations("accounts");
  const isOwner = account.userId === currentUserId;
  const [panel, setPanel] = useState<"none" | "edit" | "archive" | "reconcile">("none");
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const reconcileButtonRef = useRef<HTMLButtonElement>(null);
  const archiveButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusTo = useRef<"edit" | "archive" | "reconcile" | null>(null);

  useEffect(() => {
    if (!returnFocusTo.current) return;
    const target =
      returnFocusTo.current === "edit"
        ? editButtonRef
        : returnFocusTo.current === "reconcile"
          ? reconcileButtonRef
          : archiveButtonRef;
    target.current?.focus();
    returnFocusTo.current = null;
  }, [panel]);

  const wasArchived = useRef(false);
  useEffect(
    () => () => {
      if (wasArchived.current) document.getElementById(headingId)?.focus();
    },
    [headingId],
  );

  function close(from: "edit" | "archive" | "reconcile") {
    returnFocusTo.current = from;
    setPanel(from === "archive" ? "edit" : "none");
  }

  return (
    <>
      {panel !== "edit" && panel !== "archive" && (
        <div className="flex basis-full justify-end gap-1.5 sm:basis-auto">
          {balanceMinor !== null && (
            <IconButton
              ref={reconcileButtonRef}
              label={t("actions.reconcile", { name: account.name })}
              onClick={() => setPanel("reconcile")}
            >
              <Scale size={15} aria-hidden />
            </IconButton>
          )}
          <IconButton
            ref={editButtonRef}
            label={t("actions.edit", { name: account.name })}
            onClick={() => setPanel("edit")}
          >
            <Pencil size={15} aria-hidden />
          </IconButton>
        </div>
      )}

      {(panel === "edit" || panel === "archive") && (
        <AccountForm
          mode="edit"
          account={account}
          minorUnit={minorUnit}
          canToggleSharing={isOwner}
          onClose={() => close("edit")}
          editActions={
            <div className="ms-auto flex shrink-0 items-center gap-1.5">
              <IconButton
                ref={archiveButtonRef}
                label={t("actions.archive", { name: account.name })}
                variant="muted-warning"
                onClick={() => setPanel("archive")}
              >
                <Archive size={15} aria-hidden />
              </IconButton>
              {isOwner && <DeleteAccountButton account={account} headingId={headingId} />}
            </div>
          }
        />
      )}

      {panel === "archive" && (
        <ArchiveDialog
          account={account}
          onArchived={() => (wasArchived.current = true)}
          onCancel={() => close("archive")}
        />
      )}

      {panel === "reconcile" && balanceMinor !== null && (
        <ReconcileDialog
          account={account}
          minorUnit={minorUnit}
          balanceMinor={balanceMinor}
          formattedBalance={formattedBalance}
          onClose={() => close("reconcile")}
        />
      )}
    </>
  );
}

function ReconcileDialog({
  account,
  minorUnit,
  balanceMinor,
  formattedBalance,
  onClose,
}: {
  account: Account;
  minorUnit: number;
  balanceMinor: number;
  formattedBalance: string | null;
  onClose: () => void;
}) {
  const t = useTranslations("accounts");
  const locale = useLocale();
  const announce = useAnnounce();
  const fieldId = useId();
  const [targetBalance, setTargetBalance] = useState(() => amountInputValue(balanceMinor, minorUnit, true));

  type State = { fieldError: AccountErrorCode | null; error: "network" | "generic" | null };
  const [{ fieldError, error }, submitAction, isPending] = useActionState(
    async (_prev: State, submitted: string): Promise<State> => {
      const parsed = toMinorUnits(submitted.trim(), minorUnit, locale);
      if (typeof parsed === "string") return { fieldError: parsed, error: null };
      try {
        const result = await reconcileAccountBalance(account.id, submitted, t("reconcile.defaultDescription"));
        if (result.success) {
          announce(t("announcements.reconciled", { name: account.name }));
          onClose();
          return { fieldError: null, error: null };
        }
        return { fieldError: null, error: formErrorFor(result) === "network" ? "network" : "generic" };
      } catch {
        return { fieldError: null, error: "network" };
      }
    },
    { fieldError: null, error: null },
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(() => submitAction(targetBalance));
  }

  return (
    <Modal open title={t("reconcile.title", { name: account.name })} onClose={onClose} busy={isPending}>
      <form onSubmit={onSubmit} noValidate>
        <fieldset disabled={isPending}>
          <p className="mb-4 text-sm text-muted-foreground">
            {t("reconcile.description", { balance: formattedBalance ?? "" })}
          </p>
          <FormAlert message={error && t(`errors.${error}`)} />
          <TextField
            id={fieldId}
            data-autofocus
            label={t("reconcile.targetLabel", { currency: account.currencyCode })}
            type="text"
            dir="ltr"
            inputMode={minorUnit === 0 ? "numeric" : "decimal"}
            autoComplete="off"
            value={targetBalance}
            onChange={(event) => setTargetBalance(filterAmountInput(event.target.value, true))}
            error={fieldError ? t(`errors.${fieldError}`, { digits: minorUnit, example: (12.5).toFixed(minorUnit) }) : undefined}
          />
          <div className="flex gap-3">
            <Button variant="outline" onClick={onClose}>
              {t("form.cancel")}
            </Button>
            <Button type="submit" variant="primary">
              {isPending ? t("reconcile.saving") : t("reconcile.submit")}
            </Button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}

export function UnarchiveButton({
  account,
  currentUserId,
  headingId,
}: {
  account: Account;
  currentUserId: string;
  headingId: string;
}) {
  const t = useTranslations("accounts");
  const announce = useAnnounce();
  const isOwner = account.userId === currentUserId;

  const wasRestored = useRef(false);
  useEffect(
    () => () => {
      if (wasRestored.current) document.getElementById(headingId)?.focus();
    },
    [headingId],
  );

  const [restoreError, runRestore, isRestoring] = useActionState(async (): Promise<"network" | "generic" | null> => {
    try {
      const result = await setAccountArchived(account.id, false);
      if (result.success) {
        announce(t("announcements.restored", { name: account.name }));
        wasRestored.current = true;
        return null;
      }
      return formErrorFor(result) === "network" ? "network" : "generic";
    } catch {
      return "network";
    }
  }, null);

  return (
    <div className="flex basis-full flex-wrap items-center justify-end gap-x-3 gap-y-1 sm:basis-auto">
      {restoreError && (
        <p role="alert" className="text-[13px] text-destructive">
          {t(`errors.${restoreError}`)}
        </p>
      )}
      <IconButton
        label={t("actions.unarchive", { name: account.name })}
        onClick={() => !isRestoring && startTransition(() => runRestore())}
        aria-disabled={isRestoring}
        className="aria-disabled:cursor-wait aria-disabled:opacity-60"
      >
        <ArchiveRestore size={15} aria-hidden />
      </IconButton>
      {isOwner && <DeleteAccountButton account={account} headingId={headingId} />}
    </div>
  );
}

function ArchiveDialog({
  account,
  onArchived,
  onCancel,
}: {
  account: Account;
  onArchived: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("accounts");
  const announce = useAnnounce();
  const [archiveError, runArchive, isArchiving] = useActionState(async (): Promise<"network" | "generic" | null> => {
    try {
      const result = await setAccountArchived(account.id, true);
      if (result.success) {
        announce(t("announcements.archived", { name: account.name }));
        onArchived();
        return null;
      }
      return formErrorFor(result) === "network" ? "network" : "generic";
    } catch {
      return "network";
    }
  }, null);

  return (
    <ConfirmDialog
      open
      title={t("archiveDialog.title", { name: account.name })}
      confirmLabel={isArchiving ? t("archiveDialog.confirming") : t("archiveDialog.confirm")}
      onConfirm={() => startTransition(() => runArchive())}
      onCancel={onCancel}
      pending={isArchiving}
      error={archiveError && t(`errors.${archiveError}`)}
    >
      {t("archiveDialog.description")}
    </ConfirmDialog>
  );
}

function DeleteAccountButton({ account, headingId }: { account: Account; headingId: string }) {
  const t = useTranslations("accounts");
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const wasDeleted = useRef(false);

  useEffect(() => {
    if (open || !returnFocus.current) return;
    buttonRef.current?.focus();
    returnFocus.current = false;
  }, [open]);

  useEffect(
    () => () => {
      if (wasDeleted.current) document.getElementById(headingId)?.focus();
    },
    [headingId],
  );

  return (
    <>
      <IconButton
        ref={buttonRef}
        label={t("actions.delete", { name: account.name })}
        variant="muted-danger"
        onClick={() => setOpen(true)}
      >
        <Trash2 size={15} aria-hidden />
      </IconButton>
      {open && (
        <DeleteAccountDialog
          account={account}
          onDeleted={() => (wasDeleted.current = true)}
          onCancel={() => {
            returnFocus.current = true;
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function DeleteAccountDialog({
  account,
  onDeleted,
  onCancel,
}: {
  account: Account;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("accounts");
  const announce = useAnnounce();
  const [deleteError, runDelete, isDeleting] = useActionState(async (): Promise<"network" | "generic" | null> => {
    try {
      const result = await deleteAccount(account.id);
      if (result.success) {
        announce(t("announcements.deleted", { name: account.name }));
        onDeleted();
        return null;
      }
      return formErrorFor(result) === "network" ? "network" : "generic";
    } catch {
      return "network";
    }
  }, null);

  return (
    <ConfirmDialog
      open
      title={t("deleteDialog.title", { name: account.name })}
      confirmLabel={isDeleting ? t("deleteDialog.confirming") : t("deleteDialog.confirm")}
      onConfirm={() => startTransition(() => runDelete())}
      onCancel={onCancel}
      pending={isDeleting}
      error={deleteError && t(`errors.${deleteError}`)}
    >
      {t.rich("deleteDialog.description", { strong: (chunks: ReactNode) => <strong className="font-semibold text-foreground">{chunks}</strong> })}
    </ConfirmDialog>
  );
}
