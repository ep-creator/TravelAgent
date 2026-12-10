import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { TripView } from "@/components/trip/TripView";
import { defaultAuthStore, ensureAdminFromEnv } from "@/lib/auth/db";
import { getCurrentUser, isAuthEnabled } from "@/lib/auth/session";
import { canEditTrip, canReadTrip } from "@/lib/trip/access";
import { tripStage } from "@/lib/trip/schema";
import { defaultTripStore } from "@/lib/trip/store";
import { getDict } from "@/lib/i18n/dict";
import { getLocale } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

const getTrip = cache((id: string) => defaultTripStore().get(id));
const getUser = cache(() => getCurrentUser());

export async function generateMetadata({ params, searchParams }: PageProps<"/trip/[id]">) {
  const { id } = await params;
  const shareRaw = (await searchParams).share;
  const share = typeof shareRaw === "string" ? shareRaw : null;
  const [trip, user, locale] = await Promise.all([getTrip(id), getUser(), getLocale()]);
  const fallback = getDict(locale).trip.pageTitle;
  // rascunho só existe para quem o edita (na conversa); um link compartilhado não revela nem o título
  if (!trip || !canReadTrip(trip, user, share) || (tripStage(trip) !== "ready" && !canEditTrip(trip, user))) {
    return { title: fallback };
  }
  const title = trip.title?.trim() || trip.profile.destination?.name;
  return { title: title ? `${title} · TravelAgent` : fallback };
}

export default async function TripPage({ params, searchParams }: PageProps<"/trip/[id]">) {
  const { id } = await params;
  const shareRaw = (await searchParams).share;
  const share = typeof shareRaw === "string" ? shareRaw : null;
  const [trip, user] = await Promise.all([getTrip(id), getUser()]);
  if (!trip) notFound();

  // rascunho ainda sem dias (a TripView precisa deles): quem edita continua na conversa; leitura não o vê
  if (tripStage(trip) !== "ready") {
    if (canEditTrip(trip, user)) redirect(`/chat/${id}`);
    if (canReadTrip(trip, user, share)) notFound();
  }

  if (canEditTrip(trip, user)) {
    // pelo link compartilhado a página mostra a viagem, sem a conversa
    return <TripView initialTrip={trip} chat={!share} />;
  }
  if (canReadTrip(trip, user, share)) {
    const safeTrip = { ...trip };
    delete safeTrip.shareToken;
    delete safeTrip.review;
    return <TripView initialTrip={safeTrip} readOnly />;
  }
  if (isAuthEnabled() && !user) {
    ensureAdminFromEnv();
    if (defaultAuthStore().userCount() === 0) redirect("/setup");
    const nextUrl = share ? `/trip/${id}?share=${encodeURIComponent(share)}` : `/trip/${id}`;
    redirect(`/login?next=${encodeURIComponent(nextUrl)}`);
  }
  notFound();
}
