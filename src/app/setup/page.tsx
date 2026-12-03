import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { SetupForm } from "@/components/auth/SetupForm";
import { defaultAuthStore, ensureAdminFromEnv } from "@/lib/auth/db";
import { isAuthEnabled } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Configuração inicial · TravelAgent" };

export default async function SetupPage() {
  if (!isAuthEnabled()) redirect("/");
  ensureAdminFromEnv();
  if (defaultAuthStore().userCount() > 0) redirect("/login");

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact />
      <main id="main-content" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-3xl border border-line-strong bg-surface p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Primeiro acesso</p>
          <h1 className="mt-2 font-serif text-[34px] leading-[1.02] tracking-tight">Criar administrador</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            Esta conta será a principal do servidor. Depois de criada, você poderá gerar links de convite para família e amigos.
          </p>
          <SetupForm />
        </div>
      </main>
    </div>
  );
}
