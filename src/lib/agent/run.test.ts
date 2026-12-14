import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { APICallError } from "@ai-sdk/provider";
import { MAX_STEPS, runAgent } from "./run";
import { emptyProfile, type TravelerProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { plannerMock } from "@/lib/frame/__fixtures__/plan";
import { cleanupTripCtxs, storedTrip, tripCtx } from "./__fixtures__/trip";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { resetServerHealth } from "@/lib/tools/places";
import { userTextsOf } from "@/lib/chat/sanitize";
import { MAX_USER_TEXTS, MAX_USER_TEXT_CHARS } from "@/lib/trip/body";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const toolCall = (id: string, toolName: string, input: unknown) => ({
  type: "tool-call" as const,
  toolCallId: id,
  toolName,
  input: JSON.stringify(input),
});

afterAll(cleanupTripCtxs);

const userMsg = (text: string): UIMessage => ({ id: "u1", role: "user", parts: [{ type: "text", text }] });

describe("runAgent (com modelo simulado)", () => {
  it("executa as ferramentas reais e acumula o perfil dentro do mesmo turno", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ results: [{ id: 1, name: "Recife", latitude: -8.05, longitude: -34.88, country: "Brasil", admin1: "Pernambuco" }] })),
    ) as unknown as typeof fetch;

    const model = new MockLanguageModelV4({
      doStream: [
        // passo 1: o modelo pede geocode + registra companhia
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "geocode", { query: "Recife" }),
            toolCall("c2", "updateTravelerProfile", { party: { type: "couple", size: 2 }, when: { month: "novembro", days: 5 } }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        // passo 2: registra destino e ritmo deduzido
        {
          stream: convertArrayToReadableStream([
            toolCall("c3", "updateTravelerProfile", {
              destination: { name: "Recife", latitude: -8.05, longitude: -34.88 },
              pacing: "slow",
              origin: "São Paulo",
              budget: { level: "moderate" },
              interests: ["museus"],
              lodging: { type: "hotel", breakfast: "nice" },
              driving: "no",
              inferredKeys: ["pacing"],
            }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        // passo 3: texto final
        {
          stream: convertArrayToReadableStream([
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Recife em novembro é ótimo." },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ]),
        },
      ],
    });

    const result = await runAgent({
      model,
      messages: [userMsg("Vou pra Recife com minha namorada, 5 dias em novembro")],
      ...(await tripCtx(emptyProfile())),
      fetchImpl: fetchMock,
      today: new Date("2026-10-04T12:00:00Z"),
    });

    expect(await result.text).toBe("Recife em novembro é ótimo.");
    const steps = await result.steps;
    expect(steps).toHaveLength(3);

    const outputs = steps.flatMap((s) => s.toolResults).map((r) => ({ name: r.toolName, output: r.output }));
    // ferramentas do mesmo passo rodam em paralelo: a ordem dos resultados não é garantida
    expect(outputs.find((o) => o.name === "geocode")).toMatchObject({ output: { ok: true } });

    const last = steps[1].toolResults[0].output as { profile: Record<string, unknown>; missing: string[] };
    expect(last.profile).toMatchObject({
      party: { type: "couple", size: 2 },
      when: { month: "novembro", days: 5 },
      destination: { name: "Recife" },
      pacing: "slow",
      origin: "São Paulo",
      inferred: ["pacing"],
    });
    expect(last.missing).toEqual([]);

    // o perfil e a data entram no prompt de sistema
    const firstCall = model.doStreamCalls[0];
    const system = firstCall.prompt.find((m) => m.role === "system");
    expect(JSON.stringify(system)).toContain("2026-10-04");
  });

  it("rejeita patch inválido do modelo sem quebrar a conversa", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "updateTravelerProfile", { pacing: "rapidíssimo" }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        {
          stream: convertArrayToReadableStream([
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Qual ritmo vocês preferem?" },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ]),
        },
      ],
    });

    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())) });
    expect(await result.text).toBe("Qual ritmo vocês preferem?");
    const steps = await result.steps;
    const errors = steps.flatMap((s) => s.content).filter((c) => c.type === "tool-error");
    expect(errors).toHaveLength(1);
  });
});

describe("runAgent — clima e lugares", () => {
  it("executa getClimate e searchPlaces com dados reais simulados", async () => {
    const fetchMock = vi.fn(async (url: URL | string) => {
      const u = String(url);
      if (u.includes("archive-api.open-meteo.com")) {
        return new Response(
          JSON.stringify({
            daily: {
              time: ["2025-11-01", "2025-11-02"],
              temperature_2m_max: [30, 31],
              temperature_2m_min: [22, 23],
              precipitation_sum: [0, 3],
            },
          }),
        );
      }
      if (u.includes("overpass-api.de")) {
        return new Response(
          JSON.stringify({ elements: [{ type: "node", id: 7, lat: -8.06, lon: -34.87, tags: { name: "Paço do Frevo", tourism: "museum" } }] }),
        );
      }
      throw new Error("URL inesperada " + u);
    }) as unknown as typeof fetch;

    const model = new MockLanguageModelV4({
      doStream: [
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "getClimate", { latitude: -8.05, longitude: -34.88, month: 11 }),
            toolCall("c2", "searchPlaces", { latitude: -8.05, longitude: -34.88, kinds: ["museum"], radiusM: 2000, limit: 5 }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        {
          stream: convertArrayToReadableStream([
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "ok" },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ]),
        },
      ],
    });

    const result = await runAgent({
      model,
      messages: [userMsg("Como é Recife em novembro? Tem museu?")],
      ...(await tripCtx(emptyProfile())),
      fetchImpl: fetchMock,
      today: new Date("2026-10-05T12:00:00Z"),
    });
    await result.text;
    const outputs = Object.fromEntries((await result.steps).flatMap((s) => s.toolResults).map((r) => [r.toolName, r.output]));
    expect(outputs.getClimate).toMatchObject({ ok: true, avgHighC: 30.5, avgLowC: 22.5 });
    expect(outputs.searchPlaces).toMatchObject({ ok: true, places: [{ name: "Paço do Frevo", kind: "museum" }] });
  });
});

describe("runAgent — limite de pedidos", () => {
  const textStep = (text: string) => [
    { type: "text-start" as const, id: "t" },
    { type: "text-delta" as const, id: "t", delta: text },
    { type: "text-end" as const, id: "t" },
  ];
  const toolsFinish = { type: "finish" as const, finishReason: { unified: "tool-calls" as const, raw: undefined }, usage };

  it("para depois de suggestReplies: 2 pedidos por mensagem", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        { stream: convertArrayToReadableStream([toolCall("c1", "updateTravelerProfile", { pacing: "slow" }), toolsFinish]) },
        {
          stream: convertArrayToReadableStream([
            ...textStep("Qual ritmo?"),
            toolCall("c2", "suggestReplies", { replies: ["Calmo", "Intenso"] }),
            toolsFinish,
          ]),
        },
        { stream: convertArrayToReadableStream([...textStep("não deveria chegar aqui"), { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }]) },
      ],
    });
    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())) });
    await result.text;
    expect(model.doStreamCalls).toHaveLength(2);
  });

  it("suggestReplies antes de qualquer texto não encerra: espera a pergunta na etapa seguinte", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        // etapa 1: o Gemini manda as ferramentas em paralelo, sem texto ainda
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "updateTravelerProfile", { pacing: "slow" }),
            toolCall("c2", "suggestReplies", { replies: ["Calmo", "Intenso"] }),
            toolsFinish,
          ]),
        },
        // etapa 2: a pergunta
        { stream: convertArrayToReadableStream([...textStep("Qual ritmo vocês preferem?"), { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }]) },
        { stream: convertArrayToReadableStream([...textStep("não deveria chegar aqui"), { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }]) },
      ],
    });
    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())) });
    expect(await result.text).toBe("Qual ritmo vocês preferem?");
    expect(model.doStreamCalls).toHaveLength(2);
  });

  it("um erro na etapa 2 mantém o texto da etapa 1 e termina com erro", async () => {
    let calls = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => {
        calls++;
        if (calls === 1) {
          return {
            stream: convertArrayToReadableStream([
              ...textStep("Olá."),
              toolCall("c1", "updateTravelerProfile", { pacing: "slow" }),
              toolsFinish,
            ]),
          };
        }
        throw new APICallError({ message: "cota", url: "http://x", requestBodyValues: {}, statusCode: 429 });
      },
    });
    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())) });
    const reader = result.toUIMessageStream().getReader();
    const parts: { type: string; delta?: string }[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value as { type: string; delta?: string });
    }
    expect(parts.filter((p) => p.type === "text-delta").map((p) => p.delta).join("")).toContain("Olá.");
    expect(parts.some((p) => p.type === "error")).toBe(true);
  });

  it("suggestDestinations chama a planejadora e devolve 2–3 opções", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "suggestDestinations", { wish: "montanha e comida boa em novembro" }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        {
          stream: convertArrayToReadableStream([
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Três ideias." },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ]),
        },
      ],
    });
    const options = [
      { name: "Gramado", country: "Brasil", why: "Serra fria e boa gastronomia." },
      { name: "Monte Verde", country: "Brasil", why: "Montanha tranquila e cafés." },
      { name: "Bariloche", country: "Argentina", why: "Lagos, montanhas e chocolate." },
    ];
    const planner = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify({ options }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      },
    });

    const result = await runAgent({
      model,
      planner,
      messages: [userMsg("Quero montanha e comida boa em novembro")],
      ...(await tripCtx(emptyProfile())),
      today: new Date("2026-10-04T12:00:00Z"),
    });
    const steps = await result.steps;
    const out = steps[0].toolResults[0].output as { ok: boolean; options: { name: string }[] };
    expect(out.ok).toBe(true);
    expect(out.options.map((o) => o.name)).toEqual(["Gramado", "Monte Verde", "Bariloche"]);
    expect(planner.doGenerateCalls.length).toBe(1);
  });

  it("suggestDestinations manda à planejadora o perfil sem os fatos do viajante", async () => {
    const planner = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify({ options: [{ name: "Gramado", country: "Brasil", why: "Serra." }, { name: "Bariloche", country: "Argentina", why: "Lagos." }, { name: "Monte Verde", country: "Brasil", why: "Cafés." }] }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      },
    });
    const { buildTools } = await import("./tools");
    const profile = { ...emptyProfile(), facts: [{ id: "f1", text: "Passaporte italiano SEGREDO", at: "2026-12-01T00:00:00.000Z" }] };
    const tools = buildTools(await tripCtx(profile), fetch, new Date(), { planner });
    const out = await tools.suggestDestinations.execute!({ wish: "praia" }, { toolCallId: "x", messages: [], context: {} });
    expect(out).toMatchObject({ ok: true });
    const p = JSON.stringify(planner.doGenerateCalls[0].prompt);
    expect(p).not.toContain("SEGREDO");
    expect(p).not.toContain("facts");
  });

  it("suggestDestinations sem planejadora devolve erro em vez de quebrar", async () => {
    const { buildTools } = await import("./tools");
    const tools = buildTools(await tripCtx(emptyProfile()));
    const out = await tools.suggestDestinations.execute!({ wish: "praia" }, { toolCallId: "x", messages: [], context: {} });
    expect(out).toMatchObject({ ok: false });
  });
});

describe("esqueleto na conversa", () => {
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
  const osm = (async () =>
    new Response(JSON.stringify({ elements: [{ type: "node", id: 1, lat: 38.71, lon: -9.13, tags: { name: "Hotel Rossio", tourism: "hotel" } }] }))) as unknown as typeof fetch;
  const stop = { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage };
  const says = (text: string) => ({
    stream: convertArrayToReadableStream([{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: text }, { type: "text-end" as const, id: "t" }, stop]),
  });
  /** O conteúdo da última mensagem de ferramenta que o modelo recebeu. */
  const toolOutputs = (prompt: { role: string; content: unknown }[]) =>
    prompt.filter((m) => m.role === "tool").flatMap((m) => m.content as { type: string; output: { type: string; value: unknown } }[]);

  let savedKey: string | undefined;
  beforeEach(() => {
    savedKey = process.env.SERP_API_API_KEY;
    delete process.env.SERP_API_API_KEY;
    resetServerHealth();
  });
  afterEach(() => {
    if (savedKey !== undefined) process.env.SERP_API_API_KEY = savedKey;
  });

  it("MAX_STEPS cabe consultas, esqueleto, texto e atalhos", () => {
    expect(MAX_STEPS).toBe(8);
  });

  it("no último passo desativa ferramentas para sempre entregar texto final", async () => {
    const steps = Array.from({ length: MAX_STEPS - 1 }, (_, i) => ({
      stream: convertArrayToReadableStream([
        toolCall(`c${i}`, "geocode", { query: "Recife" }),
        { type: "finish" as const, finishReason: { unified: "tool-calls" as const, raw: undefined }, usage },
      ]),
    }));
    steps.push(says("Recife fica ótima no roteiro.") as never);
    const model = new MockLanguageModelV4({ doStream: steps });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ results: [{ id: 1, name: "Recife", latitude: -8.05, longitude: -34.88 }] }))) as unknown as typeof fetch;

    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())), fetchImpl: fetchMock });
    expect(await result.text).toBe("Recife fica ótima no roteiro.");
    const lastCall = model.doStreamCalls.at(-1)!;
    expect(lastCall.tools ?? []).toEqual([]);
  });

  it("proposeFrame no turno: a interface recebe o frame e o modelo, só o resumo", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        { stream: convertArrayToReadableStream([toolCall("c1", "proposeFrame", {}), { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage }]) },
        says("Aqui está o esqueleto."),
      ],
    });
    const result = await runAgent({ model, planner: plannerMock(), messages: [userMsg("pode montar")], ...(await tripCtx(complete)), fetchImpl: osm, userTexts: ["pode montar"] });
    expect(await result.text).toBe("Aqui está o esqueleto.");
    const out = (await result.steps)[0].toolResults[0].output as { ok: boolean; frame: { bases: unknown[] } };
    expect(out.ok).toBe(true);
    expect(out.frame.bases).toHaveLength(1);
    const [sent] = toolOutputs(model.doStreamCalls[1].prompt as never);
    expect(sent.output.type).toBe("text");
    expect(String(sent.output.value)).toContain("Lisboa (4 noites)");
    expect(String(sent.output.value)).not.toContain('"bases"');
  });

  it("proposeFrame na entrevista: o esqueleto vai ao store e o passo seguinte já tem adjustFrame e approveFrame", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        { stream: convertArrayToReadableStream([toolCall("c1", "proposeFrame", {}), { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage }]) },
        says("Aqui está o esqueleto."),
      ],
    });
    const ctx = await tripCtx(complete);
    const result = await runAgent({ model, planner: plannerMock(), messages: [userMsg("pode montar")], ...ctx, fetchImpl: osm, userTexts: ["pode montar"] });
    await result.text;
    const names = (i: number) => ((model.doStreamCalls[i] as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);
    expect(names(0)).not.toContain("adjustFrame");
    expect(names(1)).toEqual(expect.arrayContaining(["adjustFrame", "approveFrame"]));
    const saved = await ctx.tripStore.get(ctx.trip.id);
    expect(saved?.stage).toBe("frame");
    expect(saved?.version).toBe(1);
  });

  it("frame de um turno anterior volta ao modelo como resumo, e o prompt entra na fase do rascunho", async () => {
    const frame = exampleFrame();
    const history: UIMessage[] = [
      userMsg("pode montar"),
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "tool-proposeFrame", toolCallId: "c0", state: "output-available", input: {}, output: { ok: true, frame } } as never],
      },
      { ...userMsg("menos noites em Lisboa"), id: "u2" },
    ];
    const model = new MockLanguageModelV4({ doStream: [says("Certo.")] });
    const result = await runAgent({ model, planner: plannerMock(), messages: history, ...(await tripCtx(complete, frame)), fetchImpl: osm });
    await result.text;
    const prompt = model.doStreamCalls[0].prompt as never as { role: string; content: unknown }[];
    const [sent] = toolOutputs(prompt);
    expect(sent.output).toMatchObject({ type: "text" });
    expect(String(sent.output.value)).toContain("Lisboa (3 noites)");
    expect(JSON.stringify(prompt.find((m) => m.role === "system"))).toContain("adjustFrame");
  });

  it("userTextsOf pega só as falas do viajante, com os limites de /api/trips", () => {
    const many = Array.from({ length: MAX_USER_TEXTS + 5 }, (_, i) => ({ ...userMsg(`fala ${i}`), id: `u${i}` }));
    const msgs: UIMessage[] = [...many, { id: "a", role: "assistant", parts: [{ type: "text", text: "resposta" }] }, { ...userMsg("x".repeat(MAX_USER_TEXT_CHARS + 10)), id: "long" }];
    const texts = userTextsOf(msgs);
    expect(texts).toHaveLength(MAX_USER_TEXTS);
    expect(texts).not.toContain("resposta");
    expect(texts.at(-1)).toHaveLength(MAX_USER_TEXT_CHARS);
  });
});

describe("runAgent — ferramentas por estágio", () => {
  const finish = { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage };
  const says = (text: string) => ({
    stream: convertArrayToReadableStream([{ type: "text-start" as const, id: "t" }, { type: "text-delta" as const, id: "t", delta: text }, { type: "text-end" as const, id: "t" }, finish]),
  });
  const toolNames = (call: { tools?: { name: string }[] }) => (call.tools ?? []).map((t) => t.name).sort();

  it("entrevista: o modelo não vê applyTripOps nem as ferramentas do esqueleto aprovado", async () => {
    const model = new MockLanguageModelV4({ doStream: [says("Oi!")] });
    const result = await runAgent({ model, messages: [userMsg("oi")], ...(await tripCtx(emptyProfile())) });
    await result.text;
    const names = toolNames(model.doStreamCalls[0] as never);
    expect(names).toContain("proposeFrame");
    expect(names).toContain("updateTravelerProfile");
    expect(names).not.toContain("applyTripOps");
    expect(names).not.toContain("undoLastChange");
    expect(names).not.toContain("adjustFrame");
  });

  it("pronta: o modelo vê applyTripOps e não vê proposeFrame; o prompt é o da viagem pronta", async () => {
    const model = new MockLanguageModelV4({ doStream: [says("Certo.")] });
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const result = await runAgent({ model, messages: [userMsg("troca o hotel")], trip, tripStore });
    await result.text;
    const call = model.doStreamCalls[0];
    const names = toolNames(call as never);
    expect(names).toEqual(expect.arrayContaining(["applyTripOps", "undoLastChange", "searchHotels"]));
    expect(names).not.toContain("proposeFrame");
    expect(JSON.stringify(call.prompt.find((m) => m.role === "system"))).toContain("Só diga que mudou");
  });

  it("applyTripOps no turno: a viagem muda no store e o passo seguinte já vê a viagem nova", async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        {
          stream: convertArrayToReadableStream([
            toolCall("c1", "applyTripOps", { ops: [{ kind: "renameTrip", title: "Portugal a dois" }] }),
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ]),
        },
        says("Renomeei."),
      ],
    });
    const { trip, tripStore } = await storedTrip(lodgingTrip());
    const result = await runAgent({ model, messages: [userMsg("muda o nome")], trip, tripStore });
    expect(await result.text).toBe("Renomeei.");
    expect((await tripStore.get(trip.id))?.title).toBe("Portugal a dois");
    expect((await tripStore.get(trip.id))?.version).toBe(1);
    // o modelo recebe as mudanças confirmadas, não a viagem inteira
    const toolMsg = model.doStreamCalls[1].prompt.filter((m) => m.role === "tool");
    expect(JSON.stringify(toolMsg)).toContain("Viagem renomeada.");
    expect(JSON.stringify(toolMsg)).not.toContain('"days"');
    // o prompt do passo seguinte já é o da viagem gravada
    expect(JSON.stringify(model.doStreamCalls[1].prompt.find((m) => m.role === "system"))).toContain("Portugal a dois");
    expect(JSON.stringify(model.doStreamCalls[0].prompt.find((m) => m.role === "system"))).not.toContain("Portugal a dois");
  });
});
