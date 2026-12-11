import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { dropIncompleteToolCalls, reviewForModel, userTextsOf } from "./sanitize";

const msg = (role: "user" | "assistant", id: string, parts: unknown[]) => ({ id, role, parts }) as unknown as UIMessage;

describe("dropIncompleteToolCalls", () => {
  it("remove parte de ferramenta sem resultado e mantém as completas", () => {
    const out = dropIncompleteToolCalls([
      msg("assistant", "a", [
        { type: "text", text: "Vou buscar." },
        { type: "tool-searchPlaces", toolCallId: "1", state: "input-available", input: {} },
        { type: "tool-geocode", toolCallId: "2", state: "output-available", input: {}, output: {} },
        { type: "tool-getClimate", toolCallId: "3", state: "output-error", input: {}, errorText: "x" },
      ]),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].parts.map((p) => p.type)).toEqual(["text", "tool-geocode", "tool-getClimate"]);
  });

  it("remove também input-streaming", () => {
    const out = dropIncompleteToolCalls([
      msg("assistant", "a", [{ type: "text", text: "oi" }, { type: "tool-geocode", toolCallId: "1", state: "input-streaming" }]),
    ]);
    expect(out[0].parts).toHaveLength(1);
  });

  it("remove mensagem do assistente que só tinha a parte incompleta", () => {
    const out = dropIncompleteToolCalls([
      msg("user", "u", [{ type: "text", text: "oi" }]),
      msg("assistant", "a", [{ type: "tool-searchPlaces", toolCallId: "1", state: "input-available", input: {} }]),
    ]);
    expect(out.map((m) => m.id)).toEqual(["u"]);
  });

  it("não mexe nas mensagens do usuário", () => {
    const u = msg("user", "u", [{ type: "text", text: "oi" }]);
    expect(dropIncompleteToolCalls([u])).toEqual([u]);
  });
});

describe("userTextsOf", () => {
  it("só as falas do viajante: ignora a agente e as linhas de registro da tela", () => {
    const log = { ...msg("user", "l", [{ type: "text", text: "(Mudança feita na tela) Hotel trocado." }]), metadata: { log: true } } as UIMessage;
    const out = userTextsOf([
      msg("user", "u1", [{ type: "text", text: "quero praia" }]),
      msg("assistant", "a", [{ type: "text", text: "Certo." }]),
      log,
      msg("user", "u2", [{ type: "text", text: "e sossego" }]),
    ]);
    expect(out).toEqual(["quero praia", "e sossego"]);
  });

  it("fica com as 30 falas mais recentes e corta cada uma em 2000 caracteres (M7.2)", () => {
    const many = Array.from({ length: 35 }, (_, i) => msg("user", `u${i}`, [{ type: "text", text: `fala ${i}` }]));
    const long = msg("user", "longa", [{ type: "text", text: "a".repeat(2500) }]);
    const out = userTextsOf([...many, long]);
    expect(out).toHaveLength(30);
    expect(out[0]).toBe("fala 6");
    expect(out[28]).toBe("fala 34");
    expect(out[29]).toBe("a".repeat(2000));
  });
});

describe("reviewForModel", () => {
  const review = (id: string, text: string) =>
    ({
      id,
      role: "assistant",
      parts: [
        { type: "text", text },
        { type: "tool-applyTripOps", toolCallId: "x", state: "output-available", input: {}, output: { ok: true } },
      ],
      metadata: { review: { version: 1, ids: ["a"], texts: ["CARTAO"] } },
    }) as unknown as UIMessage;
  const agent = (id: string, text: string) => msg("assistant", id, [{ type: "text", text }]);
  const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : p.type));
  const roles = (ms: UIMessage[]) => ms.map((m) => m.role);

  it("depois de uma fala da agente: o resumo entra no fim dela (sem metadados nem outras partes)", () => {
    const user = msg("user", "u", [{ type: "text", text: "oi" }]);
    const out = reviewForModel([user, agent("a1", "Olá."), review("r", "Revisei a viagem: 1 pergunta.")]);
    expect(out[0]).toBe(user);
    expect(roles(out)).toEqual(["user", "assistant"]);
    expect(textOf(out[1])).toEqual(["Olá.", "Revisei a viagem: 1 pergunta."]);
    expect(JSON.stringify(out)).not.toContain("CARTAO");
    expect(JSON.stringify(out)).not.toContain("tool-applyTripOps");
  });

  it("entre duas falas da agente: entra na de antes e não cria mensagem nova", () => {
    const out = reviewForModel([msg("user", "u", [{ type: "text", text: "oi" }]), agent("a1", "A"), review("r", "R"), agent("a2", "B")]);
    expect(out.map((m) => m.id)).toEqual(["u", "a1", "a2"]);
    expect(textOf(out[1])).toEqual(["A", "R"]);
    expect(textOf(out[2])).toEqual(["B"]);
  });

  it("depois de uma linha do viajante e antes da agente: o resumo abre a mensagem seguinte da agente", () => {
    const out = reviewForModel([msg("user", "u", [{ type: "text", text: "oi" }]), review("r", "R"), agent("a2", "B"), msg("user", "u2", [{ type: "text", text: "e?" }])]);
    expect(roles(out)).toEqual(["user", "assistant", "user"]);
    expect(textOf(out[1])).toEqual(["R", "B"]);
  });

  it("entre falas do viajante, ou duas revisões seguidas: uma mensagem só da agente com os resumos", () => {
    const out = reviewForModel([msg("user", "u", [{ type: "text", text: "oi" }]), review("r1", "R1"), review("r2", "R2"), msg("user", "u2", [{ type: "text", text: "e?" }])]);
    expect(roles(out)).toEqual(["user", "assistant", "user"]);
    expect(textOf(out[1])).toEqual(["R1", "R2"]);
    expect(out[1].metadata).toBeUndefined();
  });
});
