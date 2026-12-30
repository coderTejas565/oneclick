import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Navbar } from "@/components/layout/navbar";
import { cookies, headers } from "next/headers";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/login");
  }

  const cookieStore = await cookies();

  const initialCollapsed =
    cookieStore.get("oneclick-sidebar")?.value === "collapsed";

  const user = {
    name: session.user.name,
    email: session.user.email,
    image: session.user.image ?? null,
  };

  return (
    <div className="flex min-h-svh bg-background">
      <Sidebar initialCollapsed={initialCollapsed} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Navbar user={user} />

        <main className="min-h-0 flex-1 overflow-y-auto pb-20 md:pb-0">
          {children}
        </main>
      </div>
    </div>
  );
}
