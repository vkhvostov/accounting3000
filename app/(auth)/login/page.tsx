import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { SignInHero } from "@/components/auth/auth-hero";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { isRegistrationAllowed } from "@/lib/server/auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("metadata");
  return { title: t("signInTitle") };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const [{ notice }, registrationAllowed] = await Promise.all([
    searchParams,
    isRegistrationAllowed().catch(() => false),
  ]);
  return (
    <AuthShell hero={<SignInHero />}>
      <LoginForm
        notice={typeof notice === "string" ? notice : undefined}
        registrationAllowed={registrationAllowed}
      />
    </AuthShell>
  );
}
