import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import * as service from "@/lib/trip/engine/service";
import { TripOpError } from "@/lib/trip/engine/ops";
import type { Trip } from "@/lib/trip/schema";
import { POST } from "./route";

const ID = "AbCdEf1234";
const trip: Trip = {
  id: ID,
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, title: "Dia", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-share-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save(trip);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ id: ID }) };
const post = (enabled: boolean) =>
  POST(new Request(`http://localhost/api/trips/${ID}/share`, { method: "POST", headers: { "x-forwarded-for": `10.6.0.${++ip}` }, body: JSON.stringify({ enabled }) }), ctx);

describe("POST /api/trips/[id]/share", () => {
  it("ativa, mantém o mesmo token e revoga", async () => {
    const a = ((await (await post(true)).json()) as { shareToken: string }).shareToken;
    expect(a).toBeTruthy();
    expect(((await (await post(true)).json()) as { shareToken: string }).shareToken).toBe(a);
    expect((await defaultTripStore().get(ID))?.shareToken).toBe(a);
    expect(await (await post(false)).json()).toEqual({ shareToken: null });
  });

  it("viagem excluída entre a leitura e a trava: 404, não 500", async () => {
    vi.spyOn(service, "updateTripMeta").mockRejectedValue(new TripOpError("Viagem não encontrada."));
    const res = await post(true);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Viagem não encontrada." });
  });
});
