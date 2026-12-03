import { notFound } from "next/navigation";
import { TripView } from "@/components/trip/TripView";
import { defaultTripStore } from "@/lib/trip/store";

export async function generateMetadata({ params }: PageProps<"/trip/[id]">) {
  const trip = await defaultTripStore().get((await params).id);
  return { title: trip?.profile.destination ? `${trip.profile.destination.name} · TravelAgent` : "Viagem · TravelAgent" };
}

export default async function TripPage({ params }: PageProps<"/trip/[id]">) {
  const trip = await defaultTripStore().get((await params).id);
  if (!trip) notFound();
  return <TripView initialTrip={trip} />;
}
