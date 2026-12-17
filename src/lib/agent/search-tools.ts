import { generateText, Output, tool } from "ai";
import { z } from "zod";
import { profileForPrompt } from "@/lib/agent/trip-summary";
import { logFailure, type Turn } from "@/lib/agent/turn";
import { CHAT_PLACES_DEADLINE_MS } from "@/lib/chat/sanitize";
import { apiText, localizeError } from "@/lib/i18n/api";
import { describedIn } from "@/lib/i18n/schema";
import { ClimateInputSchema, getClimate } from "@/lib/tools/climate";
import { geocode, GeocodeInputSchema } from "@/lib/tools/geocode";
import { PlacesInputSchema, searchPlaces } from "@/lib/tools/places";
import { searchHotels } from "@/lib/trip/engine/hotels";
import { TripOpError } from "@/lib/trip/engine/ops";

/** Minúsculas e sem acentos, para comparar atalhos. */
const normalize = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
/** "Montar roteiro", "Montar o roteiro agora", "Build itinerary"…: o botão já existe, o atalho não. */
const isBuildShortcut = (t: string) => {
  const n = normalize(t);
  return (n.startsWith("montar") && n.includes("roteiro")) || (n.startsWith("build") && n.includes("itinerary"));
};

const DestinationIdeasSchema = z.object({
  options: z
    .array(
      z.object({
        name: z.string().min(1).describe("Nome do lugar (cidade ou região)"),
        country: z.string().min(1),
        why: z.string().min(1).describe("Uma frase com o motivo, ligada ao que a pessoa quer"),
      }),
    )
    .min(2)
    .max(3),
});

const SearchHotelsInput = z.object({
  base: z.string().trim().min(1).max(80).describe("Base da viagem: id ou nome, como no resumo"),
  query: z.string().trim().min(2).max(120).optional().describe("Texto livre no lugar do bairro, ex.: 'perto da estação'"),
});

/** Quantos hotéis o searchHotels devolve. */
const HOTELS_SHOWN = 8;

/** As ferramentas que só consultam ou sugerem: nenhuma muda a viagem, e por isso não entram na fila do turno. */
export function searchTools(turn: Turn) {
  const { deps, fetchImpl, now, locale, T, opCtx, seen, overLong } = turn;
  return {
    geocode: tool({
      description: T.desc.geocode,
      inputSchema: describedIn(GeocodeInputSchema, locale),
      execute: async (input) => {
        const r = await geocode(input, fetchImpl, locale, deps.signal);
        if (r.ok) seen.push(...r.candidates);
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    getClimate: tool({
      description: T.desc.getClimate,
      inputSchema: describedIn(ClimateInputSchema, locale),
      execute: async (input) => {
        const r = await getClimate(input, fetchImpl, now, deps.signal);
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    searchPlaces: tool({
      description: T.desc.searchPlaces,
      inputSchema: describedIn(PlacesInputSchema, locale),
      execute: async (input) => {
        const r = await searchPlaces(input, fetchImpl, { deadline: Date.now() + CHAT_PLACES_DEADLINE_MS, signal: deps.signal });
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    // Sempre registrada (para o tipo da UI incluir a ferramenta); sem planejadora devolve erro.
    suggestDestinations: tool({
      description: T.desc.suggestDestinations,
      inputSchema: z.object({ wish: z.string().min(1).max(300) }),
      execute: async ({ wish }) => {
        if (!deps.planner) return { ok: false as const, error: T.ideasDown };
        try {
          const { output } = await generateText({
            model: deps.planner,
            output: Output.object({ schema: describedIn(DestinationIdeasSchema, locale) }),
            prompt: T.ideasPrompt(JSON.stringify(profileForPrompt(turn.trip.profile)), wish),
            maxRetries: 1,
            abortSignal: deps.signal,
            providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
          });
          return { ok: true as const, options: output.options };
        } catch (e) {
          // Parar não é falha: sem registro nem aviso (o turno já acabou e o SDK descarta o resultado)
          if (deps.signal?.aborted) throw e;
          console.error("[suggestDestinations]", e);
          return { ok: false as const, error: T.ideasFailed };
        }
      },
    }),

    suggestReplies: tool({
      description: T.desc.suggestReplies,
      inputSchema: z.object({
        options: z.array(z.string().min(1)),
      }),
      // limites aplicados aqui, não no esquema: o modelo que passar de 4 ou de 40 caracteres não perde os atalhos
      execute: async ({ options }) => ({
        options: options
          .filter((o) => !isBuildShortcut(o))
          .slice(0, 4)
          .map((o) => o.slice(0, 40)),
      }),
    }),

    // Só lê: hotéis reais para uma base, que o pinHotel aceita pelo nome.
    searchHotels: tool({
      description: T.desc.searchHotels,
      inputSchema: describedIn(SearchHotelsInput, locale),
      execute: async ({ base, query }) => {
        // cada busca conta no limite pago da rota /ops (a tela busca hotéis por ela)
        const over = overLong();
        if (over) return over;
        try {
          const stays = await searchHotels(turn.trip, { base, ...(query ? { query } : {}) }, opCtx);
          return { ok: true as const, stays: stays.slice(0, HOTELS_SHOWN) };
        } catch (e) {
          if (e instanceof TripOpError) return { ok: false as const, error: localizeError(e.message, locale) };
          logFailure("searchHotels", e);
          return { ok: false as const, error: apiText(locale).hotelsFailed };
        }
      },
      // o modelo recebe o essencial de cada hotel (sem links nem fotos)
      toModelOutput: ({ output }) => {
        if (!output.ok) return { type: "text", value: output.error };
        const stays = output.stays.map((st) => ({
          name: st.name,
          ...(st.nightly ? { nightly: st.nightly } : {}),
          ...(st.rating !== undefined ? { rating: st.rating, reviews: st.reviews } : {}),
          ...(st.breakfast !== undefined ? { breakfast: st.breakfast } : {}),
          ...(st.parking ? { parking: st.parking } : {}),
          source: st.source,
        }));
        return { type: "json", value: { ok: true, currency: turn.trip.frame?.currency ?? null, stays } };
      },
    }),
  };
}
