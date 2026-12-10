import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TravelerProfile } from "@/lib/profile";
import type { TripFrame } from "@/lib/frame/schema";
import type { Trip } from "@/lib/trip/schema";
import { createTripStore } from "@/lib/trip/store";

/** Rascunho com o perfil (e o esqueleto, se houver) que o agente lê: entrevista sem esqueleto, `frame` com ele. */
export function draftTrip(profile: TravelerProfile, frame?: TripFrame): Trip {
  return {
    id: "AgentTrip1",
    createdAt: "2026-10-05T12:00:00.000Z",
    stage: frame ? "frame" : "interview",
    profile,
    climate: null,
    places: [],
    days: [],
    overview: { why: "", neighborhoods: [], checklist: [] },
    version: 0,
    ...(frame ? { frame } : {}),
  };
}

/** Contexto da viagem para `runAgent`/`buildTools` nos testes; o store aponta para uma pasta que estes testes não gravam. */
export function tripCtx(profile: TravelerProfile, frame?: TripFrame) {
  return { trip: draftTrip(profile, frame), tripStore: createTripStore(join(tmpdir(), "travelagent-agent-unused")) };
}
