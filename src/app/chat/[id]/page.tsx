import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { Concierge } from "@/components/Concierge";
import { getCurrentUser, requirePageUser } from "@/lib/auth/session";
import { defaultChatStore } from "@/lib/chat/store";
import type { AgentUIMessage } from "@/lib/frame/client";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";
import { canEditTrip } from "@/lib/trip/access";
import { tripStage } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";

export const dynamic = "force-dynamic";

const getTrip = cache((id: string) => defaultTripStore().get(id));

export async function generateMetadata({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const [trip, user, locale] = await Promise.all([getTrip(id), getCurrentUser(), getLocale()]);
  const fallback = getDict(locale).chat.title;
  if (!trip || !canEditTrip(trip, user)) return { title: fallback };
  const name = trip.title?.trim() || trip.profile.destination?.name;
  return { title: name ? `${name} · TravelAgent` : fallback };
}

/**
 * A conversa de um rascunho: viagem e conversa vêm do servidor. Só quem edita a viagem entra;
 * viagem pronta abre na página dela (a conversa continua na gaveta de lá).
 */
export default async function ChatTripPage({ params, searchParams }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const raw = (await searchParams).q;
  const q = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
  const user = await requirePageUser(`/chat/${id}`);
  const trip = await getTrip(id);
  if (!trip || !canEditTrip(trip, user)) notFound();
  if (tripStage(trip) === "ready") redirect(`/trip/${id}`);

  // a conversa guardada tem as partes de ferramenta que a interface conhece (perfil, esqueleto, lugares)
  const messages = (await defaultChatStore().get(id)) as AgentUIMessage[];
  return (
    <Concierge
      // outra viagem na mesma rota: estado novo (o `useChat`, a primeira mensagem, o cartão espiado)
      key={id}
      tripId={id}
      initialMessages={messages}
      // a pergunta da tela inicial só abre uma conversa vazia: com histórico, um `?q=` velho não é reenviado
      initialQuery={messages.length === 0 ? q : ""}
      initialProfile={trip.profile}
      initialFrame={trip.frame ?? null}
    />
  );
}
