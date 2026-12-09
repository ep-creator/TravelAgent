import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerHealth } from "@/lib/tools/places";
import { defaultTripStore } from "@/lib/trip/store";
import { lodgingTrip, luganodante, routedFetch } from "@/lib/trip/engine/__fixtures__/trip";
import { GET } from "./route";

let cwd: string;
let ip = 0;
let savedKey: string | undefined;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-hotels-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  savedKey = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  resetServerHealth();
  await defaultTripStore().save(lodgingTrip());
});
afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = (id = "abcdefghij") => ({ params: Promise.resolve({ id }) });
const get = (qs: string, id?: string) =>
  GET(new Request(`http://localhost/api/trips/abcdefghij/hotels${qs}`, { headers: { "x-forwarded-for": `10.3.0.${++ip}` } }), ctx(id));

describe("GET /api/trips/[id]/hotels", () => {
  it("devolve stays e não altera a viagem", async () => {
    vi.stubGlobal("fetch", routedFetch({ google: luganodante }));
    const before = JSON.stringify(await defaultTripStore().get("abcdefghij"));
    const res = await get("?base=lisboa&q=perto%20do%20Rossio");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { stays: { name: string }[] };
    expect(body.stays.map((s) => s.name)).toEqual(["Hotel Luganodante Lisboa"]);
    expect(JSON.stringify(await defaultTripStore().get("abcdefghij"))).toBe(before);
  });

  it("sem base: 400; base inexistente: 400; viagem inexistente: 404", async () => {
    vi.stubGlobal("fetch", routedFetch({ google: luganodante }));
    expect((await get("")).status).toBe(400);
    expect((await get("?base=Roma")).status).toBe(400);
    expect((await get("?base=lisboa", "ZzZzZz9999")).status).toBe(404);
  });
});
