import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { InviteForm } from "@/components/auth/InviteForm";
import { defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Convite · TravelAgent" };

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  if (!isAuthEnabled()) redirect("/");
  const { token } = await params;
  const invite = defaultAuthStore().getInviteByToken(token);

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact />
      <main id="main-content" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-3xl border border-line-strong bg-surface p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Convite</p>
          {invite?.valid ? (
            <>
              <h1 className="mt-2 font-serif text-[34px] leading-[1.02] tracking-tight">Ativar sua conta</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-2">
                {invite.email
                  ? `Convite exclusivo para ${invite.email}. Defina seu nome e sua senha abaixo.`
                  : "Defina seu nome, e-mail e uma senha para começar a planejar suas viagens."}
              </p>
              <InviteForm token={token} lockedEmail={invite.email} />
            </>
          ) : (
            <>
              <h1 className="mt-2 font-serif text-[32px] leading-[1.05] tracking-tight">Convite indisponível</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-2">
                {invite?.reason ?? "Este link de convite é inválido ou foi revogado."}
              </p>
              <Link
                href="/login"
                className="btn-press mt-6 inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-medium text-ink hover:bg-soft"
              >
                Ir para o login
              </Link>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
