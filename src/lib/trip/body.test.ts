import { describe, expect, it } from "vitest";
import { FRAME_REQUIRED, FRAME_REQUIRED_HINT, frameRequired, NOTHING_TO_BUILD, TripBodySchema } from "./body";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";

const profile = { inferred: [] };

describe("TripBodySchema", () => {
  it("aceita 35 falas e fica com as 30 mais recentes, cortadas em 2000", () => {
    const userTexts = Array.from({ length: 35 }, (_, i) => `t${i}`);
    userTexts[34] = "y".repeat(2500);
    const r = TripBodySchema.safeParse({ profile, userTexts });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.userTexts).toHaveLength(30);
      expect(r.data.userTexts![0]).toBe("t5");
      expect(r.data.userTexts![29]).toHaveLength(2000);
    }
  });
  it("userTexts é opcional e rejeita lixo que não é texto", () => {
    expect(TripBodySchema.safeParse({ profile }).success).toBe(true);
    expect(TripBodySchema.safeParse({ profile, userTexts: [1] }).success).toBe(false);
  });
});

describe("TripBodySchema.frame", () => {
  it("aceita o esqueleto e continua opcional", () => {
    const r = TripBodySchema.safeParse({ profile, frame: exampleFrame() });
    expect(r.success && r.data.frame?.version).toBe(1);
    expect(TripBodySchema.safeParse({ profile, frame: { version: "x" } }).success).toBe(false);
  });
});

describe("textos da tela de montagem", () => {
  it("sem perfil: não lista os campos antigos, fala de tudo o que a agente pergunta", () => {
    expect(NOTHING_TO_BUILD).toContain("tudo o que a agente pergunta");
    expect(NOTHING_TO_BUILD).toContain("“Montar roteiro”");
  });

  it("400 de FRAME_REQUIRED: volte à conversa (ou comece uma nova) e aprove o esqueleto", () => {
    expect(FRAME_REQUIRED_HINT).toContain("Volte à conversa (ou comece uma nova) e aprove o esqueleto");
  });
});

describe("frameRequired", () => {
  it("português igual à constante; inglês traduzido", () => {
    expect(frameRequired("pt")).toBe(FRAME_REQUIRED);
    expect(frameRequired("en")).toBe("Approve the trip outline first.");
  });
});
