import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { Geist, Geist_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

import { AuthProvider } from "@/lib/auth-context";
import { getCurrentUser } from "@/lib/dal";
import { getTheme } from "@/lib/theme.server";
import { ThemeProvider } from "@/lib/theme-context";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "latin-ext", "cyrillic"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f8fb" },
    { media: "(prefers-color-scheme: dark)", color: "#080e19" },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return {
    title: { default: t("appTitle"), template: `%s · ${t("appTitle")}` },
    description: t("appDescription"),
    appleWebApp: {
      capable: true,
      title: t("appTitle"),
      statusBarStyle: "default",
    },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [user, theme, locale] = await Promise.all([getCurrentUser(), getTheme(), getLocale()]);

  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased ${theme === "dark" ? "dark" : ""}`}
    >
      <body className="min-h-full flex flex-col bg-background font-sans text-foreground">
        <ThemeProvider initial={theme}>
          <NextIntlClientProvider>
            <AuthProvider initialUser={user}>{children}</AuthProvider>
          </NextIntlClientProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
