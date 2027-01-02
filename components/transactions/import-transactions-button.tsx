"use client";

import {
  CheckCircle2,
  FileSpreadsheet,
  Landmark,
  LoaderCircle,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import type { AccountOption } from "@/components/transactions/transaction-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Modal } from "@/components/ui/modal";
import {
  commitTransactionImportAction,
  deleteImportTemplateAction,
  loadMonobankAccountsAction,
  previewMonobankImportAction,
  previewTransactionImportAction,
  saveImportTemplateAction,
} from "@/lib/actions/transaction-import";
import { formatAmount } from "@/lib/format";
import { BUILTIN_CSV_PRESETS, parseImportText } from "@/lib/import/presets";
import type {
  AmountMode,
  ColumnSelector,
  CsvDelimiter,
  CsvTemplateConfig,
  DecimalSeparator,
  ImportDateFormat,
  ImportParseResult,
  ImportPreviewRow,
  ImportPreviewSummary,
  SavedImportTemplate,
} from "@/lib/import/types";
import type { MonobankAccountSummary } from "@/lib/server/connectors/monobank";
import { TRANSACTION_IMPORT_MAX_BYTES } from "@/lib/transaction-import";

type CategoryOption = {
  id: string;
  name: string;
  types: ("expense" | "income")[];
};

type ImportTab = "file" | "monobank";

const PREVIEW_DISPLAY_LIMIT = 200;

function selectorToHeaderValue(selector: ColumnSelector | undefined, headers: string[]): string {
  if (selector === undefined) return "";
  if (typeof selector === "number") return headers[selector] ?? "";
  const candidates = Array.isArray(selector) ? selector : [selector];
  const lowerHeaders = headers.map((h) => h.trim().toLowerCase());
  for (const candidate of candidates) {
    const idx = lowerHeaders.indexOf(candidate.trim().toLowerCase());
    if (idx !== -1) return headers[idx]!;
  }
  for (const candidate of candidates) {
    const lower = candidate.trim().toLowerCase();
    if (lower.length < 4) continue;
    const idx = lowerHeaders.findIndex((h) => h.startsWith(lower));
    if (idx !== -1) return headers[idx]!;
  }
  return "";
}

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/**
 * Extensible multi-format transaction importer:
 * - File tab: Auto-detect, built-in bank presets (N26, Deutsche Bank, Monobank, Zenmoney, JSON),
 *   saved custom CSV templates, and visual column mapper for any arbitrary CSV/TSV bank export.
 * - Monobank API tab: direct personal-token sync through the same dedup + auto-categorization pipeline.
 */
export function ImportTransactionsButton({
  accounts,
  categories,
  savedTemplates: initialSavedTemplates,
  selectedAccountId,
}: {
  accounts: AccountOption[];
  categories: CategoryOption[];
  savedTemplates: SavedImportTemplate[];
  selectedAccountId?: string;
}) {
  const t = useTranslations("transactionImport");
  const common = useTranslations("common");
  const transactions = useTranslations("transactions");
  const types = useTranslations("transactions.form.types");
  const locale = useLocale();

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ImportTab>("file");
  const [accountId, setAccountId] = useState(selectedAccountId ?? accounts[0]?.id ?? "");
  const [savedTemplates, setSavedTemplates] = useState<SavedImportTemplate[]>(initialSavedTemplates);

  // File tab state
  const [templateId, setTemplateId] = useState<string>("auto");
  const [rawFile, setRawFile] = useState<{ name: string; text: string } | null>(null);
  const [parseResult, setParseResult] = useState<ImportParseResult | null>(null);
  const [sourceAccountFilter, setSourceAccountFilter] = useState<string>("");
  const [showMapper, setShowMapper] = useState(false);
  const [customConfig, setCustomConfig] = useState<CsvTemplateConfig | null>(null);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  // Monobank API tab state
  const [monoToken, setMonoToken] = useState("");
  const [monoClientName, setMonoClientName] = useState<string | null>(null);
  const [monoAccounts, setMonoAccounts] = useState<MonobankAccountSummary[]>([]);
  const [selectedMonoAccountId, setSelectedMonoAccountId] = useState("");
  const [monoFromDate, setMonoFromDate] = useState(() => isoDateDaysAgo(30));
  const [monoToDate, setMonoToDate] = useState(() => isoDateDaysAgo(0));

  // Shared preview & commit state
  const [preview, setPreview] = useState<ImportPreviewSummary | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [categoryOverrides, setCategoryOverrides] = useState<Record<number, string>>({});
  const [createMissingCategories, setCreateMissingCategories] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [pending, startTransition] = useTransition();
  const busyRef = useRef(false);

  const busy = pending || reading;
  const account = accounts.find((entry) => entry.id === accountId);
  const currencyMismatch =
    tab === "file" &&
    !!parseResult?.detectedCurrency &&
    !!account &&
    parseResult.detectedCurrency !== account.currencyCode;

  function resetModalState() {
    setError(null);
    setTemplateNotice(null);
    setRawFile(null);
    setParseResult(null);
    setSourceAccountFilter("");
    setShowMapper(false);
    setCustomConfig(null);
    setPreview(null);
    setSelectedIndices(new Set());
    setCategoryOverrides({});
    setNewTemplateName("");
  }

  function applyPreviewSummary(summary: ImportPreviewSummary) {
    setPreview(summary);
    const initialSelected = new Set<number>();
    summary.rows.forEach((row, index) => {
      if (!row.isDuplicate) initialSelected.add(index);
    });
    setSelectedIndices(initialSelected);
    setCategoryOverrides({});
  }

  function runFileParseAndPreview(
    fileText: string,
    targetAccount: AccountOption,
    chosenTemplateId: string,
    overrideConfig?: CsvTemplateConfig,
    chosenSourceAccount?: string,
  ) {
    setError(null);
    const parsed = parseImportText(fileText, {
      templateId: chosenTemplateId,
      customCsvConfig: overrideConfig,
      savedTemplates,
      minorUnit: targetAccount.minorUnit,
      sourceAccountFilter: chosenSourceAccount || null,
    });
    if ("error" in parsed) {
      setParseResult(null);
      setPreview(null);
      setError(parsed.error);
      return;
    }

    setParseResult(parsed);
    if (parsed.effectiveCsvConfig) {
      setCustomConfig(parsed.effectiveCsvConfig);
    }
    if (parsed.resolvedTemplateId === "generic-csv" && !overrideConfig) {
      setShowMapper(true);
    }

    if (parsed.rows.length === 0) {
      setPreview({
        rows: [],
        newCount: 0,
        duplicateCount: 0,
        possibleDuplicateCount: 0,
        autoCategorizedCount: 0,
        newCategories: [],
      });
      setSelectedIndices(new Set());
      return;
    }

    startTransition(async () => {
      const response = await previewTransactionImportAction({
        accountId: targetAccount.id,
        sourceNamespace: parsed.resolvedTemplateId,
        rows: parsed.rows,
      });
      if (!response.success || !response.preview) {
        setPreview(null);
        setError(response.message || t("invalid"));
        return;
      }
      applyPreviewSummary(response.preview);
    });
  }

  async function handleFileSelected(file: File) {
    if (busyRef.current || !account) return;
    setError(null);
    setTemplateNotice(null);
    setPreview(null);
    setParseResult(null);
    setSourceAccountFilter("");
    if (file.size > TRANSACTION_IMPORT_MAX_BYTES) {
      setError(t("tooLarge"));
      return;
    }
    busyRef.current = true;
    setReading(true);
    try {
      const text = await file.text();
      setRawFile({ name: file.name, text });
      runFileParseAndPreview(text, account, templateId);
    } catch {
      setError(t("readError"));
    } finally {
      busyRef.current = false;
      setReading(false);
    }
  }

  function handleAccountChange(nextAccountId: string) {
    setAccountId(nextAccountId);
    const nextAccount = accounts.find((entry) => entry.id === nextAccountId);
    if (tab === "file" && rawFile && nextAccount) {
      runFileParseAndPreview(rawFile.text, nextAccount, templateId, showMapper ? (customConfig ?? undefined) : undefined, sourceAccountFilter);
    } else {
      setPreview(null);
    }
  }

  function handleTemplateChange(nextTemplateId: string) {
    setTemplateId(nextTemplateId);
    setTemplateNotice(null);
    setSourceAccountFilter("");
    setShowMapper(nextTemplateId === "generic-csv");
    if (rawFile && account) {
      runFileParseAndPreview(rawFile.text, account, nextTemplateId);
    }
  }

  function handleSaveTemplate() {
    if (!customConfig || !newTemplateName.trim()) return;
    setError(null);
    setTemplateNotice(null);
    startTransition(async () => {
      const result = await saveImportTemplateAction(newTemplateName.trim(), customConfig);
      if (!result.success || !result.template) {
        setError(result.message);
        return;
      }
      setSavedTemplates((prev) =>
        [...prev, result.template!].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setTemplateId(`saved:${result.template.id}`);
      setNewTemplateName("");
      setTemplateNotice(t("templateSaved", { name: result.template.name }));
    });
  }

  function handleDeleteSavedTemplate() {
    if (!templateId.startsWith("saved:")) return;
    const id = templateId.slice("saved:".length);
    setError(null);
    startTransition(async () => {
      const result = await deleteImportTemplateAction(id);
      if (!result.success) {
        setError(result.message);
        return;
      }
      setSavedTemplates((prev) => prev.filter((item) => item.id !== id));
      setTemplateId("auto");
      setTemplateNotice(t("templateDeleted"));
    });
  }

  function handleLoadMonobankAccounts() {
    if (!monoToken.trim()) return;
    setError(null);
    setPreview(null);
    startTransition(async () => {
      const result = await loadMonobankAccountsAction(monoToken.trim());
      if (!result.success || !result.accounts) {
        setError(result.message);
        return;
      }
      setMonoClientName(result.clientName ?? "Monobank");
      setMonoAccounts(result.accounts);
      const matchingAccount = result.accounts.find((entry) => entry.currencyCode === account?.currencyCode);
      setSelectedMonoAccountId(matchingAccount?.id ?? result.accounts[0]?.id ?? "");
    });
  }

  function handlePreviewMonobank() {
    const monoAccount = monoAccounts.find((entry) => entry.id === selectedMonoAccountId);
    if (!monoAccount || !account) return;
    setError(null);
    startTransition(async () => {
      const result = await previewMonobankImportAction({
        token: monoToken.trim(),
        monobankAccountId: monoAccount.id,
        currencyCode: monoAccount.currencyCode,
        fromIsoDate: monoFromDate,
        toIsoDate: monoToDate,
        destinationAccountId: account.id,
      });
      if (!result.success || !result.preview) {
        setError(result.message);
        return;
      }
      applyPreviewSummary(result.preview);
    });
  }

  function handleConfirmImport() {
    if (!preview || !account || selectedIndices.size === 0 || currencyMismatch) return;
    setError(null);
    const items = preview.rows
      .map((row, index) => ({ row, index }))
      .filter(({ index }) => selectedIndices.has(index))
      .map(({ row, index }) => {
        const override = categoryOverrides[index];
        let categoryId = row.resolvedCategoryId;
        let categoryName = row.categorySource === "new" ? row.resolvedCategoryName : null;
        if (override !== undefined) {
          if (override === "__none__") {
            categoryId = null;
            categoryName = null;
          } else if (override === "__new__") {
            categoryId = null;
            categoryName = row.resolvedCategoryName;
          } else {
            categoryId = override;
            categoryName = null;
          }
        }
        return {
          importHash: row.importHash,
          type: row.type,
          amountMinor: row.amountMinor,
          bookedOn: row.bookedOn,
          occurredAt: row.occurredAt,
          description: row.description,
          merchant: row.merchant,
          notes: row.notes,
          categoryId,
          categoryName,
        };
      });

    startTransition(async () => {
      const result = await commitTransactionImportAction({
        accountId: account.id,
        items,
        createMissingCategories,
      });
      if (!result.success) {
        setError(result.status === 409 ? transactions("errors.accountArchived") : result.message || t("invalid"));
        return;
      }
      const imported = result.imported ?? 0;
      const skipped = (result.skippedDuplicates ?? 0) + preview.duplicateCount;
      setToast(
        skipped > 0
          ? t("successWithSkipped", { count: imported, skipped })
          : t("success", { count: imported }),
      );
      resetModalState();
      setOpen(false);
    });
  }

  function toggleRow(index: number) {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function toggleAllNonDuplicates(checked: boolean) {
    if (!preview) return;
    if (!checked) {
      setSelectedIndices(new Set());
      return;
    }
    const next = new Set<number>();
    preview.rows.forEach((row, index) => {
      if (!row.isDuplicate) next.add(index);
    });
    setSelectedIndices(next);
  }

  function updateCsvColumn(field: keyof CsvTemplateConfig["columns"], headerValue: string) {
    if (!customConfig) return;
    const nextColumns = { ...customConfig.columns };
    if (!headerValue) {
      delete nextColumns[field];
    } else {
      nextColumns[field] = headerValue;
    }
    setCustomConfig({ ...customConfig, columns: nextColumns });
  }

  const resolvedPresetLabel = (id: string): string => {
    if (id === "accounting3000-json") return t("presets.json");
    if (id === "generic-csv") return t("presets.genericCsv");
    const builtin = BUILTIN_CSV_PRESETS.find((p) => p.id === id);
    if (builtin) return builtin.label;
    if (id.startsWith("saved:")) {
      const saved = savedTemplates.find((item) => item.id === id.slice("saved:".length));
      return saved?.name ?? id;
    }
    return id;
  };

  const selectedMonoAccount = monoAccounts.find((entry) => entry.id === selectedMonoAccountId);
  const monoCurrencyMismatch =
    tab === "monobank" &&
    !!selectedMonoAccount &&
    !!account &&
    selectedMonoAccount.currencyCode !== account.currencyCode;

  const displayedPreviewRows = preview ? preview.rows.slice(0, PREVIEW_DISPLAY_LIMIT) : [];

  return (
    <div>
      <IconButton
        label={t("title")}
        variant="primary"
        size="lg"
        disabled={accounts.length === 0}
        onClick={() => {
          resetModalState();
          setToast(null);
          setOpen(true);
        }}
      >
        <Upload size={16} aria-hidden className="shrink-0" />
      </IconButton>

      <div role="status" className="pointer-events-none fixed end-4 top-4 z-20 max-w-[calc(100%-2rem)]">
        {toast && (
          <p className="w-fit max-w-sm rounded-[8px] border border-success/40 bg-success-bg px-3 py-2 text-xs font-medium break-words text-success shadow-lg">
            {toast}
          </p>
        )}
      </div>

      <Modal
        className="w-[54rem]!"
        open={open}
        title={t("title")}
        busy={busy}
        onClose={() => {
          setOpen(false);
          resetModalState();
        }}
      >
        <div className="space-y-4">
          {/* Source mode tabs */}
          <div className="flex gap-2 border-b border-border pb-3" role="tablist" aria-label={t("sourceTabs")}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "file"}
              onClick={() => {
                setTab("file");
                setError(null);
                setPreview(null);
              }}
              className={`inline-flex items-center gap-2 rounded-[9px] px-3.5 py-2 text-sm font-semibold transition-colors ${
                tab === "file"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileSpreadsheet size={15} aria-hidden />
              {t("tabs.file")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "monobank"}
              onClick={() => {
                setTab("monobank");
                setError(null);
                setPreview(null);
              }}
              className={`inline-flex items-center gap-2 rounded-[9px] px-3.5 py-2 text-sm font-semibold transition-colors ${
                tab === "monobank"
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              }`}
            >
              <Landmark size={15} aria-hidden />
              {t("tabs.monobank")}
            </button>
          </div>

          <div role="status">
            {busy && (
              <div className="rounded-[11px] border border-primary/50 bg-accent p-3">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-accent-foreground">
                  <LoaderCircle size={18} aria-hidden className="shrink-0 text-primary motion-safe:animate-spin" />
                  <span>{reading ? t("reading") : t("importing")}</span>
                </div>
              </div>
            )}
          </div>

          <fieldset disabled={busy} aria-busy={busy} className="space-y-4">
            {/* Shared destination account picker */}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                {t("account")}
                <select
                  data-autofocus
                  className="mt-1 block w-full rounded-[9px] border border-border bg-card px-3 py-2 text-sm"
                  value={accountId}
                  onChange={(event) => handleAccountChange(event.target.value)}
                  required
                >
                  {accounts.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name} ({entry.currencyCode})
                    </option>
                  ))}
                </select>
              </label>

              {tab === "file" && (
                <div className="flex items-end gap-2">
                  <label className="block min-w-0 flex-1 text-sm font-medium">
                    {t("template")}
                    <select
                      className="mt-1 block w-full rounded-[9px] border border-border bg-card px-3 py-2 text-sm"
                      value={templateId}
                      onChange={(event) => handleTemplateChange(event.target.value)}
                    >
                      <option value="auto">{t("presets.auto")}</option>
                      <optgroup label={t("presets.builtInGroup")}>
                        {BUILTIN_CSV_PRESETS.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.label}
                          </option>
                        ))}
                        <option value="accounting3000-json">{t("presets.json")}</option>
                        <option value="generic-csv">{t("presets.genericCsv")}</option>
                      </optgroup>
                      {savedTemplates.length > 0 && (
                        <optgroup label={t("presets.savedGroup")}>
                          {savedTemplates.map((tpl) => (
                            <option key={tpl.id} value={`saved:${tpl.id}`}>
                              {tpl.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                  {templateId.startsWith("saved:") && (
                    <IconButton
                      label={t("deleteTemplate")}
                      size="md"
                      variant="outline"
                      onClick={handleDeleteSavedTemplate}
                    >
                      <Trash2 size={15} aria-hidden />
                    </IconButton>
                  )}
                </div>
              )}
            </div>

            {templateNotice && (
              <p className="rounded-[9px] border border-success/40 bg-success-bg px-3 py-2 text-xs font-medium text-success">
                {templateNotice}
              </p>
            )}

            {/* FILE IMPORT TAB */}
            {tab === "file" && (
              <>
                <label className="block rounded-[11px] border border-border bg-muted p-4 text-sm font-semibold">
                  {t("file")}
                  <input
                    key={String(open)}
                    className="mt-2.5 block w-full min-w-0 rounded-[8px] text-sm text-muted-foreground file:me-3 file:cursor-pointer file:rounded-[8px] file:border-0 file:bg-primary file:px-4 file:py-2 file:font-semibold file:text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:opacity-60"
                    type="file"
                    accept=".csv,.tsv,.txt,.json,text/csv,application/json"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void handleFileSelected(file);
                    }}
                  />
                  <span className="mt-2 block text-xs font-normal text-muted-foreground">{t("help")}</span>
                </label>

                {rawFile && parseResult && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        <bdi>{rawFile.name}</bdi>
                      </span>
                      <Badge>{t("detectedTemplate", { template: resolvedPresetLabel(parseResult.resolvedTemplateId) })}</Badge>
                      {parseResult.skippedRows > 0 && (
                        <span className="text-muted-foreground">
                          {t("skippedSourceRows", { count: parseResult.skippedRows })}
                        </span>
                      )}
                    </div>
                    {parseResult.headers && parseResult.headers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMapper((v) => !v)}
                        className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                      >
                        <SlidersHorizontal size={13} aria-hidden />
                        {showMapper ? t("hideMapper") : t("customizeColumns")}
                      </button>
                    )}
                  </div>
                )}

                {/* Multi-account filter (e.g. Zenmoney export) */}
                {parseResult && parseResult.sourceAccounts.length > 1 && rawFile && account && (
                  <label className="block rounded-[10px] border border-border bg-muted/60 p-3 text-sm font-medium">
                    {t("sourceAccountFilter")}
                    <select
                      className="mt-1.5 block w-full rounded-[8px] border border-border bg-card px-3 py-1.5 text-sm"
                      value={sourceAccountFilter}
                      onChange={(event) => {
                        const next = event.target.value;
                        setSourceAccountFilter(next);
                        runFileParseAndPreview(
                          rawFile.text,
                          account,
                          templateId,
                          showMapper ? (customConfig ?? undefined) : undefined,
                          next,
                        );
                      }}
                    >
                      <option value="">{t("allSourceAccounts")}</option>
                      {parseResult.sourceAccounts.map((src) => (
                        <option key={src} value={src}>
                          {src}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {/* Declarative CSV Column Mapper + Save Template */}
                {showMapper && parseResult?.headers && customConfig && rawFile && account && (
                  <div className="space-y-3 rounded-[11px] border border-border bg-muted/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{t("mapperTitle")}</h3>
                      <span className="text-xs text-muted-foreground">{t("mapperHint")}</span>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-4">
                      <label className="block text-xs font-medium">
                        {t("mapper.delimiter")}
                        <select
                          className="mt-1 block w-full rounded border border-border bg-card px-2 py-1.5 text-xs"
                          value={customConfig.delimiter}
                          onChange={(e) =>
                            setCustomConfig({ ...customConfig, delimiter: e.target.value as CsvDelimiter })
                          }
                        >
                          <option value="auto">{t("mapper.auto")}</option>
                          <option value=",">, (Comma)</option>
                          <option value=";">; (Semicolon)</option>
                          <option value={"\t"}>Tab</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        {t("mapper.dateFormat")}
                        <select
                          className="mt-1 block w-full rounded border border-border bg-card px-2 py-1.5 text-xs"
                          value={customConfig.dateFormat}
                          onChange={(e) =>
                            setCustomConfig({ ...customConfig, dateFormat: e.target.value as ImportDateFormat })
                          }
                        >
                          <option value="auto">{t("mapper.auto")}</option>
                          <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                          <option value="DD.MM.YYYY">DD.MM.YYYY</option>
                          <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                          <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        {t("mapper.decimal")}
                        <select
                          className="mt-1 block w-full rounded border border-border bg-card px-2 py-1.5 text-xs"
                          value={customConfig.decimalSeparator}
                          onChange={(e) =>
                            setCustomConfig({
                              ...customConfig,
                              decimalSeparator: e.target.value as DecimalSeparator,
                            })
                          }
                        >
                          <option value="auto">{t("mapper.auto")}</option>
                          <option value=".">1,234.56 (.)</option>
                          <option value=",">1.234,56 (,)</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        {t("mapper.amountMode")}
                        <select
                          className="mt-1 block w-full rounded border border-border bg-card px-2 py-1.5 text-xs"
                          value={customConfig.amountMode}
                          onChange={(e) =>
                            setCustomConfig({ ...customConfig, amountMode: e.target.value as AmountMode })
                          }
                        >
                          <option value="signed">{t("mapper.amountSigned")}</option>
                          <option value="split">{t("mapper.amountSplit")}</option>
                        </select>
                      </label>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <ColumnSelect
                        label={t("mapper.colDate")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.date, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("date", v)}
                        required
                      />
                      {customConfig.amountMode === "signed" ? (
                        <ColumnSelect
                          label={t("mapper.colAmount")}
                          headers={parseResult.headers}
                          sampleRow={parseResult.sampleRows?.[0]}
                          value={selectorToHeaderValue(customConfig.columns.amount, parseResult.headers)}
                          onChange={(v) => updateCsvColumn("amount", v)}
                          required
                        />
                      ) : (
                        <>
                          <ColumnSelect
                            label={t("mapper.colDebit")}
                            headers={parseResult.headers}
                            sampleRow={parseResult.sampleRows?.[0]}
                            value={selectorToHeaderValue(customConfig.columns.debit, parseResult.headers)}
                            onChange={(v) => updateCsvColumn("debit", v)}
                          />
                          <ColumnSelect
                            label={t("mapper.colCredit")}
                            headers={parseResult.headers}
                            sampleRow={parseResult.sampleRows?.[0]}
                            value={selectorToHeaderValue(customConfig.columns.credit, parseResult.headers)}
                            onChange={(v) => updateCsvColumn("credit", v)}
                          />
                        </>
                      )}
                      <ColumnSelect
                        label={t("mapper.colDescription")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.description, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("description", v)}
                      />
                      <ColumnSelect
                        label={t("mapper.colMerchant")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.merchant, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("merchant", v)}
                      />
                      <ColumnSelect
                        label={t("mapper.colCategory")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.category, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("category", v)}
                      />
                      <ColumnSelect
                        label={t("mapper.colNotes")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.notes, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("notes", v)}
                      />
                      <ColumnSelect
                        label={t("mapper.colCurrency")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.currency, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("currency", v)}
                      />
                      <ColumnSelect
                        label={t("mapper.colExternalId")}
                        headers={parseResult.headers}
                        sampleRow={parseResult.sampleRows?.[0]}
                        value={selectorToHeaderValue(customConfig.columns.externalId, parseResult.headers)}
                        onChange={(v) => updateCsvColumn("externalId", v)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs font-medium">
                        <input
                          type="checkbox"
                          checked={Boolean(customConfig.invertSign)}
                          onChange={(e) => setCustomConfig({ ...customConfig, invertSign: e.target.checked })}
                        />
                        {t("mapper.invertSign")}
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          runFileParseAndPreview(rawFile.text, account, "generic-csv", customConfig, sourceAccountFilter)
                        }
                      >
                        {t("mapper.apply")}
                      </Button>
                    </div>

                    {/* Save custom template for reuse */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      <input
                        type="text"
                        placeholder={t("saveTemplatePlaceholder")}
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        maxLength={80}
                        className="min-w-0 flex-1 rounded-[8px] border border-border bg-card px-3 py-1.5 text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!newTemplateName.trim()}
                        onClick={handleSaveTemplate}
                      >
                        <Save size={14} aria-hidden />
                        {t("saveTemplate")}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* MONOBANK API TAB */}
            {tab === "monobank" && (
              <div className="space-y-3 rounded-[11px] border border-border bg-muted/50 p-4">
                <p className="text-xs text-muted-foreground">{t("monobank.help")}</p>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block min-w-0 flex-1 text-sm font-medium">
                    {t("monobank.token")}
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder={t("monobank.tokenPlaceholder")}
                      value={monoToken}
                      onChange={(e) => setMonoToken(e.target.value)}
                      className="mt-1 block w-full rounded-[8px] border border-border bg-card px-3 py-2 text-sm"
                    />
                  </label>
                  <Button type="button" variant="outline" disabled={!monoToken.trim()} onClick={handleLoadMonobankAccounts}>
                    {t("monobank.loadCards")}
                  </Button>
                </div>

                {monoAccounts.length > 0 && (
                  <div className="space-y-3 border-t border-border pt-3">
                    {monoClientName && (
                      <p className="text-xs font-semibold text-foreground">
                        {t("monobank.connectedAs", { name: monoClientName })}
                      </p>
                    )}
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="block text-xs font-medium sm:col-span-3">
                        {t("monobank.selectCard")}
                        <select
                          className="mt-1 block w-full rounded-[8px] border border-border bg-card px-3 py-2 text-sm"
                          value={selectedMonoAccountId}
                          onChange={(e) => setSelectedMonoAccountId(e.target.value)}
                        >
                          {monoAccounts.map((card) => (
                            <option key={card.id} value={card.id}>
                              {card.label} — {formatAmount(card.balanceMinor, card.currencyCode, 2, locale)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-medium">
                        {t("monobank.from")}
                        <input
                          type="date"
                          value={monoFromDate}
                          onChange={(e) => setMonoFromDate(e.target.value)}
                          className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-1.5 text-sm"
                        />
                      </label>
                      <label className="block text-xs font-medium">
                        {t("monobank.to")}
                        <input
                          type="date"
                          value={monoToDate}
                          onChange={(e) => setMonoToDate(e.target.value)}
                          className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-1.5 text-sm"
                        />
                      </label>
                      <div className="flex items-end">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!selectedMonoAccountId || monoCurrencyMismatch}
                          onClick={handlePreviewMonobank}
                          className="w-full"
                        >
                          {t("monobank.fetchPreview")}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SHARED PREVIEW TABLE */}
            {preview && account && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge className="bg-success-bg text-success">
                    <CheckCircle2 size={12} aria-hidden className="me-1 inline" />
                    {t("stats.new", { count: preview.newCount })}
                  </Badge>
                  {preview.duplicateCount > 0 && (
                    <Badge>{t("stats.duplicates", { count: preview.duplicateCount })}</Badge>
                  )}
                  {preview.autoCategorizedCount > 0 && (
                    <Badge className="bg-accent text-accent-foreground">
                      <Sparkles size={12} aria-hidden className="me-1 inline" />
                      {t("stats.autoCategorized", { count: preview.autoCategorizedCount })}
                    </Badge>
                  )}
                  {preview.possibleDuplicateCount > 0 && (
                    <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
                      {t("stats.possibleManual", { count: preview.possibleDuplicateCount })}
                    </Badge>
                  )}
                </div>

                {preview.newCategories.length > 0 && (
                  <label className="flex items-start gap-2 rounded-[9px] border border-border bg-muted/60 px-3 py-2 text-xs">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={createMissingCategories}
                      onChange={(e) => setCreateMissingCategories(e.target.checked)}
                    />
                    <span>
                      {t("createMissingCategories", {
                        count: preview.newCategories.length,
                        names: preview.newCategories.slice(0, 6).join(", "),
                      })}
                    </span>
                  </label>
                )}

                {preview.rows.length > 0 ? (
                  <div className="max-h-72 overflow-auto rounded-[11px] border border-border bg-muted/40">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-muted text-muted-foreground">
                        <tr>
                          <th scope="col" className="w-8 p-2.5 text-center">
                            <input
                              type="checkbox"
                              aria-label={t("selectAll")}
                              checked={preview.newCount > 0 && selectedIndices.size >= preview.newCount}
                              onChange={(e) => toggleAllNonDuplicates(e.target.checked)}
                            />
                          </th>
                          <th scope="col" className="p-2.5 text-start">{t("date")}</th>
                          <th scope="col" className="p-2.5 text-start">{t("description")}</th>
                          <th scope="col" className="p-2.5 text-start">{transactions("form.category")}</th>
                          <th scope="col" className="p-2.5 text-end">{t("amount")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {displayedPreviewRows.map((entry, index) => (
                          <PreviewTableRow
                            key={`${entry.importHash}-${index}`}
                            entry={entry}
                            index={index}
                            checked={selectedIndices.has(index)}
                            onToggle={() => toggleRow(index)}
                            categories={categories}
                            categoryOverride={categoryOverrides[index]}
                            onCategoryChange={(value) =>
                              setCategoryOverrides((prev) => ({ ...prev, [index]: value }))
                            }
                            account={account}
                            locale={locale}
                            defaultLabel={types(entry.type)}
                            uncategorisedLabel={transactions("uncategorised")}
                            duplicateLabel={t("badges.duplicate")}
                            similarLabel={t("badges.similar")}
                            ruleLabel={t("badges.rule")}
                            newCategoryLabel={t("badges.newCategory")}
                          />
                        ))}
                      </tbody>
                    </table>
                    {preview.rows.length > PREVIEW_DISPLAY_LIMIT && (
                      <p className="border-t border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
                        {t("previewTruncated", {
                          shown: PREVIEW_DISPLAY_LIMIT,
                          total: preview.rows.length,
                        })}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="rounded-[9px] bg-muted px-3 py-3 text-xs text-muted-foreground">{t("emptyPreview")}</p>
                )}
              </div>
            )}

            {(currencyMismatch || monoCurrencyMismatch) && (
              <p role="alert" className="rounded-[11px] border border-destructive/40 bg-danger-bg p-3 text-sm font-semibold text-destructive">
                {t("currencyMismatch")}
              </p>
            )}
            {error && (
              <p role="alert" className="rounded-[11px] border border-destructive/40 bg-danger-bg p-3 text-sm font-semibold text-destructive">
                {error}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  resetModalState();
                }}
              >
                {common("cancel")}
              </Button>
              <Button
                type="button"
                disabled={!preview || !account || selectedIndices.size === 0 || currencyMismatch || monoCurrencyMismatch}
                onClick={handleConfirmImport}
              >
                {selectedIndices.size > 0
                  ? t("confirmCount", { count: selectedIndices.size })
                  : t("confirm")}
              </Button>
            </div>
          </fieldset>
        </div>
      </Modal>
    </div>
  );
}

function ColumnSelect({
  label,
  headers,
  sampleRow,
  value,
  onChange,
  required,
}: {
  label: string;
  headers: string[];
  sampleRow?: string[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <label className="block text-xs font-medium">
      {label}
      {required && <span className="ms-0.5 text-destructive">*</span>}
      <select
        className="mt-1 block w-full rounded border border-border bg-card px-2 py-1.5 text-xs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {headers.map((header, idx) => {
          const sample = sampleRow?.[idx]?.trim();
          const labelText = sample ? `${header} (${sample.slice(0, 22)})` : header;
          return (
            <option key={`${header}-${idx}`} value={header}>
              {labelText}
            </option>
          );
        })}
      </select>
    </label>
  );
}

function PreviewTableRow({
  entry,
  checked,
  onToggle,
  categories,
  categoryOverride,
  onCategoryChange,
  account,
  locale,
  defaultLabel,
  uncategorisedLabel,
  duplicateLabel,
  similarLabel,
  ruleLabel,
  newCategoryLabel,
}: {
  entry: ImportPreviewRow;
  index: number;
  checked: boolean;
  onToggle: () => void;
  categories: CategoryOption[];
  categoryOverride?: string;
  onCategoryChange: (value: string) => void;
  account: AccountOption;
  locale: string;
  defaultLabel: string;
  uncategorisedLabel: string;
  duplicateLabel: string;
  similarLabel: string;
  ruleLabel: string;
  newCategoryLabel: string;
}) {
  const compatibleCategories = categories.filter((cat) => cat.types.includes(entry.type));
  const selectValue =
    categoryOverride !== undefined
      ? categoryOverride
      : entry.resolvedCategoryId
        ? entry.resolvedCategoryId
        : entry.categorySource === "new"
          ? "__new__"
          : "__none__";

  return (
    <tr className={entry.isDuplicate ? "opacity-55" : ""}>
      <td className="p-2 text-center">
        <input type="checkbox" checked={checked} onChange={onToggle} disabled={entry.isDuplicate} />
      </td>
      <td className="p-2 whitespace-nowrap">
        <bdi>{entry.bookedOn}</bdi>
      </td>
      <td className="max-w-56 p-2 break-words">
        <div className="font-medium text-foreground">
          <bdi>{entry.merchant || entry.description || defaultLabel}</bdi>
        </div>
        {entry.merchant && entry.description && entry.description !== entry.merchant && (
          <div className="truncate text-[11px] text-muted-foreground">
            <bdi>{entry.description}</bdi>
          </div>
        )}
        <div className="mt-0.5 flex flex-wrap gap-1">
          {entry.isDuplicate && <Badge>{duplicateLabel}</Badge>}
          {entry.isPossibleManualDuplicate && (
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">{similarLabel}</Badge>
          )}
        </div>
      </td>
      <td className="p-2">
        <div className="flex items-center gap-1.5">
          <select
            aria-label={entry.description || defaultLabel}
            disabled={entry.isDuplicate}
            value={selectValue}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="max-w-36 rounded border border-border bg-card px-1.5 py-1 text-xs"
          >
            <option value="__none__">{uncategorisedLabel}</option>
            {entry.categorySource === "new" && entry.resolvedCategoryName && (
              <option value="__new__">
                + {entry.resolvedCategoryName}
              </option>
            )}
            {compatibleCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          {categoryOverride === undefined && entry.categorySource === "rule" && (
            <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-accent-foreground">
              {ruleLabel}
            </span>
          )}
          {categoryOverride === undefined && entry.categorySource === "new" && (
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
              {newCategoryLabel}
            </span>
          )}
        </div>
      </td>
      <td
        className={`p-2 text-end font-semibold whitespace-nowrap ${
          entry.amountMinor > 0 ? "text-success" : "text-foreground"
        }`}
      >
        <bdi>{formatAmount(entry.amountMinor, account.currencyCode, account.minorUnit, locale)}</bdi>
      </td>
    </tr>
  );
}
