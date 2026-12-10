import { redirect } from "next/navigation";
import { TripBuilder } from "@/components/trip/TripBuilder";
import { requirePageUser } from "@/lib/auth/session";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";
import { canEditTrip } from "@/lib/trip/access";
import { tripStage } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";

export const dynamic = "force-dynamic";
export async function generateMetadata() {
  return { title: getDict(await getLocale()).build.title };
}

/** Progresso da montagem do roteiro do rascunho `?trip=<id>`; viagem já pronta abre na página dela. */
export default async function NewTripPage({ searchParams }: PageProps<"/trip/new">) {
  const raw = (await searchParams).trip;
  const id = typeof raw === "string" ? raw : "";
  const user = await requirePageUser(id ? `/trip/new?trip=${encodeURIComponent(id)}` : "/trip/new");
  const trip = id ? await defaultTripStore().get(id) : null;
  // sem viagem (ou de outra pessoa): a tela diz que não há o que montar e leva à conversa
  if (!trip || !canEditTrip(trip, user)) return <TripBuilder tripId={null} />;
  if (tripStage(trip) === "ready") redirect(`/trip/${trip.id}`);
  return <TripBuilder tripId={trip.id} destination={trip.profile.destination} />;
}
