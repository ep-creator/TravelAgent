import { describe, expect, it } from "vitest";
import { missingText, readiness } from "./readiness";
import { emptyProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";

const base = {
  destination: { name: "Recife", latitude: -8, longitude: -34 },
  party: { type: "couple" as const, size: 2 },
  pacing: "slow" as const,
};
const novos = {
  budget: { level: "moderate" as const },
  interests: ["museus"],
  lodging: { type: "hotel" as const, breakfast: "nice" as const },
  driving: "no" as const,
};

describe("readiness", () => {
  it("diz em linguagem simples o que falta, com vírgulas e \"e\"", () => {
    expect(readiness(emptyProfile())).toEqual({
      ready: false,
      text: "Para propor o esqueleto, falta saber o destino, a época, quantos dias, quem vai, o ritmo, de onde vocês saem, o orçamento, o que vocês querem ver, o tipo de hospedagem, se fazem questão de café da manhã e se alguém vai dirigir.",
    });
  });

  it("com dias e sem mês nem datas, pede só o mês (ou as datas)", () => {
    const p = mergeProfile(emptyProfile(), { ...base, ...novos, when: { days: 5 } });
    expect(readiness(p).text).toBe("Para propor o esqueleto, falta saber o mês (ou as datas) e de onde vocês saem.");
  });

  it("com mês e sem dias, pede só quantos dias", () => {
    const p = mergeProfile(emptyProfile(), { ...base, ...novos, when: { month: "maio" }, origin: "São Paulo" });
    expect(readiness(p).text).toBe("Para propor o esqueleto, falta saber quantos dias.");
    const comData = mergeProfile(emptyProfile(), { ...base, ...novos, when: { startDate: "2026-11-10" }, origin: "São Paulo" });
    expect(readiness(comData).text).toBe("Para propor o esqueleto, falta saber quantos dias.");
  });

  it("sem época nem dias: a época e quantos dias", () => {
    const p = mergeProfile(emptyProfile(), { ...base, ...novos });
    expect(missingText(p)).toBe("a época, quantos dias e de onde vocês saem");
  });

  it("avisa quando já dá para montar", () => {
    const p = mergeProfile(emptyProfile(), {
      ...base,
      ...novos,
      when: { days: 5, month: "maio" },
      origin: "São Paulo",
    });
    expect(readiness(p)).toEqual({ ready: true, text: "Já dá para propor o esqueleto da viagem." });
  });

  const completo = { ...base, ...novos, when: { days: 5, month: "maio" }, origin: "São Paulo" };

  it("só falta o café: pede só o café", () => {
    const p = mergeProfile(emptyProfile(), { ...completo, lodging: { type: "hotel" } });
    expect(missingText(p)).toContain("se fazem questão de café da manhã");
    expect(missingText(p)).toBe("se fazem questão de café da manhã");
  });

  it("crianças sem todas as idades: pede a idade das crianças", () => {
    const p = mergeProfile(emptyProfile(), { ...completo, party: { type: "family", size: 4, children: 2, childrenAges: [5] } });
    expect(missingText(p)).toBe("a idade das crianças");
  });
});
