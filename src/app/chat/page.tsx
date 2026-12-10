import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { requirePageUser } from "@/lib/auth/session";
import { apiText } from "@/lib/i18n/api";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";
import { clientKeyOf, tripLimiter } from "@/lib/ratelimit";
import { createDraft } from "@/lib/trip/draft";
import { defaultTripStore } from "@/lib/trip/store";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).chat.title };
}

/**
 * Conversa nova: cria o rascunho da viagem (as mesmas regras de dono e limite de POST /api/trips/draft) e vai para
 * /chat/<id>. A pergunta da tela inicial (`?q=`) vai junto e vira a primeira mensagem.
 */
export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
  const user = await requirePageUser(q ? `/chat?q=${encodeURIComponent(q)}` : "/chat");
  const locale = await getLocale();

  const limit = tripLimiter.check(clientKeyOf(await headers(), user?.id));
  if (!limit.ok) {
    const tx = getDict(locale).chat;
    return (
      <div className="flex min-h-dvh flex-col">
        <SiteHeader compact />
        <main id="main-content" className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-16">
          <p role="alert" className="font-serif text-[21px] leading-[1.45] text-ink">
            {apiText(locale).tooMany(limit.retryAfterS)}
          </p>
          <Link href="/" className="btn-press inline-flex min-h-11 w-fit items-center rounded-full bg-ink px-5 font-semibold text-bg">
            {tx.backHome}
          </Link>
        </main>
      </div>
    );
  }

  const trip = await createDraft(defaultTripStore(), { ownerId: user?.id, locale });
  redirect(q ? `/chat/${trip.id}?q=${encodeURIComponent(q)}` : `/chat/${trip.id}`);
}
