import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { InviteForm } from "@/components/auth/InviteForm";
import { defaultAuthStore } from "@/lib/auth/db";
import { isAuthEnabled } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).auth.inviteTitle };
}

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  if (!isAuthEnabled()) redirect("/");
  const { token } = await params;
  const invite = defaultAuthStore().getInviteByToken(token);
  const t = getDict(await getLocale());

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact />
      <main id="main-content" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-3xl border border-line-strong bg-surface p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{t.auth.invite}</p>
          {invite?.valid ? (
            <>
              <h1 className="mt-2 font-serif text-[34px] leading-[1.02] tracking-tight">{t.auth.activateHeading}</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-2">
                {invite.email
                  ? t.auth.inviteFor(invite.email)
                  : t.auth.inviteOpen}
              </p>
              <InviteForm token={token} lockedEmail={invite.email} />
            </>
          ) : (
            <>
              <h1 className="mt-2 font-serif text-[32px] leading-[1.05] tracking-tight">{t.auth.inviteUnavailable}</h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-2">
                {invite?.reasonCode ? t.auth.inviteReason[invite.reasonCode] : t.auth.inviteInvalid}
              </p>
              <Link
                href="/login"
                className="btn-press mt-6 inline-flex min-h-11 items-center rounded-full border border-line-strong px-5 text-sm font-medium text-ink hover:bg-soft"
              >
                {t.auth.goToLogin}
              </Link>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
