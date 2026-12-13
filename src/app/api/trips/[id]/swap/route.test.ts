import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";
import type { Place } from "@/lib/tools/places";

const place = (id: string): Place => ({ id, name: id, kind: "museum", latitude: 1, longitude: 1, distanceM: 0 });

vi.mock("@/lib/trip/build/swap", async (orig) => ({
  ...(await orig<typeof import("@/lib/trip/build/swap")>()),
  suggestSwaps: vi.fn(async () => ({ options: [{ place: place("p1"), why: "porque" }, { place: place("p2"), why: "também" }] })),
}));
vi.mock("@/lib/agent/model", () => ({ plannerModel: () => ({}) }));

import * as route from "./route";
import { POST } from "./route";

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

  it("PUT saiu: aplicar a troca passa por /ops (swapStop)", () => {
    expect("PUT" in route).toBe(false);
  });
});
