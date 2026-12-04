import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { SetupForm } from "@/components/auth/SetupForm";
import { defaultAuthStore, ensureAdminFromEnv } from "@/lib/auth/db";
import { isAuthEnabled } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).auth.setupTitle };
}

export default async function SetupPage() {
  if (!isAuthEnabled()) redirect("/");
  ensureAdminFromEnv();
  if (defaultAuthStore().userCount() > 0) redirect("/login");
  const t = getDict(await getLocale());

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact />
      <main id="main-content" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-3xl border border-line-strong bg-surface p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{t.auth.firstAccess}</p>
          <h1 className="mt-2 font-serif text-[34px] leading-[1.02] tracking-tight">{t.auth.createAdminHeading}</h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            {t.auth.setupIntro}
          </p>
          <SetupForm />
        </div>
      </main>
    </div>
  );
}
