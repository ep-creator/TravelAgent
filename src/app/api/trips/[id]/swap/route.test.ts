import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";
import type { Place } from "@/lib/tools/places";

const place = (id: string): Place => ({ id, name: id, kind: "museum", latitude: 1, longitude: 1, distanceM: 0 });

vi.mock("@/lib/trip/swap", async (orig) => ({
  ...(await orig<typeof import("@/lib/trip/swap")>()),
  suggestSwaps: vi.fn(async () => ({ options: [{ place: place("p1"), why: "porque" }, { place: place("p2"), why: "também" }] })),
}));
vi.mock("@/lib/agent/model", () => ({ plannerModel: () => ({}) }));

import { POST, PUT } from "./route";

const ID = "AbCdEf1234";
const tripFixture: Trip = {
  id: ID,
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { destination: { name: "Suíça", latitude: 47.37, longitude: 8.54, kind: "country" }, inferred: [] },
  climate: null,
  places: [place("p1")],
  days: [{ n: 1, type: "normal", title: "Dia", summary: "", items: [{ slot: "morning", placeId: null, title: "Passeio", note: "", walkMinFromPrev: null, role: "anchor" }] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-swap-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save(tripFixture);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ id: ID }) };
const req = (method: string, body: unknown) =>
  new Request(`http://localhost/api/trips/${ID}/swap`, { method, headers: { "x-forwarded-for": `10.4.0.${++ip}` }, body: JSON.stringify(body) });

describe("/api/trips/[id]/swap", () => {
  it("POST devolve as opções e acrescenta lugares sem mudar version", async () => {
    const res = await POST(req("POST", { day: 1, index: 0, request: "" }), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { options: unknown[] }).options).toHaveLength(2);
    const saved = await defaultTripStore().get(ID);
    expect(saved?.places.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(saved?.version).toBeUndefined();
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
  });

  it("PUT troca a parada, devolve a viagem, incrementa version e cria histórico", async () => {
    const res = await PUT(req("PUT", { day: 1, index: 0, placeId: "p1", why: "melhor" }), ctx);
    expect(res.status).toBe(200);
    const trip = (await res.json()) as Trip;
    expect(trip.version).toBe(1);
    expect(trip.days[0].items[0].placeId).toBe("p1");
    expect(await defaultTripStore().versionCount(ID)).toBe(1);
  });

  it("PUT com baseVersion velha (outra aba): 409 com a versão atual e a viagem fica como estava", async () => {
    const first = await PUT(req("PUT", { day: 1, index: 0, placeId: "p1", why: "melhor", baseVersion: 0 }), ctx);
    expect(first.status).toBe(200);
    const before = await defaultTripStore().get(ID);
    const stale = await PUT(req("PUT", { day: 1, index: 0, placeId: "p1", why: "de novo", baseVersion: 0 }), ctx);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "A viagem mudou em outra aba. Carreguei a versão mais recente.", version: 1 });
    expect(await defaultTripStore().get(ID)).toEqual(before);
    expect(await defaultTripStore().versionCount(ID)).toBe(1);
  });

  it("PUT com lugar fora do catálogo: 400", async () => {
    const res = await PUT(req("PUT", { day: 1, index: 0, placeId: "nope" }), ctx);
    expect(res.status).toBe(400);
  });

  it("PUT com lugar desconhecido num pedido em inglês: mensagem em inglês", async () => {
    const r = new Request(`http://localhost/api/trips/${ID}/swap`, {
      method: "PUT",
      headers: { "x-forwarded-for": `10.4.0.${++ip}`, cookie: "ta_lang=en" },
      body: JSON.stringify({ day: 1, index: 0, placeId: "nope" }),
    });
    const res = await PUT(r, ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That place isn't an option for the swap." });
  });
});
