import Link from "next/link";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { AdminPanel } from "@/components/auth/AdminPanel";
import { defaultAuthStore } from "@/lib/auth/db";
import { requirePageUser } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).admin.title };
}

export default async function AdminPage() {
  const user = await requirePageUser("/admin");
  if (!user || user.role !== "admin") redirect("/");
  const store = defaultAuthStore();
  const t = getDict(await getLocale());

  return (
    <div className="pointer-events-auto flex min-h-dvh flex-col bg-bg">
      <SiteHeader compact>
        <Link href="/" className="btn-press inline-flex min-h-10 items-center rounded-full border border-line-strong px-4 text-sm hover:bg-soft">
          {t.admin.home}
        </Link>
      </SiteHeader>
      <main id="main-content" className="mx-auto w-full max-w-[780px] flex-1 px-4 py-8 sm:px-6">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{t.admin.eyebrow}</p>
          <h1 className="mt-1 font-serif text-[36px] leading-tight tracking-tight">{t.admin.heading}</h1>
          <p className="mt-1 text-sm text-ink-2">
            {t.admin.intro}
          </p>
        </div>
        <AdminPanel currentUserId={user.id} initialUsers={store.listUsersWithUsage()} initialInvites={store.listInvites()} />
      </main>
    </div>
  );
}
