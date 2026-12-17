import { describe, expect, it, vi } from "vitest";
import type { TravelerProfile } from "@/lib/profile";
import { exampleFrame } from "../__fixtures__/frame";
import { adjustFrame } from "../adjust";
import { FrameError } from "../rules";
import type { TripFrame } from "../schema";
import type { FrameChange } from "./change";

// a conferência devolve uma cidade que não está no esqueleto: é o defeito que `inOrder` acusa
vi.mock("../rules", async (importOriginal) => {
  const real = await importOriginal<typeof import("../rules")>();
  const fixFramePlan: typeof real.fixFramePlan = (plan, ctx) => {
    const fixed = real.fixFramePlan(plan, ctx);
    return { ...fixed, plan: { ...fixed.plan, bases: fixed.plan.bases.map((b) => ({ ...b, name: "Sintra" })) } };
  };
  return { ...real, fixFramePlan };
});

const noNet = (async () => {
  throw new Error("o teste não pode usar a rede");
}) as unknown as typeof fetch;

const profile: TravelerProfile = {
  destination: { name: "Portugal", country: "Portugal", latitude: 39.6, longitude: -8, kind: "country" },
  inferred: [],
};

const PT = "Perdi a base Sintra ao conferir o esqueleto; tente de novo.";
const EN = "I lost the base Sintra while checking the trip outline; try again.";

const changes: FrameChange[] = [
  { kind: "dates", start: "2027-03-01", end: "2027-03-08" },
  { kind: "removeBase", base: "Porto" },
];

describe("base perdida na conferência: o erro sai no idioma da viagem", () => {
  const errorOf = (frame: TripFrame, change: FrameChange) =>
    adjustFrame(frame, change, { profile, userTexts: [], fetchImpl: noNet, now: new Date("2026-10-07T12:00:00Z") }).catch((e: unknown) => e);

  it.each(changes)("$kind", async (change) => {
    const pt = await errorOf(exampleFrame(), change);
    const en = await errorOf({ ...exampleFrame(), lang: "en" }, change);
    expect(pt).toBeInstanceOf(FrameError);
    expect((pt as Error).message).toBe(PT);
    expect(en).toBeInstanceOf(FrameError);
    expect((en as Error).message).toBe(EN);
  });
});
