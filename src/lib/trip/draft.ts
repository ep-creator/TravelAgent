import type { ChatStore } from "@/lib/chat/store";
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

/** Teto de rascunhos olhados na busca por um intocado (a lista já vem do mais recente para o mais antigo). */
const SCAN_LIMIT = 200;

/**
 * O rascunho intocado mais recente desta pessoa: ainda em entrevista, versão 0 e sem conversa. Só o do mesmo dono;
 * sem login (`ownerId` ausente), só os sem dono. E no idioma da tela, que o rascunho guardou ao nascer.
 */
async function findUntouchedDraft(store: TripStore, chatStore: ChatStore, ownerId: string | undefined, locale: Locale): Promise<Trip | null> {
  const summaries = await store.list(SCAN_LIMIT, ownerId ? { ownerId } : undefined);
  for (const s of summaries) {
    if (s.stage !== "interview" || s.version !== 0) continue;
    const trip = await store.get(s.id);
    if (!trip || trip.ownerId !== ownerId || (trip.lang ?? "pt") !== locale) continue;
    if ((await chatStore.get(trip.id)).length === 0) return trip;
  }
  return null;
}

export type DraftResult = { ok: true; trip: Trip; reused: boolean } | { ok: false; retryAfterS: number };

/**
 * O rascunho para uma conversa nova: reaproveita o intocado mais recente da pessoa (abrir /chat de novo, voltar,
 * recarregar, "Nova viagem" não deixam rascunhos vazios para trás) e só cria quando não há. Só criar passa pelo `limit`.
 */
export async function findOrCreateDraft(o: {
  store: TripStore;
  chatStore: ChatStore;
  ownerId?: string;
  locale: Locale;
  limit: () => { ok: true } | { ok: false; retryAfterS: number };
}): Promise<DraftResult> {
  const found = await findUntouchedDraft(o.store, o.chatStore, o.ownerId, o.locale);
  if (found) return { ok: true, trip: found, reused: true };
  const limit = o.limit();
  if (!limit.ok) return { ok: false, retryAfterS: limit.retryAfterS };
  return { ok: true, trip: await createDraft(o.store, { ownerId: o.ownerId, locale: o.locale }), reused: false };
}
