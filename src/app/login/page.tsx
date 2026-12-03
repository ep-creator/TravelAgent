import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { LoginForm } from "@/components/auth/LoginForm";
import { defaultAuthStore, ensureAdminFromEnv } from "@/lib/auth/db";
import { getCurrentUser, isAuthEnabled } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Entrar · TravelAgent" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (!isAuthEnabled()) redirect("/");
  ensureAdminFromEnv();
  if (defaultAuthStore().userCount() === 0) redirect("/setup");

  const user = await getCurrentUser();
  const nextRaw = (await searchParams).next;
  const nextPath = typeof nextRaw === "string" && nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";
  if (user) redirect(nextPath);

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact />
      <main id="main-content" className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-3xl border border-line-strong bg-surface p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Acesso privado</p>
          <h1 className="mt-2 font-serif text-[34px] leading-[1.02] tracking-tight">Entrar no TravelAgent</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            Servidor exclusivo para contas cadastradas. Peça um link de convite a quem administra o servidor se ainda não tiver acesso.
          </p>
          <LoginForm nextPath={nextPath} />
        </div>
      </main>
    </div>
  );
}
