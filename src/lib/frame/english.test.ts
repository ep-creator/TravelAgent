import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TravelerProfile } from "@/lib/profile";
import { resetServerHealth } from "@/lib/tools/places";
import { currencyOf } from "@/lib/trip/budget";
import { exampleFrame, exampleProfile } from "./__fixtures__/frame";
import { lisbonPlan, plannerMock } from "./__fixtures__/plan";
import { adjustFrame, approveFrame } from "./adjust";
import { FrameChangeError } from "./adjust/context";
import { framePrompt, proposeFrame } from "./propose";
import { TripFrameSchema } from "./schema";
import { frameSummary } from "./summary";

const PT_CHARS = /[ãõçáéíóúâêôà]/i;
const firstPt = (s: string) => s.match(new RegExp(`.{0,50}${PT_CHARS.source}.{0,50}`, "i"))?.[0];

// só ASCII: o que aparecer de acento veio do código, não dos dados
const profile: TravelerProfile = {
  destination: { name: "Lisbon", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
  origin: "New York",
  when: { month: "May", days: 5 },
  party: { type: "couple", size: 2 },
  pacing: "balanced",
  budget: { level: "moderate" },
  interests: ["food", "museums"],
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "no",
  inferred: [],
};

let dir: string;
let savedKey: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "frame-en-"));
  savedKey = process.env.SERP_API_API_KEY;
  delete process.env.SERP_API_API_KEY;
  resetServerHealth();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  if (savedKey !== undefined) process.env.SERP_API_API_KEY = savedKey;
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const noNet = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
// o que uma planejadora em inglês devolveria (o fixture padrão tem textos em português)
const englishPlan = { ...lisbonPlan, car: [{ base: "Lisboa", use: false, why: "subway" }] };

describe("moeda padrão", () => {
  it("BRL em português, USD em inglês; a moeda informada vale sempre", () => {
    expect(currencyOf({ inferred: [] })).toBe("BRL");
    expect(currencyOf({ inferred: [] }, "en")).toBe("USD");
    expect(currencyOf({ inferred: [], budget: { currency: "eur" } }, "en")).toBe("EUR");
    expect(currencyOf({ inferred: [], budget: { currency: "real" } }, "pt")).toBe("BRL");
  });
});

describe("framePrompt em inglês", () => {
  it("sem acentos e em inglês", () => {
    const p = framePrompt({ brief: "", profile, days: 5, people: 2, currency: "USD", locale: "en" });
    expect(PT_CHARS.test(p), firstPt(p)).toBe(false);
    expect(p).toMatch(/in English/);
  });
  it("sem locale continua igual ao português", () => {
    const o = { brief: "x", profile, days: 5, people: 2, currency: "BRL" };
    expect(framePrompt(o)).toBe(framePrompt({ ...o, locale: "pt" }));
  });
});

describe("proposeFrame em inglês", () => {
  const run = (locale?: "en") =>
    proposeFrame({
      profile,
      userTexts: ["we love food"],
      model: plannerMock(englishPlan),
      fetchImpl: noNet,
      now: new Date("2026-10-07T12:00:00Z"),
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
      ...(locale ? { locale } : {}),
    });

  it("grava lang, usa USD e escreve as notas em inglês", async () => {
    const frame = await run("en");
    expect(frame.lang).toBe("en");
    expect(frame.currency).toBe("USD");
    const text = frame.notes.join(" ") + JSON.stringify(frame.car);
    expect(PT_CHARS.test(text), firstPt(text)).toBe(false);
    expect(frame.notes.some((n) => n.startsWith("Example dates"))).toBe(true);
  });

  it("em português não grava lang (o frame fica igual ao de antes)", async () => {
    const frame = await run();
    expect("lang" in frame).toBe(false);
    expect(frame.currency).toBe("BRL");
  });

  it("o prompt que a planejadora recebe está em inglês", async () => {
    const model = plannerMock();
    await proposeFrame({ profile, userTexts: [], model, fetchImpl: noNet, now: new Date("2026-10-07T12:00:00Z"), cacheDir: join(dir, "c2"), usageFile: join(dir, "u2.json"), locale: "en" });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).toMatch(/Build the trip outline/);
    expect(PT_CHARS.test(prompt), firstPt(prompt)).toBe(false);
  });
});

describe("esqueleto existente", () => {
  const en = { ...exampleFrame(), lang: "en" as const };

  it("aceita frame sem lang (cliente antigo)", () => {
    expect(TripFrameSchema.safeParse(exampleFrame()).success).toBe(true);
    expect(TripFrameSchema.safeParse(en).success).toBe(true);
  });

  it("approve e adjust mantêm o idioma; erros de ajuste em inglês", async () => {
    expect(approveFrame(en).lang).toBe("en");
    const opts = { profile: exampleProfile, userTexts: [], model: plannerMock(), fetchImpl: noNet, cacheDir: join(dir, "c3"), usageFile: join(dir, "u3.json") };
    const err = await adjustFrame(en, { kind: "chooseArea", base: "Lisboa", area: "Nowhere" }, opts).catch((e) => e);
    expect(err).toBeInstanceOf(FrameChangeError);
    expect((err as Error).message).toMatch(/^Couldn't find the neighborhood 'Nowhere' in Lisboa/);
    const ptErr = await adjustFrame(exampleFrame(), { kind: "chooseArea", base: "Lisboa", area: "Nowhere" }, opts).catch((e) => e);
    expect((ptErr as Error).message).toMatch(/^Não achei o bairro/);
    const changed = await adjustFrame(en, { kind: "car", base: "Lisboa", use: true }, opts);
    expect(changed.lang).toBe("en");
  });

  it("frameSummary segue o idioma do frame", () => {
    const s = frameSummary(en, exampleProfile);
    expect(s).toMatch(/^Trip outline v1, draft/);
    expect(frameSummary(exampleFrame(), exampleProfile)).toMatch(/^Esqueleto v1, rascunho/);
  });
});
