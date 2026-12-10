import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { requirePageUser } from "@/lib/auth/session";
import { defaultChatStore } from "@/lib/chat/store";
import { apiText } from "@/lib/i18n/api";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";
import { clientKeyOf, tripLimiter } from "@/lib/ratelimit";
import { findOrCreateDraft } from "@/lib/trip/draft";
import { defaultTripStore } from "@/lib/trip/store";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).chat.title };
}

/**
 * Conversa nova: o rascunho intocado mais recente da pessoa ou, sem ele, um novo (mesmas regras de dono e limite de
 * POST /api/trips/draft; só criar conta no limite), e vai para /chat/<id>. A pergunta da tela inicial (`?q=`) vai
 * junto e vira a primeira mensagem (o rascunho reaproveitado não tem conversa, então ela é enviada).
 */
export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
  const user = await requirePageUser(q ? `/chat?q=${encodeURIComponent(q)}` : "/chat");
  const locale = await getLocale();

  const hdrs = await headers();
  const draft = await findOrCreateDraft({
    store: defaultTripStore(),
    chatStore: defaultChatStore(),
    ownerId: user?.id,
    locale,
    limit: () => tripLimiter.check(clientKeyOf(hdrs, user?.id)),
  });
  if (!draft.ok) {
    const tx = getDict(locale).chat;
    return (
      <div className="flex min-h-dvh flex-col">
        <SiteHeader compact />
        <main id="main-content" className="mx-auto flex w-full max-w-xl flex-col gap-4 px-6 py-16">
          <p role="alert" className="font-serif text-[21px] leading-[1.45] text-ink">
            {apiText(locale).tooMany(draft.retryAfterS)}
          </p>
          <Link href="/" className="btn-press inline-flex min-h-11 w-fit items-center rounded-full bg-ink px-5 font-semibold text-bg">
            {tx.backHome}
          </Link>
        </main>
      </div>
    );
  }

  const id = draft.trip.id;
  redirect(q ? `/chat/${id}?q=${encodeURIComponent(q)}` : `/chat/${id}`);
}
