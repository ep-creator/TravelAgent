import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asSchema, type FlexibleSchema } from "ai";
import { systemPrompt, systemPromptFor } from "./prompt";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { buildTools, type AgentTools } from "./tools";
import { cleanupTripCtxs, tripCtx } from "./__fixtures__/trip";
import { emptyProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { topicLabel } from "@/lib/profile/topic-labels";
import { missingText, readiness } from "@/lib/chat/readiness";
import { toolNote } from "@/lib/chat/notes";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { untranslated } from "@/lib/i18n/schema";

const PT_CHARS = /[ãõçáéíóúâêôà]/i;
const TOOLS = /\b(updateTravelerProfile|geocode|getClimate|searchPlaces|suggestDestinations|suggestReplies|proposeFrame|adjustFrame|approveFrame|searchHotels|applyTripOps|undoLastChange|[a-z]+[A-Z][A-Za-z]*)\b/g;
const toolSet = (s: string) => [...new Set(s.match(TOOLS))].sort();
const ctx = { toolCallId: "t", messages: [] } as never;
const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;

afterAll(cleanupTripCtxs);

// perfil só com ASCII: o que sobrar de acento no prompt em inglês veio do próprio prompt
const asciiRequired = mergeProfile(emptyProfile(), {
  destination: { name: "Lisbon", latitude: 38.72, longitude: -9.14 },
  when: { days: 5, month: "May" },
  party: { type: "couple", size: 2 },
  pacing: "slow",
  origin: "New York",
  budget: { level: "moderate" },
  interests: ["museums"],
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "no",
});
const halfway = mergeProfile(emptyProfile(), { destination: { name: "Lisbon", latitude: 38.72, longitude: -9.14 } });
const ideaOnly = mergeProfile(emptyProfile(), { destinationIdea: "beach and good food" });
const today = new Date("2026-12-03T12:00:00Z");
const frame = exampleFrame();
const approved = { ...frame, status: "approved" as const };

const phases: [string, Parameters<typeof systemPrompt>][] = [
  ["vazio", [emptyProfile(), today]],
  ["meio do caminho", [halfway, today]],
  ["só a vontade", [ideaOnly, today]],
  ["obrigatórios completos", [asciiRequired, today]],
  ["esqueleto rascunho", [asciiRequired, today, frame]],
  ["esqueleto aprovado", [asciiRequired, today, approved]],
];

describe("systemPrompt em inglês", () => {
  it("sem locale continua igual ao português", () => {
    for (const [, args] of phases) expect(systemPrompt(...args)).toBe(systemPrompt(args[0], args[1], args[2], "pt"));
  });

  for (const [name, [p, d, f]] of phases) {
    it(`${name}: em inglês, sem acentos e com as mesmas ferramentas`, () => {
      const en = systemPrompt(p, d, f, "en");
      expect(en).toMatch(/English/);
      // o resumo do esqueleto vem do fixture (nomes de lugares em português); só o texto antes dele precisa estar limpo
      const own = en.split("Current trip outline:")[0];
      expect(PT_CHARS.test(own), own.match(new RegExp(`.{0,40}${PT_CHARS.source}.{0,40}`, "i"))?.[0]).toBe(false);
      expect(toolSet(en)).toEqual(toolSet(systemPrompt(p, d, f, "pt")));
    });
  }

  it("fase aprovada cita o botão Build itinerary", () => {
    expect(systemPrompt(asciiRequired, today, approved, "en")).toContain('"Build itinerary"');
  });

  it("viagem pronta: em inglês, sem acentos no texto próprio e com as mesmas ferramentas e operações", () => {
    const trip = lodgingTrip();
    const en = systemPromptFor(trip, today, "en");
    const own = en.split("Current profile (JSON):")[0];
    expect(PT_CHARS.test(own), own.match(new RegExp(`.{0,40}${PT_CHARS.source}.{0,40}`, "i"))?.[0]).toBe(false);
    const pt = systemPromptFor(trip, today, "pt");
    const names = (s: string) => toolSet(s.split("Perfil atual (JSON):")[0].split("Current profile (JSON):")[0]);
    expect(names(en)).toEqual(names(pt));
  });

  it("sem moeda informada, o inglês assume dólar", () => {
    expect(systemPrompt(emptyProfile(), today, undefined, "en")).toMatch(/USD/);
  });
});

describe("ferramentas em inglês", () => {
  let tools: AgentTools;
  beforeAll(async () => {
    tools = buildTools(await tripCtx(emptyProfile()), nofetch, today, { locale: "en" });
  });

  it("suggestReplies descarta o atalho Build itinerary", async () => {
    const out = (await tools.suggestReplies.execute!({ options: ["Build itinerary now", "Yes", "Montar roteiro"] }, ctx)) as { options: string[] };
    expect(out.options).toEqual(["Yes"]);
  });

  it("descrições das ferramentas sem português", () => {
    for (const [name, t] of Object.entries(tools)) {
      expect(PT_CHARS.test(String(t.description ?? "")), name).toBe(false);
    }
  });

  it("todas as descrições dos esquemas de entrada têm tradução", async () => {
    for (const [name, t] of Object.entries(buildTools(await tripCtx(emptyProfile()), nofetch, today))) {
      expect(await untranslated(asSchema(t.inputSchema as FlexibleSchema<unknown>)), name).toEqual([]);
    }
  });

  it("o esquema em inglês ainda valida como o português", async () => {
    const schema = asSchema(tools.updateTravelerProfile.inputSchema);
    const json = JSON.stringify(await schema.jsonSchema);
    expect(PT_CHARS.test(json)).toBe(false);
    const ok = await schema.validate!({ lodging: { breakfast: "required" } });
    expect(ok.success).toBe(true);
  });

  it("proposeFrame com perfil incompleto responde em inglês", async () => {
    const out = (await tools.proposeFrame.execute!({}, ctx)) as { ok: boolean; error?: string };
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/^Still need to know /);
  });
});

describe("textos de apoio em inglês", () => {
  it("readiness e missingText", () => {
    expect(readiness(emptyProfile(), "en").text).toMatch(/^To propose the trip outline/);
    expect(readiness(asciiRequired, "en")).toEqual({ ready: true, text: "Ready to propose the trip outline." });
    expect(missingText(halfway, "en")).toMatch(/, .+ and /);
    expect(PT_CHARS.test(missingText(emptyProfile(), "en"))).toBe(false);
  });

  it("topicLabel", () => {
    expect(topicLabel("when", emptyProfile(), "en")).toBe("when and for how many days");
  });

  it("toolNote", () => {
    expect(toolNote("searchPlaces", { ok: true, places: [1, 2] }, "en")).toBe("Marked 2 real places on the map (OpenStreetMap).");
    expect(
      toolNote("getClimate", { ok: true, month: 5, years: [2023, 2025], rainyDayShare: 0.3, avgHighC: 24.4, avgLowC: 15.1 }, "en"),
    ).toBe("Typical May weather (2023–2025): highs around 24 °C and lows of 15 °C; it rains 3 days out of 10.");
    expect(toolNote("geocode", { ok: false }, "en")).toBe("Couldn't check the map right now.");
  });
});

describe("geocode em inglês", () => {
  it("pede nomes em inglês ao serviço de mapas", async () => {
    const urls: string[] = [];
    const fetchSpy = (async (u: URL | string) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ results: [{ id: 1, name: "Lisbon", latitude: 38.7, longitude: -9.1, country: "Portugal", feature_code: "PPLC" }] }));
    }) as unknown as typeof fetch;
    const { geocode } = await import("@/lib/tools/geocode");
    await geocode({ query: "Lisboa" }, fetchSpy, "en");
    expect(urls[0]).toContain("language=en");
    await geocode({ query: "Lisboa" }, fetchSpy);
    expect(urls.at(-1)).toContain("language=pt");
  });
});
