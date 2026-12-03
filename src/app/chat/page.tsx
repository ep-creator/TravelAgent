import { Concierge } from "@/components/Concierge";

export const metadata = { title: "Conversa · TravelAgent" };

export default async function ChatPage({ searchParams }: PageProps<"/chat">) {
  const q = (await searchParams).q;
  const initialQuery = typeof q === "string" ? q.trim().slice(0, 300) : "";
  return <Concierge initialQuery={initialQuery} />;
}
