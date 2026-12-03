import { Concierge } from "@/components/Concierge";
import { requirePageUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const metadata = { title: "Conversa · TravelAgent" };

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  await requirePageUser("/chat");
  const q = (await searchParams).q;
  const initialQuery = typeof q === "string" ? q.trim().slice(0, 300) : "";
  return <Concierge initialQuery={initialQuery} />;
}
