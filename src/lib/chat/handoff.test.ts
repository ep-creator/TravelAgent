import { beforeEach, describe, expect, it } from "vitest";
import { stashHandoff, takeHandoff } from "./handoff";
import type { TravelerProfile } from "@/lib/profile";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";

const profile: TravelerProfile = { inferred: [], pacing: "slow" };

beforeEach(() => {
  const data = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
});

describe("handoff", () => {
  it("guarda e retoma perfil e falas", () => {
    stashHandoff({ profile, userTexts: ["oi"] });
    expect(takeHandoff()).toEqual({ profile, userTexts: ["oi"] });
    expect(takeHandoff()).toEqual({ profile, userTexts: ["oi"] });
  });
  it("aceita o formato antigo (só o perfil)", () => {
    sessionStorage.setItem("ta:pending-profile", JSON.stringify(profile));
    expect(takeHandoff()).toEqual({ profile, userTexts: [] });
  });
  it("limita as falas guardadas a 30 itens de até 2000 caracteres", () => {
    const texts = Array.from({ length: 35 }, (_, i) => `t${i}`);
    texts[34] = "y".repeat(2500);
    stashHandoff({ profile, userTexts: texts });
    const h = takeHandoff()!;
    expect(h.userTexts).toHaveLength(30);
    expect(h.userTexts[0]).toBe("t5");
    expect(h.userTexts.every((t) => t.length <= 2000)).toBe(true);
  });
  it("sem frame no JSON (formato anterior) → frame indefinido", () => {
    sessionStorage.setItem("ta:pending-profile", JSON.stringify({ profile, userTexts: ["oi"] }));
    const h = takeHandoff()!;
    expect(h.profile).toEqual(profile);
    expect(h.frame).toBeUndefined();
  });
  it("guarda e retoma o frame", () => {
    const frame = { ...exampleFrame(), status: "approved" as const };
    stashHandoff({ profile, userTexts: [], frame });
    expect(takeHandoff()?.frame).toEqual(frame);
  });
  it("frame inválido no JSON → mantém o perfil e as falas, descarta só o frame", () => {
    sessionStorage.setItem("ta:pending-profile", JSON.stringify({ profile, userTexts: ["oi"], frame: { version: "x" } }));
    expect(takeHandoff()).toEqual({ profile, userTexts: ["oi"] });
  });
  it("perfil inválido → null, mesmo com frame válido", () => {
    sessionStorage.setItem("ta:pending-profile", JSON.stringify({ profile: { pacing: "voando" }, userTexts: [], frame: exampleFrame() }));
    expect(takeHandoff()).toBeNull();
  });
  it("devolve null com lixo", () => {
    sessionStorage.setItem("ta:pending-profile", "{nope");
    expect(takeHandoff()).toBeNull();
  });
});
