import { frameTools } from "@/lib/agent/frame-tools";
import { searchTools } from "@/lib/agent/search-tools";
import { tripTools } from "@/lib/agent/trip-tools";
import { startTurn, type TripContext, type TurnDeps } from "@/lib/agent/turn";
import type { TripStage } from "@/lib/trip/schema";

/** As ferramentas de cada estágio (o modelo só vê estas; as outras continuam registradas para ler a conversa antiga). */
const INTERVIEW_TOOLS = ["geocode", "getClimate", "searchPlaces", "suggestDestinations", "suggestReplies", "updateTravelerProfile", "proposeFrame"] as const;
const STAGE_TOOLS = {
  interview: INTERVIEW_TOOLS,
  // gerar os dias é pelo botão, não ferramenta
  frame: [...INTERVIEW_TOOLS, "adjustFrame", "approveFrame"],
  ready: ["geocode", "getClimate", "searchPlaces", "suggestReplies", "updateTravelerProfile", "searchHotels", "applyTripOps", "undoLastChange", "resolveFinding"],
} as const satisfies Record<TripStage, readonly string[]>;

/** Os nomes das ferramentas que o modelo vê num estágio. */
export function toolsForStage(stage: TripStage): (keyof AgentTools)[] {
  return [...STAGE_TOOLS[stage]];
}

/**
 * As ferramentas partem da viagem guardada (nunca do que o cliente manda) e só a mudam pelo motor (`runOps`, fonte
 * `chat`). Depois de cada mudança gravada, a viagem nova vale para as próximas chamadas do turno (e a versão dela é a
 * `baseVersion` da próxima). Se a viagem mudou fora da conversa, a mudança volta `ok: false` com o conflito, sem nova
 * tentativa: a viagem do turno não é relida, então nada é sobrescrito.
 */
export function buildTools(ctx: TripContext, fetchImpl: typeof fetch = fetch, now: Date = new Date(), deps: TurnDeps = {}) {
  const turn = startTurn(ctx, fetchImpl, now, deps);
  const search = searchTools(turn);
  const frame = frameTools(turn);
  const trip = tripTools(turn);
  // uma a uma, na ordem em que o modelo as recebe
  return {
    geocode: search.geocode,
    getClimate: search.getClimate,
    searchPlaces: search.searchPlaces,
    updateTravelerProfile: frame.updateTravelerProfile,
    proposeFrame: frame.proposeFrame,
    adjustFrame: frame.adjustFrame,
    approveFrame: frame.approveFrame,
    suggestDestinations: search.suggestDestinations,
    suggestReplies: search.suggestReplies,
    searchHotels: search.searchHotels,
    applyTripOps: trip.applyTripOps,
    undoLastChange: trip.undoLastChange,
    resolveFinding: trip.resolveFinding,
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
