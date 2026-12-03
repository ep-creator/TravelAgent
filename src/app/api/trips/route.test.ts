import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { emptyProfile, mergeProfile } from "@/lib/profile";
import { resetServerHealth } from "@/lib/tools/places";
import { GET, POST } from "./route";

// a rota usa o modelo simulado daqui
const models = vi.hoisted(() => ({ planner: undefined as unknown }));
vi.mock("@/lib/agent/model", () => ({ plannerModel: () => models.planner }));

let savedKey: string | undefined;

beforeEach(() => {
  savedKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "teste";
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  else process.env.GOOGLE_GENERATIVE_AI_API_KEY = savedKey;
});

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/trips", { method: "POST", headers: { "x-forwarded-for": "10.0.0.12" }, body: JSON.stringify(body) }));

describe("POST /api/trips", () => {
  it("sem esqueleto: 400 antes de montar o stream", async () => {
    const res = await post({ profile: { inferred: [] } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Aprove o esqueleto primeiro." });
  });

  it("esqueleto em rascunho: 400", async () => {
    const res = await post({ profile: { inferred: [] }, frame: exampleFrame() });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Aprove o esqueleto primeiro." });
  });
});

describe("POST /api/trips com esqueleto aprovado", () => {
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const plan = {
    days: [1, 2, 3, 4, 5, 6].map((n) => ({ n, type: n === 1 || n === 4 || n === 6 ? "travel" : "normal", title: `Dia ${n}`, summary: "", items: [] })),
    overview: { why: "Duas cidades.", neighborhoods: [], checklist: ["Sapato confortável"] },
  };
  const profile = mergeProfile(emptyProfile(), {
    destination: { name: "Lisboa", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
    when: { days: 6, month: "novembro" },
    party: { type: "couple", size: 2 },
    pacing: "balanced",
    origin: "Recife",
    budget: { level: "moderate" },
    interests: ["museus"],
    lodging: { type: "hotel", breakfast: "nice" },
    driving: "no",
  });
  let cwd: string;
  let savedSerp: string | undefined;

  beforeEach(async () => {
    // a rota grava a viagem em .data/trips do diretório atual: aqui, uma pasta temporária
    cwd = await mkdtemp(join(tmpdir(), "trips-route-"));
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    savedSerp = process.env.SERP_API_API_KEY;
    delete process.env.SERP_API_API_KEY;
    resetServerHealth();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    // sem chave da SerpApi: atrações e comida vêm do OpenStreetMap (vazio), e o clima falha sem derrubar
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ elements: [] }), { status: 200 })));
    models.planner = new MockLanguageModelV4({
      doGenerate: async () => ({ content: [{ type: "text", text: JSON.stringify(plan) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (savedSerp !== undefined) process.env.SERP_API_API_KEY = savedSerp;
    await rm(cwd, { recursive: true, force: true });
  });

  it("200 e um stream NDJSON que termina em done com o id", async () => {
    const res = await post({ profile, userTexts: ["quero museus"], frame: { ...exampleFrame(), status: "approved" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { type: string; id?: string });
    expect(events.some((e) => e.type === "progress")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "done", id: expect.stringMatching(/^[A-Za-z0-9_-]{10}$/) });

    const listRes = await GET();
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { trips: Array<{ id: string; destination: string }> };
    expect(listed.trips).toHaveLength(1);
    expect(listed.trips[0].destination).toBe("Lisboa");
  });
});
