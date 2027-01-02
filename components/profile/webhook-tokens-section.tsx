"use client";

import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconButton } from "@/components/ui/icon-button";
import { createApiTokenAction, deleteApiTokenAction } from "@/lib/actions/api-tokens";
import type { Account, ApiTokenSummary } from "@/lib/types";

/**
 * Personal API / Webhook token manager on /profile for Apple Pay iOS Shortcuts, Android Tasker,
 * and other local Tailscale automations hitting `POST /api/webhooks/quick-add`.
 */
export function WebhookTokensSection({
  tokens: initialTokens,
  accounts,
}: {
  tokens: ApiTokenSummary[];
  accounts: Account[];
}) {
  const t = useTranslations("profile.webhooks");
  const [tokens, setTokens] = useState<ApiTokenSummary[]>(initialTokens);
  const [name, setName] = useState("");
  const [defaultAccountId, setDefaultAccountId] = useState(accounts[0]?.id ?? "");
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const accountsById = new Map(accounts.map((a) => [a.id, a]));

  function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setRevealedToken(null);
    setCopied(false);

    startTransition(async () => {
      const result = await createApiTokenAction({
        name: name.trim(),
        defaultAccountId: defaultAccountId || null,
      });
      if (!result.success || !result.token || !result.rawToken) {
        setError(result.message);
        return;
      }
      setTokens((prev) => [result.token!, ...prev]);
      setRevealedToken(result.rawToken);
      setName("");
    });
  }

  function handleDelete(tokenId: string) {
    setError(null);
    startTransition(async () => {
      const result = await deleteApiTokenAction(tokenId);
      if (!result.success) {
        setError(result.message);
        return;
      }
      setTokens((prev) => prev.filter((item) => item.id !== tokenId));
    });
  }

  async function handleCopyToken() {
    if (!revealedToken) return;
    try {
      await navigator.clipboard.writeText(revealedToken);
      setCopied(true);
    } catch {
      // Ignore clipboard permission denial; user can still copy from the code block.
    }
  }

  const exampleToken = revealedToken ?? "<YOUR_TOKEN>";
  const exampleSnippet = `curl -X POST https://<your-nas>.ts.net/api/webhooks/quick-add \\
  -H "Authorization: Bearer ${exampleToken}" \\
  -H "Content-Type: application/json" \\
  -d '{"amount":"12.50","merchant":"REWE","tags":["apple-pay"]}'`;

  return (
    <Card as="section" className="mx-auto mt-6 w-full max-w-2xl p-5 sm:p-6">
      <div className="mb-4">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <KeyRound size={17} aria-hidden className="text-primary" />
          {t("title")}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground sm:text-sm">{t("subtitle")}</p>
      </div>

      <form onSubmit={handleCreate} className="mb-4 grid gap-2.5 sm:grid-cols-12">
        <label className="block text-xs font-medium sm:col-span-6">
          {t("form.name")}
          <input
            type="text"
            required
            maxLength={80}
            placeholder={t("form.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={pending}
            className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
          />
        </label>
        <label className="block text-xs font-medium sm:col-span-4">
          {t("form.defaultAccount")}
          <select
            value={defaultAccountId}
            onChange={(e) => setDefaultAccountId(e.target.value)}
            disabled={pending}
            className="mt-1 block w-full rounded-[8px] border border-border bg-card px-2.5 py-2 text-sm"
          >
            <option value="">{t("form.firstActive")}</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name} ({acc.currencyCode})
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end sm:col-span-2">
          <Button type="submit" disabled={pending || !name.trim()} className="w-full">
            <Plus size={15} aria-hidden />
            {t("form.create")}
          </Button>
        </div>
      </form>

      {revealedToken && (
        <div className="mb-4 rounded-[10px] border border-success/40 bg-success-bg p-3.5 text-xs">
          <p className="font-semibold text-success">{t("copyOnceWarning")}</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded bg-card px-2.5 py-1.5 font-mono text-xs text-foreground">
              {revealedToken}
            </code>
            <Button type="button" variant="outline" onClick={handleCopyToken} className="shrink-0 px-2.5 py-1.5 text-xs">
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? t("copied") : t("copy")}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-[9px] border border-destructive/40 bg-danger-bg px-3 py-2 text-xs font-semibold text-destructive">
          {error}
        </p>
      )}

      {tokens.length === 0 ? (
        <p className="mb-4 text-xs text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="mb-4 divide-y divide-border rounded-[10px] border border-border">
          {tokens.map((token) => {
            const acc = token.defaultAccountId ? accountsById.get(token.defaultAccountId) : undefined;
            return (
              <li key={token.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-foreground">
                    <bdi>{token.name}</bdi>
                  </div>
                  <div className="text-muted-foreground">
                    {acc ? t("defaultAccountLabel", { account: acc.name }) : t("form.firstActive")}
                    {token.lastUsedAt ? ` · ${t("lastUsed", { date: token.lastUsedAt.slice(0, 10) })}` : ""}
                  </div>
                </div>
                <IconButton
                  label={t("revoke", { name: token.name })}
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => handleDelete(token.id)}
                >
                  <Trash2 size={14} aria-hidden />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}

      <details className="rounded-[10px] border border-border bg-muted/40 p-3 text-xs">
        <summary className="cursor-pointer font-semibold text-foreground">{t("shortcutGuideTitle")}</summary>
        <p className="mt-2 text-muted-foreground">{t("shortcutGuideBody")}</p>
        <pre className="mt-2 overflow-x-auto rounded bg-card p-2.5 font-mono text-[11px] text-foreground">
          {exampleSnippet}
        </pre>
      </details>
    </Card>
  );
}
