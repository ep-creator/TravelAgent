import type { Locale } from "@/lib/i18n/locale";
import { emptyProfile } from "@/lib/profile";
import type { Trip } from "./schema";
import { newTripId, type TripStore } from "./store";

/**
 * Cria e grava um rascunho de viagem (estágio entrevista, sem dias): a conversa começa daqui.
 * Com login, o dono é quem criou; o idioma da tela fica na viagem quando é inglês.
 */
export async function createDraft(store: TripStore, o: { ownerId?: string; locale: Locale }): Promise<Trip> {
  const trip: Trip = {
    id: newTripId(),
    stage: "interview",
    profile: emptyProfile(),
    days: [],
    places: [],
    climate: null,
    overview: { why: "", neighborhoods: [], checklist: [] },
    createdAt: new Date().toISOString(),
    version: 0,
    ...(o.ownerId ? { ownerId: o.ownerId } : {}),
    ...(o.locale === "en" ? { lang: "en" as const } : {}),
  };
  await store.save(trip);
  return trip;
}
