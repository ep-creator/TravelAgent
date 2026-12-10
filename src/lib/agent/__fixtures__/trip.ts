import { mkdtemp, rm } from "node:fs/promises";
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

const dirs: string[] = [];

/** A viagem gravada num store numa pasta temporária própria: as ferramentas mudam a viagem pelo motor, que lê e grava nele. */
export async function storedTrip(trip: Trip) {
  const dir = await mkdtemp(join(tmpdir(), "travelagent-agent-"));
  dirs.push(dir);
  const tripStore = createTripStore(dir);
  await tripStore.save(trip);
  return { trip, tripStore, dir };
}

/** Contexto da viagem para `runAgent`/`buildTools` nos testes: o rascunho já gravado no store. */
export async function tripCtx(profile: TravelerProfile, frame?: TripFrame) {
  const { trip, tripStore } = await storedTrip(draftTrip(profile, frame));
  return { trip, tripStore };
}

/** Apaga as pastas dos stores criados (chame no `afterAll` do arquivo de teste). */
export async function cleanupTripCtxs() {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
}
