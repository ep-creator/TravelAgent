import { Concierge } from "@/components/Concierge";
import { requirePageUser } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).chat.title };
}

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  await requirePageUser("/chat");
  const q = (await searchParams).q;
  const initialQuery = typeof q === "string" ? q.trim().slice(0, 300) : "";
  return <Concierge initialQuery={initialQuery} />;
}
