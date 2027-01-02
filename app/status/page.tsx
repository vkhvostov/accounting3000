import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { SystemStatus } from "@/components/system-status";
import { LocaleSwitcher } from "@/components/ui/locale-switcher";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("systemStatus");
  return { title: t("title") };
}

/** Lightweight operational status page polling `/api/health`. */
export default async function StatusPage() {
  const t = await getTranslations("nav");
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-4 pt-6">
        <Link href="/dashboard" className="text-sm font-semibold text-primary hover:opacity-80 dark:text-accent-foreground">
          ← {t("back")}
        </Link>
        <div className="flex items-center gap-2">
          <LocaleSwitcher variant="pill" />
          <ThemeToggle variant="app" />
        </div>
      </header>
      <main id="main" className="flex flex-1 items-center justify-center px-4 py-8">
        <SystemStatus />
      </main>
    </div>
  );
}
