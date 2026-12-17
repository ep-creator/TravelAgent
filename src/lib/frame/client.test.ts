import { describe, expect, it } from "vitest";
import { exampleFrame } from "./__fixtures__/frame";
import { activeFrameCard, airportLabels, flightFacts, flightLink, frameMessages, frameMessagesFor, isFraming, latestFrame, latestProfile, sourceMark, type AgentUIMessage } from "./client";
import type { TripFrame } from "./schema";
import type { TravelerProfile } from "@/lib/profile";

const v1 = exampleFrame();
const v2 = { ...exampleFrame(), version: 2 };

/** Monta uma mensagem da agente com partes de ferramenta já concluídas. */
const msg = (id: string, parts: unknown[]): AgentUIMessage => ({ id, role: "assistant", parts }) as unknown as AgentUIMessage;
const tool = (name: string, output: unknown, state = "output-available") => ({ type: `tool-${name}`, toolCallId: name, state, input: {}, output });

describe("latestFrame", () => {
  it("sem esqueleto → null", () => {
    expect(latestFrame([])).toBeNull();
    expect(latestFrame([msg("a", [{ type: "text", text: "oi" }])])).toBeNull();
  });

  it("proposeFrame v1 e depois adjustFrame v2 → v2", () => {
    const messages = [msg("a", [tool("proposeFrame", { ok: true, frame: v1 })]), msg("b", [tool("adjustFrame", { ok: true, frame: v2 })])];
    expect(latestFrame(messages)?.version).toBe(2);
  });

  it("uma saída ok: false posterior não apaga o frame", () => {
    const messages = [
      msg("a", [tool("proposeFrame", { ok: true, frame: v1 })]),
      msg("b", [tool("adjustFrame", { ok: false, error: "Não consegui ajustar o esqueleto agora." })]),
    ];
    expect(latestFrame(messages)?.version).toBe(1);
  });

  it("approveFrame conta; partes ainda sem saída não", () => {
    const approved = { ...v2, status: "approved" as const };
    const messages = [
      msg("a", [tool("proposeFrame", { ok: true, frame: v1 }), tool("approveFrame", { ok: true, frame: approved })]),
      msg("b", [tool("adjustFrame", undefined, "input-available")]),
    ];
    expect(latestFrame(messages)?.status).toBe("approved");
  });
});

describe("reset do esqueleto (frameReset)", () => {
  const reset = tool("updateTravelerProfile", { profile: { inferred: [] }, missing: [], frameReset: true, next: "O esqueleto ficou desatualizado; chame proposeFrame de novo." });

  it("latestFrame: depois de frameReset, não há esqueleto", () => {
    const messages = [msg("a", [tool("proposeFrame", { ok: true, frame: v1 })]), msg("b", [reset])];
    expect(latestFrame(messages)).toBeNull();
  });

  it("latestFrame: um proposeFrame depois do reset volta a valer", () => {
    const messages = [msg("a", [tool("proposeFrame", { ok: true, frame: v1 })]), msg("b", [reset, tool("proposeFrame", { ok: true, frame: v2 })])];
    expect(latestFrame(messages)?.version).toBe(2);
  });

  it("activeFrameCard: o cartão mais recente; nenhum depois do reset", () => {
    const propose = { ...tool("proposeFrame", { ok: true, frame: v1 }), toolCallId: "p1" };
    const adjust = { ...tool("adjustFrame", { ok: true, frame: v2 }), toolCallId: "a1" };
    expect(activeFrameCard([msg("a", [propose, adjust])])).toBe("a1");
    expect(activeFrameCard([msg("a", [propose, adjust]), msg("b", [reset])])).toBeUndefined();
    const again = { ...tool("proposeFrame", { ok: true, frame: v2 }), toolCallId: "p2" };
    expect(activeFrameCard([msg("a", [propose]), msg("b", [reset, again])])).toBe("p2");
  });

  it("latestFrame: sem esqueleto na conversa vale o da viagem; um reset na conversa ganha dele", () => {
    expect(latestFrame([msg("a", [{ type: "text", text: "oi" }])], v2)?.version).toBe(2);
    expect(latestFrame([msg("a", [tool("proposeFrame", { ok: true, frame: v1 })])], v2)?.version).toBe(1);
    expect(latestFrame([msg("b", [reset])], v2)).toBeNull();
  });
});

const NOW = new Date("2026-12-14T12:00:00Z");

describe("airportLabels", () => {
  const frame = (change: (f: TripFrame) => void = () => {}) => {
    const f = exampleFrame();
    change(f);
    return f;
  };

  it("a cidade de cada ponta do voo de ida junto do código", () => {
    expect(airportLabels(frame())).toEqual({ from: "Recife (REC)", to: "Lisboa (LIS)" });
  });

  it("cidade com vários aeroportos: todos os códigos, separados", () => {
    expect(airportLabels(frame((f) => ((f.iata.to = "NRT,HND"), (f.legs[0].to = "Tóquio"))))).toEqual({ from: "Recife (REC)", to: "Tóquio (NRT, HND)" });
  });

  it("sem trechos, ou com a ida por terra, só os códigos: não dá para saber a cidade do aeroporto", () => {
    expect(airportLabels(frame((f) => (f.legs = [])))).toEqual({ from: "REC", to: "LIS" });
    expect(airportLabels(frame((f) => (f.legs[0].mode = "car")))).toEqual({ from: "REC", to: "LIS" });
  });

  it("sem o código, só a cidade, sem parênteses vazios", () => {
    expect(airportLabels(frame((f) => (f.iata.to = ""))).to).toBe("Lisboa");
  });
});

describe("flightFacts", () => {
  const google = v1.flights.options[0];

  it("voo do Google: companhia, escalas (ou direto) e duração", () => {
    expect(flightFacts(google)).toEqual({ estimate: false, airlines: "TAP", stops: "direto", duration: "9 h" });
    expect(flightFacts({ ...google, stops: 1 })).toMatchObject({ stops: "1 escala" });
    expect(flightFacts({ ...google, stops: 2, airlines: [] })).toMatchObject({ stops: "2 escalas", airlines: "companhia não informada" });
  });

  it("voo do Google sem duração (0 nos planos salvos) ou com valor inválido: diz que ela não foi informada, nunca '0 min'", () => {
    for (const durationMin of [0, 0.3, -5, NaN, Infinity]) {
      expect(flightFacts({ ...google, durationMin })).toMatchObject({ stops: "direto", duration: "duração não informada" });
      expect(flightFacts({ ...google, durationMin }, "en")).toMatchObject({ stops: "nonstop", duration: "duration not given" });
    }
    expect(flightFacts({ ...google, durationMin: 1 })).toMatchObject({ duration: "1 min" });
  });

  it("voo estimado: só 'estimativa de preço', sem paradas, duração nem companhia", () => {
    const est = { ...google, source: "estimate" as const, stops: 0, durationMin: 0, airlines: [] };
    expect(flightFacts(est)).toEqual({ estimate: true, text: "estimativa de preço" });
  });
});

describe("isFraming", () => {
  const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: "oi" }] }) as unknown as AgentUIMessage;

  it("proposeFrame em andamento na última mensagem da agente → true", () => {
    expect(isFraming([user("u"), msg("a", [tool("proposeFrame", undefined, "input-streaming")])])).toBe(true);
    expect(isFraming([user("u"), msg("a", [tool("adjustFrame", undefined, "input-available")])])).toBe(true);
  });

  it("chamada interrompida numa mensagem antiga (depois de um stop) não prende o indicador", () => {
    const messages = [msg("a", [tool("proposeFrame", undefined, "input-available")]), user("u"), msg("b", [{ type: "text", text: "certo" }])];
    expect(isFraming(messages)).toBe(false);
  });

  it("última mensagem é do viajante → false", () => {
    expect(isFraming([msg("a", [tool("proposeFrame", undefined, "input-available")]), user("u")])).toBe(false);
  });

  it("ferramenta concluída ou outra ferramenta → false", () => {
    expect(isFraming([msg("a", [tool("proposeFrame", { ok: true, frame: v1 })])])).toBe(false);
    expect(isFraming([msg("a", [tool("searchPlaces", undefined, "input-available")])])).toBe(false);
    expect(isFraming([])).toBe(false);
  });
});

describe("latestProfile", () => {
  const p1: TravelerProfile = { inferred: [], pacing: "slow" };
  const p2: TravelerProfile = { inferred: [], pacing: "slow", lodging: { type: "hostel" } };

  it("sem nada → perfil vazio", () => {
    expect(latestProfile([])).toEqual({ inferred: [] });
  });

  it("sem perfil na conversa vale o da viagem; o da conversa ganha dele", () => {
    expect(latestProfile([], p2)).toEqual(p2);
    expect(latestProfile([msg("a", [tool("updateTravelerProfile", { profile: p1, missing: [] })])], p2)).toEqual(p1);
  });

  it("vale o perfil de adjustFrame (ok: true) quando é o mais recente", () => {
    const messages = [
      msg("a", [tool("updateTravelerProfile", { profile: p1, missing: [] })]),
      msg("b", [tool("adjustFrame", { ok: true, frame: v2, profile: p2 })]),
    ];
    expect(latestProfile(messages)).toEqual(p2);
  });

  it("updateTravelerProfile posterior ganha do adjustFrame", () => {
    const messages = [
      msg("a", [tool("adjustFrame", { ok: true, frame: v2, profile: p2 })]),
      msg("b", [tool("updateTravelerProfile", { profile: p1, missing: [] })]),
    ];
    expect(latestProfile(messages)).toEqual(p1);
  });

  it("adjustFrame sem perfil ou com ok: false é ignorado", () => {
    const messages = [
      msg("a", [tool("updateTravelerProfile", { profile: p1, missing: [] })]),
      msg("b", [tool("adjustFrame", { ok: true, frame: v2 }), tool("adjustFrame", { ok: false, error: "x" })]),
    ];
    expect(latestProfile(messages)).toEqual(p1);
  });
});

describe("frameMessages", () => {
  const base = v1.bases[0];
  const area = base.areas[0];
  it("textos exatos dos botões", () => {
    expect(frameMessages.chooseStay(base, area, area.stays[0])).toBe("Escolho Hotel Baixa Sol (Baixa) em Lisboa.");
    expect(frameMessages.chooseArea(base, area)).toBe("Prefiro ficar em Baixa, em Lisboa.");
    expect(frameMessages.chooseFlight("cheapest")).toBe("Prefiro o voo mais barato.");
    expect(frameMessages.chooseFlight("best")).toBe("Prefiro o voo melhor.");
    expect(frameMessages.approve).toBe("Aprovo o esqueleto.");
    expect(frameMessages.cheaper).toBe("Quero gastar menos.");
    expect(frameMessages.fewerMoves).toBe("Quero menos trocas de hotel.");
  });
});

describe("flightLink", () => {
  const f = exampleFrame();
  const opt = f.flights.options[0];
  it("link da opção ganha do link da busca", () => {
    expect(flightLink({ ...opt, link: "https://voo.example/1" }, f.flights)).toBe("https://voo.example/1");
  });
  it("sem link da opção → o da busca", () => {
    expect(flightLink(opt, f.flights)).toBe("https://example.com/flights");
  });
  it("sem nenhum dos dois → ausente (o cartão não mostra o link)", () => {
    expect(flightLink(opt, { ...f.flights, searchUrl: undefined })).toBeUndefined();
  });
});

describe("sourceMark", () => {
  it("Google com data, Google sem data e estimativa", () => {
    expect(sourceMark("google", "2026-10-06T15:00:00.000Z", "pt", NOW)).toBe("Google, 6 out");
    expect(sourceMark("google", "ontem")).toBe("Google");
    expect(sourceMark("google")).toBe("Google");
    expect(sourceMark("estimate")).toBe("Estimativa");
    expect(sourceMark("osm")).toBe("Estimativa");
  });
});

describe("em inglês", () => {
  const base = v1.bases[0];
  const area = base.areas[0];
  const google = v1.flights.options[0];
  it("mensagens dos botões em inglês", () => {
    const m = frameMessagesFor("en");
    expect(m.chooseStay(base, area, area.stays[0])).toBe("I'll take Hotel Baixa Sol (Baixa) in Lisboa.");
    expect(m.chooseArea(base, area)).toBe("I'd rather stay in Baixa, in Lisboa.");
    expect(m.chooseFlight("cheapest")).toBe("I'd rather take the cheapest flight.");
    expect(m.approve).toBe("I approve the trip outline.");
    expect(frameMessagesFor("pt")).toBe(frameMessages);
  });
  it("flightFacts e sourceMark em inglês", () => {
    expect(flightFacts(google, "en")).toEqual({ estimate: false, airlines: "TAP", stops: "nonstop", duration: "9 h" });
    expect(flightFacts({ ...google, stops: 2, airlines: [] }, "en")).toMatchObject({ stops: "2 stops", airlines: "airline not given" });
    expect(flightFacts({ ...google, source: "estimate" as const }, "en")).toEqual({ estimate: true, text: "price estimate" });
    expect(sourceMark("estimate", undefined, "en")).toBe("Estimate");
    expect(sourceMark("google", "2026-10-06T12:00:00Z", "en", NOW)).toBe("Google, Oct 6");
  });
});
