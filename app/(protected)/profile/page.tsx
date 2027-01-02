import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { ProfileDetails } from "@/components/profile/profile-details";
import { WebhookTokensSection } from "@/components/profile/webhook-tokens-section";
import { LiveStatusProvider } from "@/components/ui/live-status";
import { getAccounts, getApiTokens, getCurrentUser } from "@/lib/dal";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("profile") };
}

export default async function ProfilePage() {
  // The user lookup is cached per request, so it reuses the layout's.
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  const [tokens, accounts] = await Promise.all([getApiTokens(), getAccounts()]);

  return (
    // The live region announces photo and name changes to screen readers.
    <LiveStatusProvider>
      <ProfileDetails user={user} />
      <WebhookTokensSection tokens={tokens} accounts={accounts} />
    </LiveStatusProvider>
  );
}
