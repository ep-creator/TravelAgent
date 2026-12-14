import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { asSchema } from "ai";
import { buildTools, toolsForStage, type AgentTools } from "./tools";
import { storedFindings } from "@/lib/review/schema";
import { cleanupTripCtxs, draftTrip, storedTrip, tripCtx } from "./__fixtures__/trip";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { runOps } from "@/lib/trip/engine/service";
import { OPS_DEADLINE_MS, STRUCTURAL_DEADLINE_MS } from "@/lib/trip/engine/ops";
import { emptyProfile, ProfilePatchSchema, type ProfilePatch, type TravelerProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { missingText } from "@/lib/chat/readiness";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { plannerMock } from "@/lib/frame/__fixtures__/plan";
import type { TripFrame } from "@/lib/frame/schema";
import { resetServerHealth } from "@/lib/tools/places";
import { SearchBudget } from "@/lib/sources/serpapi";
import hotelsFixture from "@/lib/sources/__fixtures__/google_hotels.json";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ctx = { toolCallId: "t", messages: [] } as never;

afterAll(cleanupTripCtxs);

describe("updateTravelerProfile + geocode", () => {
  it("o tipo do destino vem do geocode mesmo se o modelo não copiar", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ results: [{ id: 1, name: "Toscana", latitude: 43.45, longitude: 11.13, country: "Itália", feature_code: "ADM1" }] }))) as unknown as typeof fetch;
    const tools = buildTools(await tripCtx(emptyProfile()), fetchMock);
    await tools.geocode.execute!({ query: "Toscana" }, ctx);
    const out = (await tools.updateTravelerProfile.execute!({ destination: { name: "Toscana", latitude: 43.45, longitude: 11.13 } }, ctx)) as { profile: { destination?: { kind?: string } } };
    expect(out.profile.destination?.kind).toBe("region");
  });

  it("não inventa tipo para coordenada que não veio do geocode", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), (async () => new Response("{}")) as unknown as typeof fetch);
    const out = (await tools.updateTravelerProfile.execute!({ destination: { name: "X", latitude: 1, longitude: 2 } }, ctx)) as { profile: { destination?: { kind?: string } } };
    expect(out.profile.destination?.kind).toBeUndefined();
  });

  it("mantém o kind 'region' do geocode mesmo se o modelo arredondar coordenadas (0,04°) ou enviar kind 'city'", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ results: [{ id: 1, name: "Alpes Suíços", latitude: 46.661, longitude: 8.744, country: "Suíça", feature_code: "MTS" }] }))) as unknown as typeof fetch;
    const tools = buildTools(await tripCtx(emptyProfile()), fetchMock);
    await tools.geocode.execute!({ query: "Alpes Suíços" }, ctx);
    const out = (await tools.updateTravelerProfile.execute!({ destination: { name: "Alpes Suíços", latitude: 46.7, longitude: 8.7, kind: "city" } }, ctx)) as { profile: { destination?: { kind?: string } } };
    expect(out.profile.destination?.kind).toBe("region");
  });
});

describe("updateTravelerProfile: hospedagem e crianças", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;
  type Out = { profile: { lodging?: unknown; party?: { childrenAges?: number[] } }; error?: string };

  it("o patch aceita breakfast sem type", () => {
    expect(ProfilePatchSchema.safeParse({ lodging: { breakfast: "required" } }).success).toBe(true);
  });

  it("breakfast sozinho completa o par sobre um type já registrado", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), nofetch);
    await tools.updateTravelerProfile.execute!({ lodging: { type: "hotel" } }, ctx);
    const out = (await tools.updateTravelerProfile.execute!({ lodging: { breakfast: "required" } }, ctx)) as Out;
    expect(out.profile.lodging).toEqual({ type: "hotel", breakfast: "required" });
    expect(out.error).toBeUndefined();
  });

  it("breakfast sozinho sobre perfil vazio devolve erro em texto, sem lançar, e não muda o perfil", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), nofetch);
    const out = (await tools.updateTravelerProfile.execute!({ lodging: { breakfast: "required" } }, ctx)) as Out;
    expect(out.error).toContain("registre também o tipo de hospedagem");
    expect(out.profile.lodging).toBeUndefined();
  });

  it("childrenAges é substituído, nunca acumulado, e gêmeos [5, 5] ficam [5, 5]", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), nofetch);
    await tools.updateTravelerProfile.execute!({ party: { type: "family", size: 3, children: 1, childrenAges: [5] } }, ctx);
    const dois = (await tools.updateTravelerProfile.execute!({ party: { type: "family", size: 4, children: 2, childrenAges: [5, 5] } }, ctx)) as Out;
    expect(dois.profile.party?.childrenAges).toEqual([5, 5]);
    const troca = (await tools.updateTravelerProfile.execute!({ party: { type: "family", childrenAges: [3, 9] } }, ctx)) as Out;
    expect(troca.profile.party?.childrenAges).toEqual([3, 9]);
  });
});

describe("suggestReplies", () => {
  let tools: AgentTools;
  let schema: { safeParse: (v: unknown) => { success: boolean } };
  beforeAll(async () => {
    tools = buildTools(await tripCtx(emptyProfile()), (async () => new Response("{}")) as unknown as typeof fetch);
    schema = tools.suggestReplies.inputSchema as never;
  });

  it("aceita um atalho só e lista vazia", async () => {
    expect(schema.safeParse({ options: ["Sim"] }).success).toBe(true);
    expect(schema.safeParse({ options: [] }).success).toBe(true);
    expect(await tools.suggestReplies.execute!({ options: [] }, ctx)).toEqual({ options: [] });
  });

  it("nunca devolve 'Montar roteiro' (sem maiúsculas/acentos)", async () => {
    expect(await tools.suggestReplies.execute!({ options: ["Montar roteiro", "Ver mais opções"] }, ctx)).toEqual({ options: ["Ver mais opções"] });
    expect(await tools.suggestReplies.execute!({ options: ["MONTAR ROTEIRÓ"] }, ctx)).toEqual({ options: [] });
    expect(await tools.suggestReplies.execute!({ options: ["Montar o roteiro agora", "Sim"] }, ctx)).toEqual({ options: ["Sim"] });
  });

  it("aceita mais de 4 e opções longas, mas devolve no máximo 4 com até 40 caracteres", async () => {
    const seis = ["Um", "Dois", "Montar roteiro", "Três", "Quatro", "Cinco", "Seis"];
    expect(schema.safeParse({ options: seis }).success).toBe(true);
    expect(await tools.suggestReplies.execute!({ options: seis }, ctx)).toEqual({ options: ["Um", "Dois", "Três", "Quatro"] });
    const longa = "Quero ver opções de praia mais tranquilas no litoral sul";
    expect(schema.safeParse({ options: [longa] }).success).toBe(true);
    expect(await tools.suggestReplies.execute!({ options: [longa] }, ctx)).toEqual({ options: [longa.slice(0, 40)] });
  });

  it("recusa atalho vazio", () => {
    expect(schema.safeParse({ options: [""] }).success).toBe(false);
  });
});

describe("ferramentas do esqueleto", () => {
  const osm = (async () =>
    new Response(JSON.stringify({ elements: [{ type: "node", id: 1, lat: 38.71, lon: -9.13, tags: { name: "Hotel Rossio", tourism: "hotel" } }] }))) as unknown as typeof fetch;

  const complete: TravelerProfile = mergeProfile(emptyProfile(), {
    destination: { name: "Lisboa", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
    when: { days: 5, month: "novembro" },
    party: { type: "couple", size: 2 },
    pacing: "slow",
    origin: "Recife",
    budget: { level: "moderate" },
    interests: ["museus"],
    lodging: { type: "hotel", breakfast: "nice" },
    driving: "no",
  });

  type Out = { ok: boolean; error?: string; frame?: TripFrame };
  let savedKey: string | undefined;
  beforeEach(() => {
    savedKey = process.env.SERP_API_API_KEY;
    delete process.env.SERP_API_API_KEY;
    resetServerHealth();
  });
  afterEach(() => {
    if (savedKey !== undefined) process.env.SERP_API_API_KEY = savedKey;
    vi.restoreAllMocks();
  });

  it("proposeFrame com perfil incompleto diz o que falta", async () => {
    const p = mergeProfile(emptyProfile(), { destination: complete.destination });
    const tools = buildTools(await tripCtx(p), osm, new Date(), { planner: plannerMock() });
    const out = (await tools.proposeFrame.execute!({}, ctx)) as Out;
    expect(out).toEqual({ ok: false, error: `Ainda falta saber ${missingText(p)}.` });
  });

  it("proposeFrame com esqueleto já existente manda usar adjustFrame", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date(), { planner: plannerMock() });
    expect(await tools.proposeFrame.execute!({}, ctx)).toEqual({ ok: false, error: "Já existe um esqueleto; use adjustFrame." });
  });

  it("adjustFrame e approveFrame sem esqueleto mandam usar proposeFrame", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: plannerMock() });
    const error = "Ainda não há esqueleto; use proposeFrame.";
    expect(await tools.adjustFrame.execute!({ change: { kind: "cheaper" } }, ctx)).toEqual({ ok: false, error });
    expect(await tools.approveFrame.execute!({}, ctx)).toEqual({ ok: false, error });
  });

  it("proposeFrame com planejadora simulada e sem chave: ok, e o modelo recebe só o resumo", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock(), userTexts: ["quero museus"] });
    const out = (await tools.proposeFrame.execute!({}, ctx)) as Out;
    expect(out.ok).toBe(true);
    expect(out.frame?.bases.map((b) => b.name)).toEqual(["Lisboa"]);
    const model = await tools.proposeFrame.toModelOutput!({ toolCallId: "t", input: {}, output: out as never });
    expect(model.type).toBe("text");
    const value = (model as { value: string }).value;
    expect(value.length).toBeLessThan(1500);
    expect(value).toContain("noites");
    expect(value).not.toContain('"bases"');
    // segunda proposta no mesmo turno: o frame novo já conta
    expect(await tools.proposeFrame.execute!({}, ctx)).toMatchObject({ ok: false, error: "Já existe um esqueleto; use adjustFrame." });
  });

  it("o erro vai ao modelo como texto", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: plannerMock() });
    const model = await tools.adjustFrame.toModelOutput!({ toolCallId: "t", input: { change: { kind: "cheaper" } }, output: { ok: false, error: "Ainda não há esqueleto; use proposeFrame." } as never });
    expect(model).toEqual({ type: "text", value: "Ainda não há esqueleto; use proposeFrame." });
  });

  it("FrameChangeError vira erro em texto e o frame não se perde", async () => {
    const frame = exampleFrame();
    const tools = buildTools(await tripCtx(complete, frame), osm, new Date(), { planner: plannerMock() });
    const out = (await tools.adjustFrame.execute!({ change: { kind: "nights", base: "Nagoya", nights: 2 } }, ctx)) as Out;
    expect(out).toEqual({ ok: false, error: "Não achei a base 'Nagoya'. Bases: Lisboa, Porto." });
    const ok = (await tools.approveFrame.execute!({}, ctx)) as Out;
    expect(ok.frame?.bases.map((b) => b.name)).toEqual(["Lisboa", "Porto"]);
  });

  it("dois ajustes no mesmo turno se acumulam, e approveFrame aprova o último", async () => {
    const frame = exampleFrame();
    const tools = buildTools(await tripCtx(complete, frame), osm, new Date(), { planner: plannerMock() });
    await tools.adjustFrame.execute!({ change: { kind: "car", base: "Porto", use: false } }, ctx);
    const second = (await tools.adjustFrame.execute!({ change: { kind: "chooseFlight", option: "best" } }, ctx)) as Out;
    expect(second.frame?.version).toBe(frame.version + 2);
    const approved = (await tools.approveFrame.execute!({}, ctx)) as Out;
    expect(approved).toMatchObject({ ok: true, frame: { status: "approved", version: frame.version + 2 } });
  });

  it("stayType também muda o tipo de hospedagem no perfil do turno", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date(), { planner: plannerMock() });
    const out = (await tools.adjustFrame.execute!({ change: { kind: "stayType", type: "hostel" } }, ctx)) as Out & { profile?: TravelerProfile };
    expect(out.ok).toBe(true);
    // o cliente lê o perfil mesclado do resultado
    expect(out.profile?.lodging).toEqual({ type: "hostel", breakfast: "nice" });
    const after = (await tools.updateTravelerProfile.execute!({}, ctx)) as { profile: TravelerProfile };
    expect(after.profile.lodging).toEqual({ type: "hostel", breakfast: "nice" });
  });

  it("erro inesperado vira mensagem genérica, registrada sem dados", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new TypeError("boom");
      },
    });
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: broken });
    expect(await tools.proposeFrame.execute!({}, ctx)).toEqual({ ok: false, error: "Não consegui montar o esqueleto agora." });
    expect(err).toHaveBeenCalled();
    expect(JSON.stringify(err.mock.calls)).not.toContain("Lisboa");
  });

  it("após falha em proposeFrame no mesmo turno, segunda chamada corta sem chamar a planejadora de novo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const doGenerate = vi.fn(async () => {
      throw new TypeError("boom");
    });
    const broken = new MockLanguageModelV4({ doGenerate });
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: broken });
    const first = await tools.proposeFrame.execute!({}, ctx);
    expect(first).toEqual({ ok: false, error: "Não consegui montar o esqueleto agora." });
    expect(doGenerate).toHaveBeenCalledTimes(1);
    const second = await tools.proposeFrame.execute!({}, ctx);
    expect(second).toMatchObject({ ok: false, error: expect.stringContaining("sem chamar proposeFrame de novo") });
    expect(doGenerate).toHaveBeenCalledTimes(1);
  });

  /** Lisboa com 2 estadias e 2 opções de voo, para duas escolhas independentes. */
  const twoChoices = (): TripFrame => {
    const f = exampleFrame();
    const lisboa = f.bases[0];
    const area = lisboa.areas[0];
    return {
      ...f,
      bases: [{ ...lisboa, areas: [{ ...area, stays: [...area.stays, { ...area.stays[0], name: "Hotel Alfama" }] }] }, f.bases[1]],
      flights: { ...f.flights, options: [...f.flights.options, { ...f.flights.options[0], label: "cheapest", price: { low: 8000, high: 8000 } }] },
    };
  };

  it("dois adjustFrame em paralelo entram na fila: version + 2 e as duas mudanças", async () => {
    const frame = twoChoices();
    const tools = buildTools(await tripCtx(complete, frame), osm, new Date(), { planner: plannerMock() });
    await Promise.all([
      tools.adjustFrame.execute!({ change: { kind: "chooseFlight", option: 1 } }, ctx),
      tools.adjustFrame.execute!({ change: { kind: "chooseStay", base: "Lisboa", area: 0, stay: 1 } }, ctx),
    ]);
    const last = (await tools.approveFrame.execute!({}, ctx)) as Out;
    expect(last.frame?.version).toBe(frame.version + 2);
    expect(last.frame?.flights.chosen).toBe(1);
    expect(last.frame?.bases[0].chosenStay).toBe(1);
  });

  it("dois proposeFrame em paralelo: o segundo vê o esqueleto do primeiro", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock() });
    const outs = (await Promise.all([tools.proposeFrame.execute!({}, ctx), tools.proposeFrame.execute!({}, ctx)])) as Out[];
    expect(outs[0].ok).toBe(true);
    expect(outs[1]).toEqual({ ok: false, error: "Já existe um esqueleto; use adjustFrame." });
  });

  it("resultado antigo com versão menor que a corrente vira só 'substituído'", async () => {
    const frame = { ...exampleFrame(), version: 3 };
    const tools = buildTools(await tripCtx(complete, frame), osm, new Date(), { planner: plannerMock() });
    const old = await tools.proposeFrame.toModelOutput!({ toolCallId: "old", input: {}, output: { ok: true, frame: { ...frame, version: 1 } } as never });
    expect(old).toEqual({ type: "text", value: "Esqueleto v1 (substituído)." });
    const current = await tools.adjustFrame.toModelOutput!({ toolCallId: "cur", input: { change: { kind: "cheaper" } }, output: { ok: true, frame } as never });
    expect((current as { value: string }).value).toContain("Lisboa (3 noites)");
  });

  it("resultado antigo com ok: true que não valida mais vira 'formato antigo'", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: plannerMock() });
    const out = await tools.proposeFrame.toModelOutput!({ toolCallId: "x", input: {}, output: { ok: true, frame: { bases: "?" } } as never });
    expect(out).toEqual({ type: "text", value: "Esqueleto anterior (formato antigo)." });
  });

  it("FrameError do proposeFrame vira mensagem amigável; o detalhe fica no console", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = new MockLanguageModelV4({
      doGenerate: async () => ({ content: [{ type: "text", text: "{}" }], finishReason: { unified: "stop", raw: undefined }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] }),
    });
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: bad });
    expect(await tools.proposeFrame.execute!({}, ctx)).toEqual({ ok: false, error: "Não consegui montar o esqueleto agora." });
    expect(JSON.stringify(err.mock.calls)).toContain("planejadora");
  });

  it("adjustFrame sem planejadora: não consegui ajustar", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date());
    expect(await tools.adjustFrame.execute!({ change: { kind: "cheaper" } }, ctx)).toEqual({ ok: false, error: "Não consegui ajustar o esqueleto agora." });
  });

  it("updateTravelerProfile que completa o funil sem esqueleto manda chamar proposeFrame", async () => {
    const { lodging, ...rest } = complete;
    void lodging;
    const tools = buildTools(await tripCtx({ ...rest, inferred: [] }), osm);
    const out = (await tools.updateTravelerProfile.execute!({ lodging: { type: "hotel", breakfast: "nice" } }, ctx)) as { next?: string };
    expect(out.next).toBe("Agora chame proposeFrame.");
    const incompleto = buildTools(await tripCtx(emptyProfile()), osm);
    expect(((await incompleto.updateTravelerProfile.execute!({ pacing: "slow" }, ctx)) as { next?: string }).next).toBeUndefined();
    const comFrame = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date());
    expect(((await comFrame.updateTravelerProfile.execute!({ pacing: "slow" }, ctx)) as { next?: string }).next).toBeUndefined();
  });

  const RESET_NEXT = "O esqueleto ficou desatualizado; chame proposeFrame de novo.";

  it("perfil muda a origem com esqueleto existente: descarta o frame, e o proposeFrame seguinte funciona", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock() });
    const out = (await tools.updateTravelerProfile.execute!({ origin: "São Paulo" }, ctx)) as { frameReset?: boolean; next?: string; profile: TravelerProfile };
    expect(out.frameReset).toBe(true);
    expect(out.next).toBe(RESET_NEXT);
    expect(out.profile.origin).toBe("São Paulo");
    const proposed = (await tools.proposeFrame.execute!({}, ctx)) as Out;
    expect(proposed.ok).toBe(true);
    // a versão continua crescendo: o cartão novo é sempre o mais recente
    expect(proposed.frame?.version).toBe(2);
  });

  it("duração, datas, grupo e destino também descartam o frame", async () => {
    const patches: ProfilePatch[] = [
      { when: { days: 8 } },
      { when: { startDate: "2026-12-01" } },
      { party: { type: "couple", size: 3 } },
      { party: { type: "family" as const, children: 1, childrenAges: [4] } },
      { destination: { name: "Porto", latitude: 41.15, longitude: -8.61, kind: "city" as const } },
      { remove: ["origin" as const] },
    ];
    for (const patch of patches) {
      const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date(), { planner: plannerMock() });
      const out = (await tools.updateTravelerProfile.execute!(patch, ctx)) as { frameReset?: boolean };
      expect(out.frameReset, JSON.stringify(patch)).toBe(true);
    }
  });

  it("patch de interesses (ou repetindo a mesma origem) NÃO descarta o frame", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date(), { planner: plannerMock() });
    const out = (await tools.updateTravelerProfile.execute!({ interests: ["vinho"] }, ctx)) as { frameReset?: boolean; next?: string };
    expect(out.frameReset).toBeUndefined();
    expect(out.next).toBeUndefined();
    const same = (await tools.updateTravelerProfile.execute!({ origin: "Recife", when: { days: 5 } }, ctx)) as { frameReset?: boolean };
    expect(same.frameReset).toBeUndefined();
    expect(await tools.proposeFrame.execute!({}, ctx)).toEqual({ ok: false, error: "Já existe um esqueleto; use adjustFrame." });
  });

  it("depois de ajustar as datas, registrar o mês dessas datas não descarta o frame", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock() });
    await tools.adjustFrame.execute!({ change: { kind: "dates", start: "2026-12-01", end: "2026-12-06" } }, ctx);
    const out = (await tools.updateTravelerProfile.execute!({ when: { month: "dezembro" } }, ctx)) as { frameReset?: boolean };
    expect(out.frameReset).toBeUndefined();
  });

  it("sem esqueleto, mudar a origem não fala em reset", async () => {
    const tools = buildTools(await tripCtx(complete), osm, new Date(), { planner: plannerMock() });
    const out = (await tools.updateTravelerProfile.execute!({ origin: "São Paulo" }, ctx)) as { frameReset?: boolean };
    expect(out.frameReset).toBeUndefined();
  });

  it("depois do reset, o resultado antigo vai ao modelo como descartado", async () => {
    const frame = exampleFrame();
    const tools = buildTools(await tripCtx(complete, frame), osm, new Date(), { planner: plannerMock() });
    await tools.updateTravelerProfile.execute!({ origin: "São Paulo" }, ctx);
    const old = await tools.proposeFrame.toModelOutput!({ toolCallId: "old", input: {}, output: { ok: true, frame } as never });
    expect(old).toEqual({ type: "text", value: "Esqueleto v1 (descartado: o perfil mudou)." });
  });

  it("adjustFrame com dates mescla as datas e a duração no perfil do turno e devolve o profile", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock() });
    const out = (await tools.adjustFrame.execute!({ change: { kind: "dates", start: "2026-12-01", end: "2026-12-06" } }, ctx)) as Out & { profile?: TravelerProfile };
    expect(out.ok).toBe(true);
    expect(out.profile?.when).toMatchObject({ startDate: "2026-12-01", endDate: "2026-12-06", days: 6 });
    // o perfil do turno já tem as datas novas, e elas não descartam o frame que acabou de ser ajustado
    const after = (await tools.updateTravelerProfile.execute!({}, ctx)) as { profile: TravelerProfile; frameReset?: boolean };
    expect(after.profile.when).toMatchObject({ startDate: "2026-12-01", endDate: "2026-12-06", days: 6 });
    expect(after.frameReset).toBeUndefined();
  });

  it("approveFrame avisa do botão só no turno da aprovação", async () => {
    const tools = buildTools(await tripCtx(complete, exampleFrame()), osm, new Date(), { planner: plannerMock() });
    const out = await tools.approveFrame.execute!({}, { toolCallId: "now", messages: [] } as never);
    const now = (await tools.approveFrame.toModelOutput!({ toolCallId: "now", input: {}, output: out as never })) as { value: string };
    expect(now.value).toContain('"Montar roteiro" está liberado');
    expect(now.value).toContain("aprovado");
    const before = (await tools.approveFrame.toModelOutput!({ toolCallId: "antigo", input: {}, output: out as never })) as { value: string };
    expect(before.value).not.toContain("Montar roteiro");
  });
});

describe("teto de buscas do turno", () => {
  const complete: TravelerProfile = mergeProfile(emptyProfile(), {
    destination: { name: "Lisboa", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
    when: { days: 6, month: "novembro" },
    party: { type: "couple", size: 2 },
    pacing: "slow",
    origin: "Recife",
    budget: { level: "moderate" },
    interests: ["museus"],
    lodging: { type: "hotel", breakfast: "nice" },
    driving: "no",
  });
  type Out = { ok: boolean; frame?: TripFrame };
  let dir: string;
  let savedKey: string | undefined;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "tools-turn-"));
    savedKey = process.env.SERP_API_API_KEY;
    process.env.SERP_API_API_KEY = "segredo123";
    resetServerHealth();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
    else process.env.SERP_API_API_KEY = savedKey;
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("dois adjustFrame estruturais no mesmo turno com o teto do turno esgotado: o segundo usa a reserva", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("serpapi.com")) return new Response(JSON.stringify(hotelsFixture), { status: 200 });
      return new Response(JSON.stringify({ elements: [{ type: "node", id: 1, lat: 38.71, lon: -9.13, tags: { name: "Hostel Rossio", tourism: "hostel" } }] }));
    }) as unknown as typeof fetch;
    // 2 bases: o primeiro ajuste gasta as 2 buscas que o turno ainda tem
    const turnBudget = new SearchBudget(2);
    const tools = buildTools(await tripCtx(complete, exampleFrame()), fetchImpl, new Date("2026-10-06T12:00:00Z"), {
      planner: plannerMock(),
      turnBudget,
      cacheDir: join(dir, "cache"),
      usageFile: join(dir, "usage.json"),
    });
    const first = (await tools.adjustFrame.execute!({ change: { kind: "stayType", type: "hostel" } }, ctx)) as Out;
    expect(first.frame?.bases.every((b) => b.areas[b.chosenArea].stays[0]?.source === "google")).toBe(true);
    const second = (await tools.adjustFrame.execute!({ change: { kind: "stayType", type: "guesthouse" } }, ctx)) as Out;
    expect(second.ok).toBe(true);
    expect(second.frame?.bases.every((b) => b.areas[b.chosenArea].stays.every((st) => st.source !== "google"))).toBe(true);
    expect(second.frame?.notes).toContain("Parte da hospedagem usa estimativas (limite de buscas por esqueleto).");
    expect(calls.filter((u) => u.includes("serpapi.com"))).toHaveLength(2);
    expect(turnBudget.remaining).toBe(0);
  });
});

describe("updateTravelerProfile: regras do viajante", () => {
  it("addRules registra com id e source chat; removeRules tira pelo id", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), (async () => new Response("{}")) as unknown as typeof fetch);
    const add = (await tools.updateTravelerProfile.execute!({ addRules: [{ text: "só hotel com estacionamento", kind: "lodgingParking", parking: "onsite" }] }, ctx)) as { profile: TravelerProfile };
    const rule = add.profile.rules?.[0];
    expect(rule?.id).toBeTruthy();
    expect(rule?.source).toBe("chat");
    const rem = (await tools.updateTravelerProfile.execute!({ removeRules: [rule!.id] }, ctx)) as { profile: TravelerProfile };
    expect(rem.profile.rules ?? []).toEqual([]);
  });

  type RulesOut = { profile: TravelerProfile; rulesDropped?: number; rulesNote?: string };
  const free = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `regra ${i + 1}`, kind: "free" as const }));
  const full = (): TravelerProfile => ({
    ...emptyProfile(),
    rules: Array.from({ length: 28 }, (_, i) => ({ id: `r${i + 1}`, text: "x", kind: "free" as const, source: "chat" as const })),
  });

  it("passou do teto de 30: diz quantas regras ficaram de fora e pede para avisar a pessoa", async () => {
    const tools = buildTools(await tripCtx(full()), (async () => new Response("{}")) as unknown as typeof fetch);
    const out = (await tools.updateTravelerProfile.execute!({ addRules: free(5) }, ctx)) as RulesOut;
    expect(out.profile.rules).toHaveLength(30);
    expect(out.rulesDropped).toBe(3);
    expect(out.rulesNote).toMatch(/30/);
    expect(out.rulesNote).toMatch(/3 regras/);
  });

  it("removendo no mesmo patch abre espaço; dentro do teto não há aviso", async () => {
    const tools = buildTools(await tripCtx(full()), (async () => new Response("{}")) as unknown as typeof fetch);
    const out = (await tools.updateTravelerProfile.execute!({ removeRules: ["r1"], addRules: free(3) }, ctx)) as RulesOut;
    expect(out.profile.rules).toHaveLength(30);
    expect(out.rulesDropped).toBeUndefined();
    expect(out.rulesNote).toBeUndefined();
  });

  it("aviso em inglês", async () => {
    const tools = buildTools(await tripCtx(full()), (async () => new Response("{}")) as unknown as typeof fetch, undefined, { locale: "en" });
    const out = (await tools.updateTravelerProfile.execute!({ addRules: free(3) }, ctx)) as RulesOut;
    expect(out.rulesDropped).toBe(1);
    expect(out.rulesNote).toMatch(/1 rule\b/);
  });
});

describe("ferramentas por estágio, pelo motor", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;
  type OpOut = { ok: boolean; error?: string; conflict?: boolean; changes?: { kind: string; label: string }[]; findings?: unknown[] };

  /** A entrada do histórico gravada pelo motor (versions/<id>/<n>.json). */
  const historyEntry = async (dir: string, id: string, n: number) =>
    JSON.parse(await readFile(join(dir, "versions", id, `${n}.json`), "utf8")) as { source: string; label: string };

  it("cada estágio expõe só as suas ferramentas", () => {
    const interview = toolsForStage("interview");
    expect(interview).toContain("updateTravelerProfile");
    expect(interview).toContain("proposeFrame");
    expect(interview).not.toContain("applyTripOps");
    expect(interview).not.toContain("adjustFrame");
    const frame = toolsForStage("frame");
    expect(frame).toEqual(expect.arrayContaining(["proposeFrame", "adjustFrame", "approveFrame", "suggestDestinations"]));
    expect(frame).not.toContain("applyTripOps");
    const ready = toolsForStage("ready");
    expect(ready).toEqual(expect.arrayContaining(["applyTripOps", "undoLastChange", "searchHotels", "updateTravelerProfile", "searchPlaces", "resolveFinding"]));
    expect(ready).not.toContain("proposeFrame");
    expect(ready).not.toContain("adjustFrame");
    expect(ready).not.toContain("approveFrame");
  });

  it("applyTripOps com setHotel válido: ok, versão + 1 no store e fonte chat no histórico", async () => {
    const { trip, tripStore, dir } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "lisboa", area: 0, stay: 1 }] }, ctx)) as OpOut;
    expect(out.ok).toBe(true);
    expect(out.changes?.map((c) => c.kind)).toEqual(["setHotel"]);
    expect(Array.isArray(out.findings)).toBe(true);
    const saved = await tripStore.get(trip.id);
    expect(saved?.version).toBe(1);
    expect(saved?.frame?.bases[0].chosenStay).toBe(1);
    expect(await historyEntry(dir, trip.id, 0)).toMatchObject({ source: "chat" });
  });

  it("duas mudanças no mesmo turno: a segunda parte da viagem que a primeira gravou", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "lisboa", area: 0, stay: 1 }] }, ctx)).toMatchObject({ ok: true });
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Portugal a dois" }] }, ctx)).toMatchObject({ ok: true });
    const saved = await tripStore.get(trip.id);
    expect(saved?.version).toBe(2);
    expect(saved?.title).toBe("Portugal a dois");
    expect(saved?.frame?.bases[0].chosenStay).toBe(1);
  });

  it("applyTripOps com versão velha (a viagem mudou entre a leitura e a chamada): ok false com a mensagem de conflito, store intacto", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch, undefined, { locale: "en" });
    // outra aba (ou um botão) muda a viagem depois que o turno a leu
    await runOps({ store: tripStore, tripId: trip.id, baseVersion: 0, ops: [{ kind: "renameTrip", title: "Outra aba" }], source: "ui", ctx: {} });
    const out = (await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "lisboa", area: 0, stay: 1 }] }, ctx)) as OpOut;
    expect(out).toEqual({ ok: false, conflict: true, error: expect.stringMatching(/changed outside this conversation/) });
    const saved = await tripStore.get(trip.id);
    expect(saved?.version).toBe(1);
    expect(saved?.title).toBe("Outra aba");
    expect(saved?.frame?.bases[0].chosenStay).toBe(trip.frame?.bases[0].chosenStay);
    // sem nova tentativa automática: a chamada seguinte do mesmo turno também não grava
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Por cima" }] }, ctx)).toMatchObject({ ok: false, conflict: true });
    expect((await tripStore.get(trip.id))?.title).toBe("Outra aba");
  });

  it("erro do motor vira ok false com a mensagem (no idioma da conversa), e nada muda", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "Nagoya", area: 0, stay: 0 }] }, ctx)) as OpOut;
    expect(out.ok).toBe(false);
    expect(out.error).toContain("Nagoya");
    expect((await tripStore.get(trip.id))?.version ?? 0).toBe(0);
  });

  it("mais de uma operação demorada no lote: ok false com o texto da rota /ops, sem tocar no store", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.applyTripOps.execute!(
      { ops: [{ kind: "setStayType", type: "hostel" }, { kind: "refineDays", instruction: "mais calmo" }] },
      ctx,
    )) as OpOut;
    expect(out).toEqual({ ok: false, error: "Uma operação demorada por vez." });
    expect((await tripStore.get(trip.id))?.version ?? 0).toBe(0);
  });

  it("o esquema de applyTripOps aceita só operações públicas, de 1 a 10", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const schema = asSchema(buildTools({ trip, tripStore }, nofetch).applyTripOps.inputSchema);
    expect((await schema.validate!({ ops: [{ kind: "renameTrip", title: "X" }] })).success).toBe(true);
    expect((await schema.validate!({ ops: [] })).success).toBe(false);
    expect((await schema.validate!({ ops: [{ kind: "setProfile", patch: {} }] })).success).toBe(false);
  });

  it("undoLastChange volta a viagem", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    await tools.applyTripOps.execute!({ ops: [{ kind: "setHotel", base: "lisboa", area: 0, stay: 1 }] }, ctx);
    const out = (await tools.undoLastChange.execute!({}, ctx)) as OpOut & { undone?: string };
    expect(out.ok).toBe(true);
    expect(out.undone).toBe("Hotel trocado.");
    const saved = await tripStore.get(trip.id);
    expect(saved?.frame?.bases[0].chosenStay).toBe(trip.frame?.bases[0].chosenStay);
    expect(saved?.version).toBe(2);
    // sem histórico: diz que não há o que desfazer
    expect(await tools.undoLastChange.execute!({}, ctx)).toEqual({ ok: false, error: "Não há o que desfazer." });
  });

  it("updateTravelerProfile na entrevista grava pelo motor (setProfile), com fonte chat", async () => {
    const { trip, tripStore, dir } = await storedTrip(draftTrip(emptyProfile()));
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.updateTravelerProfile.execute!({ origin: "Recife", pacing: "slow" }, ctx)) as { ok: boolean; profile: TravelerProfile };
    expect(out.ok).toBe(true);
    expect(out.profile.origin).toBe("Recife");
    const saved = await tripStore.get(trip.id);
    expect(saved?.profile).toMatchObject({ origin: "Recife", pacing: "slow" });
    expect(saved?.version).toBe(1);
    expect(await historyEntry(dir, trip.id, 0)).toMatchObject({ source: "chat", label: "Perfil atualizado." });
    // nada novo no patch: não cria versão
    await tools.updateTravelerProfile.execute!({}, ctx);
    expect((await tripStore.get(trip.id))?.version).toBe(1);
  });

  it("updateTravelerProfile com conflito: ok false, perfil do store intacto", async () => {
    const { trip, tripStore } = await storedTrip(draftTrip(emptyProfile()));
    const tools = buildTools({ trip, tripStore }, nofetch);
    await runOps({ store: tripStore, tripId: trip.id, baseVersion: 0, ops: [{ kind: "setProfile", patch: { origin: "Lisboa" } }], source: "ui", ctx: {} });
    const out = (await tools.updateTravelerProfile.execute!({ origin: "Recife" }, ctx)) as { ok: boolean; conflict?: boolean };
    expect(out).toMatchObject({ ok: false, conflict: true });
    expect((await tripStore.get(trip.id))?.profile.origin).toBe("Lisboa");
  });

  it("proposeFrame grava o esqueleto pelo motor (setOutline): a viagem passa ao estágio frame", async () => {
    const complete = mergeProfile(emptyProfile(), {
      destination: { name: "Lisboa", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
      when: { days: 5, month: "novembro" },
      party: { type: "couple", size: 2 },
      pacing: "slow",
      origin: "Recife",
      budget: { level: "moderate" },
      interests: ["museus"],
      lodging: { type: "hotel", breakfast: "nice" },
      driving: "no",
    });
    const saved = process.env.SERP_API_API_KEY;
    delete process.env.SERP_API_API_KEY;
    resetServerHealth();
    try {
      const osm = (async () =>
        new Response(JSON.stringify({ elements: [{ type: "node", id: 1, lat: 38.71, lon: -9.13, tags: { name: "Hotel Rossio", tourism: "hotel" } }] }))) as unknown as typeof fetch;
      const { trip, tripStore } = await storedTrip(draftTrip(complete));
      const tools = buildTools({ trip, tripStore }, osm, new Date("2026-10-06T12:00:00Z"), { planner: plannerMock() });
      const out = (await tools.proposeFrame.execute!({}, ctx)) as { ok: boolean };
      expect(out.ok).toBe(true);
      const afterPropose = await tripStore.get(trip.id);
      expect(afterPropose?.stage).toBe("frame");
      expect(afterPropose?.frame?.bases.map((b) => b.name)).toEqual(["Lisboa"]);
      await tools.approveFrame.execute!({}, ctx);
      const afterApprove = await tripStore.get(trip.id);
      expect(afterApprove?.frame?.status).toBe("approved");
      expect(afterApprove?.version).toBe(2);
    } finally {
      if (saved !== undefined) process.env.SERP_API_API_KEY = saved;
    }
  });

  it("perfil que muda a origem com esqueleto: o motor descarta o esqueleto no store", async () => {
    const { trip, tripStore } = await storedTrip(draftTrip(mergeProfile(emptyProfile(), { origin: "Recife" }), exampleFrame()));
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.updateTravelerProfile.execute!({ origin: "São Paulo" }, ctx)) as { frameReset?: boolean };
    expect(out.frameReset).toBe(true);
    const saved = await tripStore.get(trip.id);
    expect(saved?.stage).toBe("interview");
    expect(saved?.frame).toBeUndefined();
  });

  it("no roteiro pronto, o perfil só guarda regras, notas, comida e interesses: o resto fica de fora, com aviso", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.updateTravelerProfile.execute!({ origin: "São Paulo", interests: ["vinho"] }, ctx)) as {
      ok: boolean;
      ignored?: string[];
      note?: string;
      profile: TravelerProfile;
    };
    expect(out.ok).toBe(true);
    expect(out.ignored).toEqual(["origin"]);
    expect(out.note).toContain("applyTripOps");
    const saved = await tripStore.get(trip.id);
    expect(saved?.profile.interests).toEqual(["vinho"]);
    expect(saved?.profile.origin).toBeUndefined();
    // só campos de fora: nada é gravado
    const only = (await tools.updateTravelerProfile.execute!({ when: { days: 9 } }, ctx)) as { ok: boolean; error?: string };
    expect(only.ok).toBe(false);
    expect(only.error).toContain("applyTripOps");
    expect((await tripStore.get(trip.id))?.version).toBe(1);
  });
});

describe("resolveFinding: a resposta do viajante fecha o achado da revisão", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;
  const open = { id: "documents:::cnh", category: "documents", severity: "high", action: "ask", message: "Algum de vocês tem CNH?" };

  it("fecha o achado aberto como resolvido (sem versão nova) e recusa o que não está aberto", async () => {
    const t = lodgingTrip();
    const review = { findings: [open], at: "2026-12-10T10:00:00.000Z", dismissed: [], runs: { date: "", count: 0 }, version: 0 };
    const { trip, tripStore } = await storedTrip({ ...t, review } as typeof t);
    const tools = buildTools({ trip, tripStore }, nofetch);
    // importante: sem a resposta citada, não fecha
    expect(await tools.resolveFinding.execute!({ id: open.id }, ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/answer/) });
    expect(await tools.resolveFinding.execute!({ id: open.id, answer: " \n " }, ctx)).toMatchObject({ ok: false });
    expect(await tools.resolveFinding.execute!({ id: open.id, answer: "Eu tenho\nCNH «válida»" }, ctx)).toEqual({ ok: true, resolved: open.id });
    const saved = (await tripStore.get(trip.id))!;
    expect(storedFindings(saved)).toEqual([]);
    expect(saved.review?.dismissed).toEqual([open.id]);
    expect(saved.review?.resolved).toEqual([open.id]);
    expect(saved.version ?? 0).toBe(trip.version ?? 0);
    // já fechado, ou id inventado: nada muda
    expect(await tools.resolveFinding.execute!({ id: open.id }, ctx)).toMatchObject({ ok: false });
    expect(await tools.resolveFinding.execute!({ id: "inventado" }, ctx)).toMatchObject({ ok: false });
  });

  it("guarda a resposta numa linha e curta (byChat); achado não importante fecha sem resposta", async () => {
    const t = lodgingTrip();
    const low = { ...open, id: "money:::cartao", category: "money", severity: "low", message: "Avise o banco." };
    const review = { findings: [open, low], at: "2026-12-10T10:00:00.000Z", dismissed: [], runs: { date: "", count: 0 }, version: 0 };
    const { trip, tripStore } = await storedTrip({ ...t, review } as typeof t);
    const tools = buildTools({ trip, tripStore }, nofetch);
    expect(await tools.resolveFinding.execute!({ id: low.id }, ctx)).toMatchObject({ ok: true });
    expect(await tools.resolveFinding.execute!({ id: open.id, answer: "Eu tenho\r\nCNH «válida»" }, ctx)).toMatchObject({ ok: true });
    const r = (await tripStore.get(trip.id))!.review!;
    expect(r.byChat).toEqual([
      { id: low.id, answer: "" },
      { id: open.id, answer: 'Eu tenho CNH "válida"' },
    ]);
    expect(r.resolved).toEqual([low.id, open.id]);
  });

  it("no máximo 2 achados fechados por turno; um turno novo (ferramentas novas) fecha de novo", async () => {
    const t = lodgingTrip();
    const mkF = (i: number) => ({ id: `other:::x${i}`, category: "other", severity: "medium", action: "warn", message: `Aviso ${i}.` });
    const review = { findings: [mkF(1), mkF(2), mkF(3)], at: "2026-12-10T10:00:00.000Z", dismissed: [], runs: { date: "", count: 0 }, version: 0 };
    const { trip, tripStore } = await storedTrip({ ...t, review } as typeof t);
    const tools = buildTools({ trip, tripStore }, nofetch);
    // uma falha não conta
    expect(await tools.resolveFinding.execute!({ id: "inventado" }, ctx)).toMatchObject({ ok: false });
    expect(await tools.resolveFinding.execute!({ id: "other:::x1" }, ctx)).toMatchObject({ ok: true });
    expect(await tools.resolveFinding.execute!({ id: "other:::x2" }, ctx)).toMatchObject({ ok: true });
    expect(await tools.resolveFinding.execute!({ id: "other:::x3" }, ctx)).toMatchObject({ ok: false, error: expect.stringMatching(/máximo/) });
    expect(storedFindings((await tripStore.get(trip.id))!).map((f) => f.id)).toEqual(["other:::x3"]);
    const next = buildTools({ trip, tripStore }, nofetch);
    expect(await next.resolveFinding.execute!({ id: "other:::x3" }, ctx)).toMatchObject({ ok: true });
  });

  it("descrições pt e en falam de fechar o achado resolvido", () => {
    const pt = buildTools({ trip: lodgingTrip(), tripStore: {} as never }, nofetch);
    const en = buildTools({ trip: lodgingTrip(), tripStore: {} as never }, nofetch, undefined, { locale: "en" });
    expect(pt.resolveFinding.description).toMatch(/Fecha um achado aberto da revisão/);
    expect(en.resolveFinding.description).toMatch(/Closes an open review finding/);
    expect(pt.resolveFinding.description).toMatch(/No máximo 2 por turno/);
    expect(en.resolveFinding.description).toMatch(/At most 2 per turn/);
  });
});

describe("fatos do viajante pelas ferramentas na viagem pronta", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;

  it("updateTravelerProfile aceita addFacts e removeFacts na viagem pronta, sem repetir texto igual", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const add = (await tools.updateTravelerProfile.execute!({ addFacts: ["Passaporte italiano", "passaporte  ITALIANO"] }, ctx)) as {
      ok: boolean;
      ignored?: string[];
      profile: TravelerProfile;
    };
    expect(add.ok).toBe(true);
    expect(add.ignored).toBeUndefined();
    // o resultado (ao modelo e guardado na conversa) vai sem os fatos; eles ficam na viagem
    expect(add.profile.facts).toBeUndefined();
    expect((await tripStore.get(trip.id))?.profile.facts?.map((f) => [f.id, f.text])).toEqual([["f1", "Passaporte italiano"]]);
    const rem = (await tools.updateTravelerProfile.execute!({ removeFacts: ["f1"] }, ctx)) as { ok: boolean; profile: TravelerProfile };
    expect(rem.ok).toBe(true);
    expect((await tripStore.get(trip.id))?.profile.facts).toEqual([]);
  });

  it("teto de fatos: avisa quantos ficaram de fora", async () => {
    const facts = Array.from({ length: 30 }, (_, i) => ({ id: `f${i + 1}`, text: `fato ${i}`, at: "" }));
    const t = lodgingTrip();
    const { trip, tripStore } = await storedTrip({ ...t, profile: { ...t.profile, facts } });
    const tools = buildTools({ trip, tripStore }, nofetch);
    const out = (await tools.updateTravelerProfile.execute!({ addFacts: ["mais um"] }, ctx)) as { factsDropped?: number; factsNote?: string };
    expect(out.factsDropped).toBe(1);
    expect(out.factsNote).toContain("30");
  });

  it("applyTripOps com addFact e removeFact grava e devolve o rótulo", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch);
    const add = (await tools.applyTripOps.execute!({ ops: [{ kind: "addFact", text: "Já comprei o ingresso da Última Ceia" }] }, ctx)) as {
      ok: boolean;
      changes?: { label: string }[];
    };
    expect(add).toMatchObject({ ok: true, changes: [{ label: "Fato anotado." }] });
    expect((await tripStore.get(trip.id))?.profile.facts?.[0]).toMatchObject({ id: "f1", text: "Já comprei o ingresso da Última Ceia" });
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "removeFact", id: "f1" }] }, ctx)).toMatchObject({ ok: true });
    expect((await tripStore.get(trip.id))?.profile.facts).toEqual([]);
  });

  it("as descrições das ferramentas falam de fatos (pt e en)", () => {
    const pt = buildTools({ trip: lodgingTrip(), tripStore: {} as never }, nofetch);
    const en = buildTools({ trip: lodgingTrip(), tripStore: {} as never }, nofetch, undefined, { locale: "en" });
    expect(pt.updateTravelerProfile.description).toMatch(/addFacts[^"]*removeFacts/);
    expect(pt.applyTripOps.description).toContain("addFact (text) e removeFact");
    expect(en.updateTravelerProfile.description).toMatch(/addFacts[^"]*removeFacts/);
    expect(en.applyTripOps.description).toContain("addFact (text) and removeFact");
  });
});

describe("applyTripOps: limites da rota /ops e conflito no turno", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;
  afterEach(() => vi.restoreAllMocks());

  it("com o limite das estruturais esgotado, a mudança estrutural volta ok false com o texto do 429, sem tocar no store", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const tools = buildTools({ trip, tripStore }, nofetch, undefined, { limitStructural: () => ({ ok: false, retryAfterS: 42 }) });
    const out = await tools.applyTripOps.execute!({ ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] }, ctx);
    expect(out).toEqual({ ok: false, error: "Muitas solicitações seguidas. Tente de novo em 42 s." });
    expect((await tripStore.get(trip.id))?.version ?? 0).toBe(0);
    // o limite só vale para as estruturais
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Ainda dá" }] }, ctx)).toMatchObject({ ok: true });
  });

  it("uma mudança estrutural por turno: o segundo lote estrutural volta ok false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const limit = vi.fn(() => ({ ok: true as const }));
    const tools = buildTools({ trip, tripStore }, nofetch, undefined, { limitStructural: limit });
    await tools.applyTripOps.execute!({ ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] }, ctx);
    const second = await tools.applyTripOps.execute!({ ops: [{ kind: "removeBase", base: "porto" }] }, ctx);
    expect(second).toEqual({ ok: false, error: "Uma operação demorada por vez." });
    expect(limit).toHaveBeenCalledTimes(1);
  });

  it("o lote roda com o prazo da rota /ops (o estrutural, com o prazo longo)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    await buildTools({ trip, tripStore }, nofetch).applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Com prazo" }] }, ctx);
    expect(timeout).toHaveBeenCalledWith(OPS_DEADLINE_MS);
    expect(timeout).not.toHaveBeenCalledWith(STRUCTURAL_DEADLINE_MS);
    const again = await storedTrip(lodgingTrip());
    await buildTools(again, nofetch).applyTripOps.execute!({ ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] }, ctx);
    expect(timeout).toHaveBeenCalledWith(STRUCTURAL_DEADLINE_MS);
  });

  it("depois de um conflito no turno, toda mudança volta o conflito na hora, sem planejadora nem desfazer", async () => {
    const profile = mergeProfile(emptyProfile(), { origin: "Recife" });
    const { trip, tripStore } = await storedTrip(draftTrip(profile, exampleFrame()));
    const planner = plannerMock();
    const tools = buildTools({ trip, tripStore }, nofetch, new Date(), { planner });
    // outra aba muda a viagem depois que o turno a leu
    await runOps({ store: tripStore, tripId: trip.id, baseVersion: 0, ops: [{ kind: "setProfile", patch: { notes: ["outra aba"] } }], source: "ui", ctx: {} });
    expect(await tools.updateTravelerProfile.execute!({ interests: ["vinho"] }, ctx)).toMatchObject({ ok: false, conflict: true });
    const conflict = { ok: false, conflict: true, error: expect.stringContaining("fora desta conversa") };
    expect(await tools.adjustFrame.execute!({ change: { kind: "custom", instruction: "trocar o voo por trem" } }, ctx)).toEqual(conflict);
    expect(await tools.proposeFrame.execute!({}, ctx)).toEqual(conflict);
    expect(await tools.approveFrame.execute!({}, ctx)).toEqual(conflict);
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Por cima" }] }, ctx)).toEqual(conflict);
    expect(await tools.undoLastChange.execute!({}, ctx)).toEqual(conflict);
    expect(await tools.updateTravelerProfile.execute!({ pacing: "slow" }, ctx)).toMatchObject({ ok: false, conflict: true });
    expect(planner.doGenerateCalls).toHaveLength(0);
    // a mudança da outra aba continua lá (o desfazer não rodou)
    const saved = await tripStore.get(trip.id);
    expect(saved?.version).toBe(1);
    expect(saved?.profile.notes).toEqual(["outra aba"]);
    expect(saved?.frame?.status).toBe(trip.frame?.status);
  });
});

describe("operações pagas pela conversa: limite da rota /ops, uma demorada por turno, teto do turno (I2)", () => {
  const nofetch = (async () => new Response("{}")) as unknown as typeof fetch;
  afterEach(() => vi.restoreAllMocks());

  it("limitLong esgotado: lote com operação demorada volta ok false com o texto do 429 e nada muda; a operação barata não é cobrada", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const limitLong = vi.fn(() => ({ ok: false as const, retryAfterS: 30 }));
    const tools = buildTools({ trip, tripStore }, nofetch, undefined, { limitLong });
    const out = await tools.applyTripOps.execute!({ ops: [{ kind: "pinHotel", base: "lisboa", name: "Hotel Luganodante" }] }, ctx);
    expect(out).toEqual({ ok: false, error: "Muitas solicitações seguidas. Tente de novo em 30 s." });
    expect((await tripStore.get(trip.id))?.version ?? 0).toBe(0);
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "renameTrip", title: "Ainda dá" }] }, ctx)).toMatchObject({ ok: true });
    expect(limitLong).toHaveBeenCalledTimes(1);
  });

  it("limitLong esgotado: searchHotels volta ok false com o texto do 429 (en) sem buscar; cada busca é cobrada", async () => {
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const f = vi.fn(nofetch);
    let left = 1;
    const limitLong = vi.fn(() => (left-- > 0 ? { ok: true as const } : { ok: false as const, retryAfterS: 12 }));
    const tools = buildTools({ trip, tripStore }, f as unknown as typeof fetch, undefined, { limitLong, locale: "en" });
    await tools.searchHotels.execute!({ base: "lisboa" }, ctx);
    const calls = f.mock.calls.length;
    const out = await tools.searchHotels.execute!({ base: "porto" }, ctx);
    expect(out).toEqual({ ok: false, error: "Too many requests in a row. Try again in 12 s." });
    expect(f.mock.calls.length).toBe(calls);
    expect(limitLong).toHaveBeenCalledTimes(2);
  });

  it("uma operação demorada por turno (não só as estruturais): o segundo lote demorado volta ok false sem cobrar o limite", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const limitLong = vi.fn(() => ({ ok: true as const }));
    const tools = buildTools({ trip, tripStore }, nofetch, undefined, { limitLong });
    await tools.applyTripOps.execute!({ ops: [{ kind: "setStayType", type: "guesthouse" }] }, ctx);
    const second = await tools.applyTripOps.execute!({ ops: [{ kind: "pinHotel", base: "lisboa", name: "Hotel Luganodante" }] }, ctx);
    expect(second).toEqual({ ok: false, error: "Uma operação demorada por vez." });
    expect(limitLong).toHaveBeenCalledTimes(1);
    // as instantâneas continuam valendo no mesmo turno
    expect(await tools.applyTripOps.execute!({ ops: [{ kind: "setCar", base: "lisboa", use: true }] }, ctx)).toMatchObject({ ok: true });
  });

  it("searchHotels e o pinHotel do applyTripOps gastam o mesmo teto do turno", async () => {
    const saved = process.env.SERP_API_API_KEY;
    process.env.SERP_API_API_KEY = "segredo123";
    resetServerHealth();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const dir = await mkdtemp(join(tmpdir(), "tools-i2-"));
    try {
      const serp: string[] = [];
      const f = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("serpapi.com")) serp.push(url);
        return new Response(JSON.stringify(url.includes("serpapi.com") ? hotelsFixture : url.includes("overpass") ? { elements: [] } : {}), { status: 200 });
      }) as unknown as typeof fetch;
      const turnBudget = new SearchBudget(1);
      const { trip, tripStore } = await storedTrip(lodgingTrip());
      const tools = buildTools({ trip, tripStore }, f, undefined, { turnBudget, cacheDir: join(dir, "cache"), usageFile: join(dir, "usage.json") });
      await tools.searchHotels.execute!({ base: "lisboa" }, ctx);
      expect(serp).toHaveLength(1);
      await tools.searchHotels.execute!({ base: "porto" }, ctx);
      await tools.applyTripOps.execute!({ ops: [{ kind: "pinHotel", base: "porto", name: "Hotel Qualquer Coisa" }] }, ctx);
      expect(serp).toHaveLength(1);
      expect(turnBudget.remaining).toBe(0);
    } finally {
      if (saved === undefined) delete process.env.SERP_API_API_KEY;
      else process.env.SERP_API_API_KEY = saved;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ordem das ferramentas", () => {
  it("o modelo recebe as ferramentas sempre na mesma ordem", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), (async () => new Response("{}")) as unknown as typeof fetch);
    expect(Object.keys(tools)).toEqual([
      "geocode",
      "getClimate",
      "searchPlaces",
      "updateTravelerProfile",
      "proposeFrame",
      "adjustFrame",
      "approveFrame",
      "suggestDestinations",
      "suggestReplies",
      "searchHotels",
      "applyTripOps",
      "undoLastChange",
      "resolveFinding",
    ]);
  });
});
