import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SearchBudget } from "./serpapi";
import { travelTime } from "./directions";
import fixture from "./__fixtures__/google_maps_directions.json";

let saved: string | undefined;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dir-test-"));
  saved = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  if (saved === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = saved;
  vi.restoreAllMocks();
});

const reply = (body: unknown, status = 200) => vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
const a = { latitude: -8.05, longitude: -34.9 };

describe("travelTime", () => {
  it("usa os minutos do primeiro trajeto", async () => {
    const f = reply(fixture);
    const r = await travelTime(a, { latitude: -8.06, longitude: -34.88 }, "car", { cacheDir: dir, usageFile: join(dir, "u.json"), budget: new SearchBudget(3), fetchImpl: f as unknown as typeof fetch });
    expect(r).toEqual({ durationMin: 16, mode: "car", source: "google" });
    const url = String(f.mock.calls[0][0]);
    expect(url).toContain("engine=google_maps_directions");
    expect(url).toContain("travel_mode=0");
    expect(url).toContain("start_coords=-8.05%2C-34.9");
  });

  it("transporte público usa travel_mode 3", async () => {
    const f = reply(fixture);
    await travelTime(a, { latitude: -8.07, longitude: -34.87 }, "transit", { cacheDir: dir, usageFile: join(dir, "u.json"), budget: new SearchBudget(3), fetchImpl: f as unknown as typeof fetch });
    expect(String(f.mock.calls[0][0])).toContain("travel_mode=3");
  });

  it("sem chave estima pela distância", async () => {
    delete process.env.SERP_API_API_KEY;
    const b = { latitude: -8.05, longitude: -34.8 };
    const car = await travelTime(a, b, "car", { cacheDir: dir, usageFile: join(dir, "u.json"), budget: new SearchBudget(3) });
    const bus = await travelTime(a, b, "transit", { cacheDir: dir, usageFile: join(dir, "u.json"), budget: new SearchBudget(3) });
    expect(car.source).toBe("estimate");
    // ~11,0 km x 1,3 / 70 km/h ~ 12 min; transporte / 60 ~ 14 min
    expect(car.durationMin).toBeGreaterThan(10);
    expect(car.durationMin).toBeLessThan(15);
    expect(bus.durationMin).toBeGreaterThan(car.durationMin);
  });

  it("resposta sem trajetos cai na estimativa", async () => {
    const r = await travelTime(a, { latitude: -8.1, longitude: -34.9 }, "car", { cacheDir: dir, usageFile: join(dir, "u.json"), budget: new SearchBudget(3), fetchImpl: reply({ directions: [] }) as unknown as typeof fetch });
    expect(r.source).toBe("estimate");
  });
});
