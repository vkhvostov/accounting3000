"use client";

import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { formErrorFor } from "@/components/auth/form-parts";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form-alert";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnounce } from "@/components/ui/live-status";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { createAccount, updateAccount } from "@/lib/actions/accounts";
import type { Account, Currency } from "@/lib/types";
import {
  ACCOUNT_TYPES,
  MAX_ACCOUNT_NAME_LENGTH,
  MAX_ACCOUNT_REF_LENGTH,
  MAX_INSTITUTION_LENGTH,
  isAccountErrorCode,
  filterAmountInput,
  amountInputValue,
  validateAccount,
  type AccountErrorCode,
} from "@/lib/validation";

type AccountFields = "name" | "type" | "currencyCode" | "openingBalance" | "institution" | "accountRef";

const FIELD_ORDER: AccountFields[] = ["name", "type", "currencyCode", "openingBalance", "institution", "accountRef"];

type FormState = {
  fieldErrors: Partial<Record<AccountFields, AccountErrorCode>>;
  error: "network" | "generic" | null;
};

const initialState: FormState = { fieldErrors: {}, error: null };
const DEFAULT_CURRENCY = "EUR";

export function CreateAccountForm({
  currencies,
  defaultCurrency = DEFAULT_CURRENCY,
}: {
  currencies: Currency[];
  defaultCurrency?: string;
}) {
  const t = useTranslations("accounts");
  const [isOpen, setIsOpen] = useState(false);
  const returnFocus = useRef(false);

  if (!isOpen) {
    return (
      <IconButton
        label={t("newAccount")}
        variant="success"
        size="md"
        ref={(button) => {
          if (button && returnFocus.current) {
            returnFocus.current = false;
            button.focus();
          }
        }}
        onClick={() => setIsOpen(true)}
        className="ms-auto"
      >
        <Plus size={18} aria-hidden />
      </IconButton>
    );
  }

  return (
    <AccountForm
      mode="create"
      currencies={currencies}
      defaultCurrency={defaultCurrency}
      onClose={() => {
        returnFocus.current = true;
        setIsOpen(false);
      }}
    />
  );
}

type AccountFormProps = { onClose: () => void } & (
  | { mode: "create"; currencies: Currency[]; defaultCurrency?: string }
  | { mode: "edit"; account: Account; minorUnit: number; canToggleSharing?: boolean; editActions?: ReactNode }
);

export function AccountForm(props: AccountFormProps) {
  const { mode, onClose } = props;
  const currencies = mode === "create" ? props.currencies : [];
  const defaultCurrency = mode === "create" ? (props.defaultCurrency ?? DEFAULT_CURRENCY) : DEFAULT_CURRENCY;
  const canToggleSharing = mode === "edit" ? (props.canToggleSharing ?? true) : true;
  const t = useTranslations("accounts");
  const locale = useLocale();
  const announce = useAnnounce();
  const idPrefix = useId();
  const fieldId = (name: AccountFields) => `${idPrefix}-${name}`;

  const [values, setValues] = useState<Record<AccountFields, string>>(() =>
    mode === "create"
      ? {
          name: "",
          type: "checking",
          currencyCode: currencies.some((c) => c.code === defaultCurrency)
            ? defaultCurrency
            : (currencies[0]?.code ?? ""),
          openingBalance: "",
          institution: "",
          accountRef: "",
        }
      : {
          name: props.account.name,
          type: props.account.type,
          currencyCode: props.account.currencyCode,
          openingBalance: amountInputValue(props.account.openingBalanceMinor, props.minorUnit, true),
          institution: props.account.institution ?? "",
          accountRef: props.account.accountRef ?? "",
        },
  );
  const [isShared, setIsShared] = useState<boolean>(mode === "edit" ? props.account.isShared : true);
  const [includeInBalance, setIncludeInBalance] = useState<boolean>(
    mode === "edit" ? props.account.includeInBalance : true,
  );

  const field = (name: AccountFields) => ({
    name,
    value: values[name],
    onChange: (e: { target: { value: string } }) =>
      setValues((prev) => ({
        ...prev,
        [name]: name === "openingBalance" ? filterAmountInput(e.target.value, true) : e.target.value,
      })),
  });

  const minorUnit =
    mode === "edit" ? props.minorUnit : (currencies.find((c) => c.code === values.currencyCode)?.minorUnit ?? 2);

  const [{ fieldErrors, error }, submitAction, isPending] = useActionState(
    async (
      _prev: FormState,
      submitted: Record<AccountFields, string> & { isShared: boolean; includeInBalance: boolean },
    ): Promise<FormState> => {
      const errors = validateAccount(
        submitted,
        minorUnit,
        locale,
        mode,
        currencies.map((currency) => currency.code),
      );
      if (Object.keys(errors).length) return { fieldErrors: errors, error: null };
      try {
        const result =
          mode === "create"
            ? await createAccount({
                name: submitted.name,
                type: submitted.type,
                currencyCode: submitted.currencyCode,
                openingBalance: submitted.openingBalance,
                isShared: submitted.isShared,
                includeInBalance: submitted.includeInBalance,
              })
            : await updateAccount(
                props.account.id,
                {
                  openingBalanceMinor: props.account.openingBalanceMinor,
                  name: props.account.name,
                  type: props.account.type,
                  institution: props.account.institution,
                  accountRef: props.account.accountRef,
                  isShared: props.account.isShared,
                  includeInBalance: props.account.includeInBalance,
                },
                {
                  openingBalance: submitted.openingBalance,
                  name: submitted.name,
                  type: submitted.type,
                  institution: submitted.institution,
                  accountRef: submitted.accountRef,
                  ...(canToggleSharing ? { isShared: submitted.isShared } : {}),
                  includeInBalance: submitted.includeInBalance,
                },
              );
        if (result.success) {
          announce(
            t(mode === "create" ? "announcements.created" : "announcements.saved", { name: submitted.name.trim() }),
          );
          onClose();
          return initialState;
        }
        const fieldErrors = Object.fromEntries(
          Object.entries(result.errors ?? {})
            .map(([field, codes]) => [field, codes.find(isAccountErrorCode)] as const)
            .filter(([, code]) => code),
        );
        return Object.keys(fieldErrors).length > 0
          ? { fieldErrors, error: null }
          : {
              fieldErrors: {},
              error: formErrorFor(result) === "network" ? "network" : "generic",
            };
      } catch {
        return { fieldErrors: {}, error: "network" };
      }
    },
    initialState,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(() => submitAction({ ...values, isShared, includeInBalance }));
  }

  useEffect(() => {
    const firstInvalid = FIELD_ORDER.find((name) => fieldErrors[name]);
    if (firstInvalid) document.getElementById(`${idPrefix}-${firstInvalid}`)?.focus();
  }, [fieldErrors, idPrefix]);

  const currencyNames = new Intl.DisplayNames(locale, { type: "currency" });
  const errorText = (code: AccountErrorCode) =>
    t(`errors.${code}`, { digits: minorUnit, example: (12.5).toFixed(minorUnit) });
  const headingId = `${idPrefix}-heading`;

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-labelledby={headingId}
      className="mt-2 basis-full rounded-[11px] border border-border bg-card p-5"
    >
      <fieldset disabled={isPending}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 id={headingId} className="text-sm font-semibold">
            {mode === "create" ? t("form.title") : t("form.editTitle")}
          </h3>
          {mode === "edit" && props.editActions}
        </div>
        <FormAlert message={error && t(`errors.${error}`)} />

        <TextField
          id={fieldId("name")}
          {...field("name")}
          label={t("form.name")}
          type="text"
          required
          autoFocus
          maxLength={MAX_ACCOUNT_NAME_LENGTH}
          placeholder={t("form.namePlaceholder")}
          error={fieldErrors.name && errorText(fieldErrors.name)}
        />

        <div className="grid gap-x-4 sm:grid-cols-2">
          <SelectField
            id={fieldId("type")}
            {...field("type")}
            label={t("form.type")}
            error={fieldErrors.type && errorText(fieldErrors.type)}
          >
            {ACCOUNT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`types.${type}`)}
              </option>
            ))}
          </SelectField>

          {mode === "create" ? (
            <SelectField
              id={fieldId("currencyCode")}
              {...field("currencyCode")}
              label={t("form.currency")}
              error={fieldErrors.currencyCode && errorText(fieldErrors.currencyCode)}
            >
              {currencies.map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.code} — {currencyNames.of(currency.code) ?? currency.name}
                </option>
              ))}
            </SelectField>
          ) : (
            <TextField
              id={fieldId("institution")}
              {...field("institution")}
              label={t("form.institution")}
              type="text"
              maxLength={MAX_INSTITUTION_LENGTH}
              placeholder={t("form.institutionPlaceholder")}
              error={fieldErrors.institution && errorText(fieldErrors.institution)}
            />
          )}
        </div>

        <TextField
          id={fieldId("openingBalance")}
          {...field("openingBalance")}
          label={t("form.openingBalance")}
          type="text"
          dir="ltr"
          inputMode={minorUnit === 0 ? "numeric" : "decimal"}
          autoComplete="off"
          placeholder={(0).toFixed(minorUnit)}
          error={fieldErrors.openingBalance && errorText(fieldErrors.openingBalance)}
        />
        {mode === "edit" && (
          <TextField
            id={fieldId("accountRef")}
            {...field("accountRef")}
            label={t("form.accountRef")}
            type="text"
            dir="ltr"
            autoComplete="off"
            maxLength={MAX_ACCOUNT_REF_LENGTH}
            placeholder={t("form.accountRefPlaceholder")}
            error={fieldErrors.accountRef && errorText(fieldErrors.accountRef)}
          />
        )}

        <div className="mb-5 flex flex-col gap-2.5 rounded-[10px] bg-muted/60 p-3.5 text-[13px]">
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={isShared}
              disabled={!canToggleSharing}
              onChange={(event) => setIsShared(event.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span className="font-medium">{t("form.isShared")}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={includeInBalance}
              onChange={(event) => setIncludeInBalance(event.target.checked)}
              className="size-4 rounded border-input accent-primary"
            />
            <span className="font-medium">{t("form.includeInBalance")}</span>
          </label>
        </div>

        <div className="flex gap-3">
          <Button variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" variant="primary">
            {mode === "create"
              ? isPending
                ? t("form.submitting")
                : t("form.submit")
              : isPending
                ? t("form.saving")
                : t("form.save")}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
