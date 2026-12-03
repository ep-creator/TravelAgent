import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { AdminPanel } from "@/components/auth/AdminPanel";
import { defaultAuthStore } from "@/lib/auth/db";
import { requirePageUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Convites e Contas · TravelAgent" };

export default async function AdminPage() {
  const user = await requirePageUser("/admin");
  if (!user || user.role !== "admin") redirect("/");
  const store = defaultAuthStore();

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact>
        <Link href="/" className="btn-press inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm hover:bg-soft">
          Início
        </Link>
      </SiteHeader>
      <main id="main-content" className="mx-auto w-full max-w-[780px] flex-1 px-4 py-8 sm:px-6">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Administração</p>
          <h1 className="mt-1 font-serif text-[36px] leading-tight tracking-tight">Contas e convites</h1>
          <p className="mt-1 text-sm text-ink-2">
            Gerencie quem pode criar e editar roteiros neste servidor. Cada pessoa vê apenas as próprias viagens.
          </p>
        </div>
        <AdminPanel currentUserId={user.id} initialUsers={store.listUsersWithUsage()} initialInvites={store.listInvites()} />
      </main>
    </div>
  );
}
