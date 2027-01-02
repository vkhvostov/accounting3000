"use client";

import { Check, Pencil, Plus, Wallet, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startTransition, useActionState, useEffect, useId, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { formErrorFor } from "@/components/auth/form-parts";
import { CategoryIcon, categoryTileStyle } from "@/components/categories/category-icon";
import { DeleteTransactionButton } from "@/components/transactions/delete-transaction-button";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, choiceSegmentClassName, choiceSegmentsClassName } from "@/components/ui/choice-group";
import { FormAlert } from "@/components/ui/form-alert";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnounce } from "@/components/ui/live-status";
import { Modal } from "@/components/ui/modal";
import { SelectField } from "@/components/ui/select-field";
import { TextField } from "@/components/ui/text-field";
import { createTransaction, createTransfer, updateTransaction, updateTransfer } from "@/lib/actions/transactions";
import {
  evaluateAmountExpression,
  filterAmountExpressionInput,
  hasAmountOperator,
} from "@/lib/amount-expression";
import { transactionLabel } from "@/lib/format";
import { LAST_ACCOUNT_COOKIE } from "@/lib/last-account";
import type { Category, Transaction } from "@/lib/types";
import {
  MAX_NOTES_LENGTH,
  MAX_TRANSACTION_DESCRIPTION_LENGTH,
  MAX_TRANSACTION_MERCHANT_LENGTH,
  amountInputValue,
  toPositiveMinorUnits,
  TRANSACTION_TYPES,
  changedFields,
  isTransactionErrorCode,
  validateTransaction,
  type EditableTransactionFields,
  type TransactionErrorCode,
  type TransactionType,
} from "@/lib/validation";

type TransactionFields =
  | "accountId"
  | "type"
  | "toAccountId"
  | "amount"
  | "toAmount"
  | "description"
  | "merchant"
  | "bookedOn"
  | "categoryId"
  | "notes";

const FIELD_ORDER: TransactionFields[] = [
  "accountId",
  "type",
  "toAccountId",
  "amount",
  "toAmount",
  "description",
  "merchant",
  "bookedOn",
  "categoryId",
  "notes",
];

type FormState = {
  fieldErrors: Partial<Record<TransactionFields, TransactionErrorCode>>;
  error: "network" | "generic" | "accountArchived" | "notFound" | null;
};
const initialState: FormState = { fieldErrors: {}, error: null };

export type CategoryOption = Pick<Category, "id" | "name" | "types"> & {
  icon?: string;
  color?: string;
};

export type AccountOption = {
  id: string;
  name: string;
  currencyCode: string;
  minorUnit: number;
};

type FormProps = {
  accounts: AccountOption[];
  allAccounts: AccountOption[];
  categories: CategoryOption[];
};

function formatLocalDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

function localToday(): string {
  return formatLocalDate(new Date());
}

function offsetDate(isoDate: string, daysDelta: number): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const date = new Date(parts[0]!, parts[1]! - 1, parts[2]! + daysDelta);
  return formatLocalDate(date);
}

function lastAccountId(): string | undefined {
  const prefix = `${LAST_ACCOUNT_COOKIE}=`;
  return document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Resolves arithmetic expressions like `12.50+4.20` to a decimal string when possible. */
function resolveAmountField(raw: string, minorUnit: number): string {
  if (!hasAmountOperator(raw)) return raw;
  return evaluateAmountExpression(raw, minorUnit) ?? raw;
}

export function NewTransactionButton({
  variant,
  accounts,
  allAccounts,
  categories,
}: FormProps & { variant: "header" | "fab" }) {
  const t = useTranslations("transactions");
  const tCommon = useTranslations("common");
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const pageUrl = `${pathname}?${searchParams}`;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState({ key: 0, today: "", accountId: "" });
  const [added, setAdded] = useState<{ pageUrl: string; accountId: string; description: string } | null>(null);

  const pageAccount =
    pathname === "/transactions" ? accounts.find((account) => account.id === searchParams.get("accountId")) : undefined;
  const accountOptions = pageAccount ? [pageAccount] : accounts;
  const fixedAccountId = useId();

  function openForm() {
    const lastId = lastAccountId();
    const preselected = accountOptions.find((account) => account.id === lastId) ?? accountOptions[0];
    setOpening((prev) => ({ key: prev.key + 1, today: localToday(), accountId: preselected?.id ?? "" }));
    setAdded(null);
    setOpen(true);
  }

  return (
    <>
      {variant === "header" ? (
        <IconButton label={t("newTransaction")} variant="primary" size="md" onClick={openForm} className="max-sm:hidden">
          <Plus size={18} aria-hidden />
        </IconButton>
      ) : (
        <IconButton label={t("newTransaction")} variant="primary" size="fab" onClick={openForm} className="sm:hidden">
          <Plus size={24} aria-hidden />
        </IconButton>
      )}
      <Modal
        open={open}
        title={t("form.title")}
        onClose={() => setOpen(false)}
        busy={saving}
        describedBy={accountOptions.length === 1 ? fixedAccountId : undefined}
      >
        <TransactionForm
          key={opening.key}
          mode="create"
          summaryId={fixedAccountId}
          accounts={accountOptions}
          allAccounts={allAccounts}
          categories={categories}
          defaultAccountId={opening.accountId}
          today={opening.today}
          onCreated={(accountId, description) => {
            if (!pageAccount) setAdded({ pageUrl, accountId, description });
          }}
          onDone={() => setOpen(false)}
          onPendingChange={setSaving}
        />
      </Modal>
      {added?.pageUrl === pageUrl && (
        <div className="absolute end-0 bottom-full mb-3 flex w-[min(22rem,calc(100vw-2rem))] items-start gap-3 rounded-[14px] border border-border bg-card p-3.5 text-sm text-foreground shadow-[0_12px_32px_rgba(8,14,25,.25)]">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-success-bg text-success">
            <Check size={14} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="break-words">
              {t.rich("added.message", {
                description: added.description,
                account: accounts.find((account) => account.id === added.accountId)?.name ?? "",
                desc: (chunks) => <bdi>{chunks}</bdi>,
                name: (chunks) => <bdi>{chunks}</bdi>,
              })}
            </p>
            <Link
              href={`/transactions?accountId=${added.accountId}`}
              className="mt-1 inline-block rounded-sm font-semibold underline hover:no-underline focus-ring"
            >
              {t("added.view")}
            </Link>
          </div>
          <IconButton label={tCommon("close")} variant="ghost" onClick={() => setAdded(null)}>
            <X size={16} aria-hidden />
          </IconButton>
        </div>
      )}
    </>
  );
}

export function EditTransactionButton({
  transaction,
  account,
  transferAccount,
  categories,
  focusAfterDeleteId,
}: {
  transaction: Transaction;
  account: AccountOption;
  transferAccount?: AccountOption;
  categories: CategoryOption[];
  focusAfterDeleteId: string;
}) {
  const t = useTranslations("transactions");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [gone, setGone] = useState(false);
  const summaryId = useId();
  const description = transactionLabel(
    transaction,
    categories.find((category) => category.id === transaction.categoryId)?.name,
    t(`form.types.${transaction.type}`),
  );

  const close = () => {
    if (!gone) return setOpen(false);
    flushSync(() => setOpen(false));
    document.getElementById(focusAfterDeleteId)?.focus();
    router.refresh();
  };

  const allEditAccounts = transferAccount && transferAccount.id !== account.id ? [account, transferAccount] : [account];

  return (
    <>
      <IconButton label={t("edit", { description })} onClick={() => setOpen(true)}>
        <Pencil size={15} aria-hidden />
      </IconButton>
      <Modal
        open={open}
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span>{t("form.editTitle")}</span>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                transaction.type === "expense"
                  ? "bg-destructive/10 text-destructive"
                  : transaction.type === "income"
                    ? "bg-success-bg text-success"
                    : "bg-muted text-foreground"
              }`}
            >
              {t(`form.types.${transaction.type}`)}
            </span>
          </span>
        }
        onClose={close}
        busy={saving}
        describedBy={summaryId}
      >
        {open && (
          <TransactionForm
            mode="edit"
            transaction={transaction}
            summaryId={summaryId}
            accounts={[account]}
            allAccounts={allEditAccounts}
            transferAccount={transferAccount}
            categories={categories}
            focusAfterDeleteId={focusAfterDeleteId}
            onDeleted={() => flushSync(() => setOpen(false))}
            onGone={() => setGone(true)}
            onDone={close}
            onPendingChange={setSaving}
          />
        )}
      </Modal>
    </>
  );
}

const editableFields = (transaction: Transaction): EditableTransactionFields => ({
  description: transaction.description,
  merchant: transaction.merchant,
  bookedOn: transaction.bookedOn,
  categoryId: transaction.categoryId,
  notes: transaction.notes,
});

type TransactionFormProps = FormProps & {
  summaryId: string;
  onDone: () => void;
  onPendingChange: (pending: boolean) => void;
} & (
    | {
        mode: "create";
        defaultAccountId: string;
        today: string;
        onCreated: (accountId: string, description: string) => void;
      }
    | {
        mode: "edit";
        transaction: Transaction;
        transferAccount?: AccountOption;
        focusAfterDeleteId: string;
        onDeleted: () => void;
        onGone: () => void;
      }
  );

function TransactionForm(props: TransactionFormProps) {
  const { summaryId, accounts, allAccounts, categories, onDone, onPendingChange } = props;
  const t = useTranslations("transactions");
  const locale = useLocale();
  const announce = useAnnounce();
  const idPrefix = useId();
  const fieldId = (name: TransactionFields) => `${idPrefix}-${name}`;
  const todayIso = props.mode === "create" ? props.today : localToday();
  const yesterdayIso = offsetDate(todayIso, -1);

  const editTransferDest =
    props.mode === "edit" && props.transaction.type === "transfer" ? props.transferAccount : undefined;
  // When editing a transfer viewed from its destination leg, keep source amount as `amount` and dest as `toAmount`.
  const editIsDestLeg =
    props.mode === "edit" &&
    props.transaction.type === "transfer" &&
    props.transaction.amountMinor > 0 &&
    editTransferDest !== undefined;

  const [values, setValues] = useState<Record<TransactionFields, string>>(() => {
    if (props.mode === "create") {
      return {
        accountId: props.defaultAccountId,
        type: "expense",
        toAccountId: "",
        amount: "",
        toAmount: "",
        description: "",
        merchant: "",
        bookedOn: props.today,
        categoryId: "",
        notes: "",
      };
    }
    const primaryMinor =
      editIsDestLeg && props.transaction.transferAmountMinor != null
        ? props.transaction.transferAmountMinor
        : props.transaction.amountMinor;
    const primaryMinorUnit = editIsDestLeg ? (editTransferDest?.minorUnit ?? 2) : (accounts[0]?.minorUnit ?? 2);
    const secondaryMinor = editIsDestLeg
      ? props.transaction.amountMinor
      : (props.transaction.transferAmountMinor ?? null);
    const secondaryMinorUnit = editIsDestLeg ? (accounts[0]?.minorUnit ?? 2) : (editTransferDest?.minorUnit ?? 2);

    return {
      accountId: editIsDestLeg ? editTransferDest.id : props.transaction.accountId,
      type: props.transaction.type,
      toAccountId: editIsDestLeg ? props.transaction.accountId : (editTransferDest?.id ?? ""),
      amount: amountInputValue(primaryMinor, primaryMinorUnit),
      toAmount: secondaryMinor !== null ? amountInputValue(secondaryMinor, secondaryMinorUnit) : "",
      description: props.transaction.description ?? "",
      merchant: props.transaction.merchant ?? "",
      bookedOn: props.transaction.bookedOn,
      categoryId: props.transaction.categoryId ?? "",
      notes: props.transaction.notes ?? "",
    };
  });

  const [tagsInput, setTagsInput] = useState(() =>
    props.mode === "edit" ? (props.transaction.tags?.join(", ") ?? "") : "",
  );

  const account = allAccounts.find((option) => option.id === values.accountId) ?? accounts[0];
  const minorUnit = account?.minorUnit ?? 2;
  const isTransfer = values.type === "transfer";
  const canTransfer = allAccounts.length >= 2;
  const toAccount = allAccounts.find((option) => option.id === values.toAccountId);
  const needsReceivedAmount =
    isTransfer && toAccount !== undefined && toAccount.currencyCode !== account?.currencyCode;

  const field = (name: TransactionFields) => ({
    name,
    value: values[name],
    onChange: (e: { target: { value: string } }) =>
      setValues((prev) => ({
        ...prev,
        [name]:
          name === "amount" || name === "toAmount" ? filterAmountExpressionInput(e.target.value) : e.target.value,
      })),
  });

  const changeSourceAccount = (accountId: string) =>
    setValues((prev) => ({ ...prev, accountId, toAccountId: prev.toAccountId === accountId ? "" : prev.toAccountId }));

  const changeType = (type: TransactionType) =>
    setValues((prev) => ({
      ...prev,
      type,
      categoryId: categories
        .find((category) => category.id === prev.categoryId)
        ?.types.some((allowed) => allowed === type)
        ? prev.categoryId
        : "",
    }));

  const [{ fieldErrors, error }, submitAction, isPending] = useActionState(
    async (_prev: FormState, rawSubmitted: Record<TransactionFields, string>): Promise<FormState> => {
      const resolvedAmount = resolveAmountField(rawSubmitted.amount, minorUnit);
      const resolvedToAmount = resolveAmountField(rawSubmitted.toAmount, toAccount?.minorUnit ?? 2);
      const { accountId, ...submitted } = {
        ...rawSubmitted,
        amount: resolvedAmount,
        toAmount: resolvedToAmount,
      };

      const isEditLoneTransfer =
        props.mode === "edit" && props.transaction.type === "transfer" && !editTransferDest;

      const errors = isEditLoneTransfer
        ? (() => {
            const loneErrors: Partial<Record<TransactionFields, TransactionErrorCode>> = {};
            const parsedAmount = toPositiveMinorUnits(submitted.amount, minorUnit, locale);
            if (typeof parsedAmount === "string") loneErrors.amount = parsedAmount;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(submitted.bookedOn)) loneErrors.bookedOn = "dateInvalid";
            return loneErrors;
          })()
        : validateTransaction(
            { accountId, ...submitted },
            allAccounts,
            categories,
            locale,
            props.mode === "create" || submitted.categoryId !== (props.transaction.categoryId ?? ""),
          );
      if (Object.keys(errors).length) return { fieldErrors: errors, error: null };

      try {
        const result =
          props.mode === "edit"
            ? props.transaction.type === "transfer"
              ? await updateTransfer(props.transaction.id, {
                  amount: submitted.amount,
                  toAmount: submitted.toAmount,
                  description: submitted.description,
                  bookedOn: submitted.bookedOn,
                  notes: submitted.notes,
                  tags: tagsInput,
                })
              : await updateTransaction(
                  props.transaction.id,
                  {
                    ...editableFields(props.transaction),
                    amountMinor: props.transaction.amountMinor,
                    tags: props.transaction.tags ?? [],
                  },
                  { ...submitted, tags: tagsInput },
                )
            : submitted.type === "transfer"
              ? await createTransfer(accountId, { ...submitted, tags: tagsInput })
              : await createTransaction(accountId, { ...submitted, tags: tagsInput });
        if (result.success) {
          const description = transactionLabel(
            {
              description: submitted.description.trim(),
              merchant: submitted.type === "transfer" ? null : submitted.merchant.trim(),
            },
            categories.find((category) => category.id === submitted.categoryId)?.name,
            t(`form.types.${submitted.type as TransactionType}`),
          );
          if (props.mode === "create") {
            announce(t("announcements.created", { description }));
            props.onCreated(accountId, description);
          } else {
            announce(t("announcements.saved", { description }));
          }
          onDone();
          return initialState;
        }
        const serverFieldErrors = Object.fromEntries(
          Object.entries(result.errors ?? {})
            .map(([fieldName, codes]) => [fieldName, codes.find(isTransactionErrorCode)] as const)
            .filter(([, code]) => code),
        );
        if (Object.keys(serverFieldErrors).length > 0) return { fieldErrors: serverFieldErrors, error: null };
        if (result.status === 409) return { fieldErrors: {}, error: "accountArchived" };
        if (props.mode === "edit" && result.status === 404) {
          props.onGone();
          return { fieldErrors: {}, error: "notFound" };
        }
        return { fieldErrors: {}, error: formErrorFor(result) === "network" ? "network" : "generic" };
      } catch {
        return { fieldErrors: {}, error: "network" };
      }
    },
    initialState,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const resolvedAmount = resolveAmountField(values.amount, minorUnit);
    const resolvedToAmount = resolveAmountField(values.toAmount, toAccount?.minorUnit ?? 2);
    const nextValues = { ...values, amount: resolvedAmount, toAmount: resolvedToAmount };
    if (resolvedAmount !== values.amount || resolvedToAmount !== values.toAmount) {
      setValues(nextValues);
    }

    if (
      props.mode === "edit" &&
      props.transaction.type !== "transfer" &&
      toPositiveMinorUnits(nextValues.amount, minorUnit, locale) === Math.abs(props.transaction.amountMinor) &&
      Object.keys(
        changedFields(editableFields(props.transaction), {
          description: nextValues.description.trim(),
          merchant: nextValues.merchant.trim(),
          bookedOn: nextValues.bookedOn,
          categoryId: nextValues.categoryId,
          notes: nextValues.notes.trim(),
        }),
      ).length === 0
    ) {
      onDone();
      return;
    }
    startTransition(() => submitAction(nextValues));
  }

  useEffect(() => {
    onPendingChange(isPending);
    return () => onPendingChange(false);
  }, [isPending, onPendingChange]);

  useEffect(() => {
    const firstInvalid = FIELD_ORDER.find((name) => fieldErrors[name]);
    if (firstInvalid) document.getElementById(`${idPrefix}-${firstInvalid}`)?.focus();
  }, [fieldErrors, idPrefix]);

  const errorText = (code?: TransactionErrorCode, forMinorUnit = minorUnit) =>
    code &&
    t(`errors.${code}`, {
      digits: forMinorUnit,
      example: (12.5).toFixed(forMinorUnit),
      max:
        code === "notesTooLong"
          ? MAX_NOTES_LENGTH
          : code === "merchantTooLong"
            ? MAX_TRANSACTION_MERCHANT_LENGTH
            : MAX_TRANSACTION_DESCRIPTION_LENGTH,
    });

  const amountPreview = hasAmountOperator(values.amount) ? evaluateAmountExpression(values.amount, minorUnit) : null;
  const toAmountPreview =
    needsReceivedAmount && hasAmountOperator(values.toAmount)
      ? evaluateAmountExpression(values.toAmount, toAccount.minorUnit)
      : null;

  const byName = new Intl.Collator(locale).compare;
  const typeCategories = categories
    .filter((category) => category.types.some((allowed) => allowed === values.type))
    .sort((a, b) => byName(a.name, b.name));

  return (
    <form onSubmit={handleSubmit} noValidate>
      <fieldset disabled={isPending}>
        <FormAlert message={error && t(`errors.${error}`)} />
        {accounts.length <= 1 && <FormAlert message={errorText(fieldErrors.accountId) ?? null} />}

        {props.mode === "create" && (
          <>
            <ChoiceGroup legend={t("form.type")} error={errorText(fieldErrors.type)} idPrefix={fieldId("type")}>
              <div className={choiceSegmentsClassName}>
                {TRANSACTION_TYPES.map((type, index) => (
                  <label key={type} className="flex-1">
                    <input
                      type="radio"
                      name="type"
                      value={type}
                      checked={values.type === type}
                      onChange={() => changeType(type)}
                      disabled={type === "transfer" && !canTransfer}
                      id={index === 0 ? fieldId("type") : undefined}
                      className="peer sr-only"
                    />
                    <span className={choiceSegmentClassName}>{t(`form.types.${type}`)}</span>
                  </label>
                ))}
              </div>
            </ChoiceGroup>
            {!canTransfer && (
              <p className="-mt-3 mb-[18px] text-xs text-muted-foreground">{t("form.transferNeedsTwoAccounts")}</p>
            )}
          </>
        )}

        <TextField
          id={fieldId("amount")}
          {...field("amount")}
          onBlur={() => {
            if (amountPreview !== null) setValues((prev) => ({ ...prev, amount: amountPreview }));
          }}
          data-autofocus
          label={t(isTransfer ? "form.amountSent" : "form.amount", { currency: account?.currencyCode ?? "" })}
          type="text"
          dir="ltr"
          inputMode="text"
          autoComplete="off"
          required
          placeholder={(0).toFixed(minorUnit)}
          hint={
            amountPreview !== null
              ? `= ${amountPreview} ${account?.currencyCode ?? ""}`
              : t("form.amountCalculatorHint")
          }
          error={errorText(fieldErrors.amount)}
        />

        {needsReceivedAmount && (
          <TextField
            id={fieldId("toAmount")}
            {...field("toAmount")}
            onBlur={() => {
              if (toAmountPreview !== null) setValues((prev) => ({ ...prev, toAmount: toAmountPreview }));
            }}
            label={t("form.amountReceived", { currency: toAccount.currencyCode })}
            type="text"
            dir="ltr"
            inputMode="text"
            autoComplete="off"
            required
            placeholder={(0).toFixed(toAccount.minorUnit)}
            hint={toAmountPreview !== null ? `= ${toAmountPreview} ${toAccount.currencyCode}` : undefined}
            error={errorText(fieldErrors.toAmount, toAccount.minorUnit)}
          />
        )}

        {!isTransfer && (
          <div className="mb-[18px]">
            <div className="mb-[7px] flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">{t("form.category")}</span>
              {values.categoryId && (
                <button
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, categoryId: "" }))}
                  className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {t("form.noCategory")}
                </button>
              )}
            </div>
            {typeCategories.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("form.noCategoriesHint", { type: values.type })}</p>
            ) : (
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-[11px] border border-border bg-field/60 p-2">
                {typeCategories.map((category) => {
                  const selected = values.categoryId === category.id;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        setValues((prev) => ({
                          ...prev,
                          categoryId: prev.categoryId === category.id ? "" : category.id,
                        }))
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-ring ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-accent"
                      }`}
                    >
                      {category.icon && category.color ? (
                        <span
                          aria-hidden
                          className="flex size-4 shrink-0 items-center justify-center rounded-full"
                          style={categoryTileStyle(category.color)}
                        >
                          <CategoryIcon icon={category.icon} size={10} />
                        </span>
                      ) : null}
                      <span>{category.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {fieldErrors.categoryId && (
              <p className="mt-1.5 text-caption font-medium text-destructive">{errorText(fieldErrors.categoryId)}</p>
            )}
          </div>
        )}

        <div className="grid gap-x-4 sm:grid-cols-2">
          {props.mode === "create" && accounts.length > 1 ? (
            <SelectField
              id={fieldId("accountId")}
              {...field("accountId")}
              onChange={(e) => changeSourceAccount(e.target.value)}
              label={isTransfer ? t("form.fromAccount") : t("form.account")}
              error={errorText(fieldErrors.accountId)}
            >
              {accounts.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} ({option.currencyCode})
                </option>
              ))}
            </SelectField>
          ) : (
            <dl id={summaryId} className="mb-[18px]">
              <dt className="mb-[7px] text-[13px] font-semibold">
                {isTransfer ? t("form.fromAccount") : t("form.account")}
              </dt>
              <dd className="flex items-center gap-2 py-2 text-sm font-semibold">
                <Wallet size={16} aria-hidden className="shrink-0 text-muted-foreground" />
                <bdi className="min-w-0 break-words">
                  {account?.name}
                  {isTransfer && toAccount ? ` → ${toAccount.name}` : ""}
                </bdi>
              </dd>
            </dl>
          )}

          {props.mode === "create" && isTransfer ? (
            <SelectField
              id={fieldId("toAccountId")}
              {...field("toAccountId")}
              label={t("form.toAccount")}
              error={errorText(fieldErrors.toAccountId)}
            >
              <option value="">{t("form.chooseAccount")}</option>
              {allAccounts
                .filter((option) => option.id !== values.accountId)
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name} ({option.currencyCode})
                  </option>
                ))}
            </SelectField>
          ) : (
            <div>
              <TextField
                id={fieldId("bookedOn")}
                {...field("bookedOn")}
                label={t("form.date")}
                type="date"
                required
                error={errorText(fieldErrors.bookedOn)}
              />
              <div className="-mt-3 mb-[18px] flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, bookedOn: todayIso }))}
                  className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    values.bookedOn === todayIso
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("form.today")}
                </button>
                <button
                  type="button"
                  onClick={() => setValues((prev) => ({ ...prev, bookedOn: yesterdayIso }))}
                  className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    values.bookedOn === yesterdayIso
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t("form.yesterday")}
                </button>
              </div>
            </div>
          )}
        </div>

        {props.mode === "create" && isTransfer && (
          <div>
            <TextField
              id={fieldId("bookedOn")}
              {...field("bookedOn")}
              label={t("form.date")}
              type="date"
              required
              error={errorText(fieldErrors.bookedOn)}
            />
            <div className="-mt-3 mb-[18px] flex gap-1.5">
              <button
                type="button"
                onClick={() => setValues((prev) => ({ ...prev, bookedOn: todayIso }))}
                className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  values.bookedOn === todayIso
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("form.today")}
              </button>
              <button
                type="button"
                onClick={() => setValues((prev) => ({ ...prev, bookedOn: yesterdayIso }))}
                className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  values.bookedOn === yesterdayIso
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("form.yesterday")}
              </button>
            </div>
          </div>
        )}

        <div className={`grid gap-x-4 ${isTransfer ? "" : "sm:grid-cols-2"}`}>
          <TextField
            id={fieldId("description")}
            {...field("description")}
            label={t("form.description")}
            type="text"
            maxLength={MAX_TRANSACTION_DESCRIPTION_LENGTH}
            placeholder={t("form.descriptionPlaceholder")}
            error={errorText(fieldErrors.description)}
          />

          {!isTransfer && (
            <TextField
              id={fieldId("merchant")}
              {...field("merchant")}
              label={t("form.merchant")}
              type="text"
              maxLength={MAX_TRANSACTION_MERCHANT_LENGTH}
              error={errorText(fieldErrors.merchant)}
            />
          )}
        </div>

        <TextField
          id={`${idPrefix}-tags`}
          name="tags"
          value={tagsInput}
          onChange={(e) => setTagsInput(e.target.value)}
          label={t("form.tags")}
          type="text"
          maxLength={200}
          placeholder={t("form.tagsPlaceholder")}
        />

        <div className="mb-[18px]">
          <label htmlFor={fieldId("notes")} className="mb-[7px] block text-[13px] font-semibold">
            {t("form.notes")}
          </label>
          <textarea
            id={fieldId("notes")}
            {...field("notes")}
            rows={2}
            maxLength={MAX_NOTES_LENGTH}
            aria-invalid={fieldErrors.notes ? true : undefined}
            aria-describedby={fieldErrors.notes ? `${idPrefix}-notes-error` : undefined}
            placeholder={t("form.notesPlaceholder")}
            className="block w-full resize-y rounded-[11px] border border-input bg-field px-[15px] py-[11px] text-sm outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring"
          />
          {fieldErrors.notes && (
            <p id={`${idPrefix}-notes-error`} className="mt-1.5 text-caption font-medium text-destructive">
              {errorText(fieldErrors.notes)}
            </p>
          )}
        </div>

        <div className="mt-2 flex gap-3">
          <Button variant="outline" onClick={onDone}>
            {t("form.cancel")}
          </Button>
          <Button type="submit" variant="success">
            <Check size={16} aria-hidden />
            {props.mode === "create"
              ? isPending
                ? t("form.submitting")
                : t("form.submit")
              : isPending
                ? t("form.saving")
                : t("form.save")}
          </Button>
        </div>

        {props.mode === "edit" && (
          <div className="mt-4 border-t border-border pt-4">
            <DeleteTransactionButton
              variant="text"
              transactionId={props.transaction.id}
              description={transactionLabel(
                props.transaction,
                categories.find((category) => category.id === props.transaction.categoryId)?.name,
                t(`form.types.${props.transaction.type}`),
              )}
              isTransfer={props.transaction.type === "transfer"}
              focusAfterDeleteId={props.focusAfterDeleteId}
              onDeleted={props.onDeleted}
            />
          </div>
        )}
      </fieldset>
    </form>
  );
}
