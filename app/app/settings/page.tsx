import { redirect } from "next/navigation";
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { getGoogleAccountsForUser } from "@/db/repositories/google-account.repository";

import { AccountSection } from "@/components/settings/account-section";
import { ConnectedAccountsSection } from "@/components/settings/connected-accounts-section";

export default async function SettingsPage() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const googleAccounts = await getGoogleAccountsForUser(session.user.id);

  return (
    <main className="mx-auto w-full max-w-3xl space-y-10 px-6 py-10">
      <header className="space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Workspace</p>

        <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>

        <p className="text-sm text-muted-foreground">
          Manage your account and connected services.
        </p>
      </header>

      <AccountSection
        name={session.user.name}
        email={session.user.email}
        image={session.user.image ?? null}
        emailVerified={session.user.emailVerified}
        createdAt={session.user.createdAt}
      />

      <ConnectedAccountsSection accounts={googleAccounts} />
    </main>
  );
}
