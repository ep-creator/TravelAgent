import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { APICallError } from "@ai-sdk/provider";
import { MAX_STEPS, runAgent } from "./run";
import { emptyProfile, mergeProfile, type TravelerProfile } from "@/lib/profile";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { plannerMock } from "@/lib/frame/__fixtures__/plan";
import { resetServerHealth } from "@/lib/tools/places";
import { userTextsOf } from "@/lib/chat/sanitize";
import { MAX_USER_TEXTS, MAX_USER_TEXT_CHARS } from "@/lib/trip/body";

// a rota usa os modelos simulados daqui
const models = vi.hoisted(() => ({ chat: undefined as unknown, planner: undefined as unknown }));
vi.mock("@/lib/agent/model", () => ({ chatModel: () => models.chat, plannerModel: () => models.planner }));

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
      profile: emptyProfile(),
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

    const result = await runAgent({ model, messages: [userMsg("oi")], profile: emptyProfile() });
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
      profile: emptyProfile(),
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
    const result = await runAgent({ model, messages: [userMsg("oi")], profile: emptyProfile() });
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
    const result = await runAgent({ model, messages: [userMsg("oi")], profile: emptyProfile() });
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
    const result = await runAgent({ model, messages: [userMsg("oi")], profile: emptyProfile() });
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
      profile: emptyProfile(),
      today: new Date("2026-10-04T12:00:00Z"),
    });
    const steps = await result.steps;
    const out = steps[0].toolResults[0].output as { ok: boolean; options: { name: string }[] };
    expect(out.ok).toBe(true);
    expect(out.options.map((o) => o.name)).toEqual(["Gramado", "Monte Verde", "Bariloche"]);
    expect(planner.doGenerateCalls.length).toBe(1);
  });

  it("suggestDestinations sem planejadora devolve erro em vez de quebrar", async () => {
    const { buildTools } = await import("./tools");
    const tools = buildTools(emptyProfile());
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

    const result = await runAgent({ model, messages: [userMsg("oi")], profile: emptyProfile(), fetchImpl: fetchMock });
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
    const result = await runAgent({ model, planner: plannerMock(), messages: [userMsg("pode montar")], profile: complete, fetchImpl: osm, userTexts: ["pode montar"] });
    expect(await result.text).toBe("Aqui está o esqueleto.");
    const out = (await result.steps)[0].toolResults[0].output as { ok: boolean; frame: { bases: unknown[] } };
    expect(out.ok).toBe(true);
    expect(out.frame.bases).toHaveLength(1);
    const [sent] = toolOutputs(model.doStreamCalls[1].prompt as never);
    expect(sent.output.type).toBe("text");
    expect(String(sent.output.value)).toContain("Lisboa (4 noites)");
    expect(String(sent.output.value)).not.toContain('"bases"');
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
    const result = await runAgent({ model, planner: plannerMock(), messages: history, profile: complete, frame, fetchImpl: osm });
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

  describe("rota /api/chat", () => {
    let savedGoogle: string | undefined;
    beforeEach(() => {
      savedGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = "teste";
    });
    afterEach(() => {
      if (savedGoogle === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      else process.env.GOOGLE_GENERATIVE_AI_API_KEY = savedGoogle;
    });
    const post = (body: unknown, ip: string) =>
      new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });

    it("aceita o corpo com frame e o repassa à agente", async () => {
      const { POST, maxDuration } = await import("@/app/api/chat/route");
      expect(maxDuration).toBe(120);
      const model = new MockLanguageModelV4({ doStream: [says("ok")] });
      models.chat = model;
      models.planner = plannerMock();
      const res = await POST(post({ messages: [userMsg("oi")], profile: complete, frame: exampleFrame() }, "10.0.0.1"));
      expect(res.status).toBe(200);
      await res.text();
      expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain("Hotel Baixa Sol");
    });

    it("frame inválido é descartado com aviso, e a conversa segue sem frame", async () => {
      const { POST } = await import("@/app/api/chat/route");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const model = new MockLanguageModelV4({ doStream: [says("ok")] });
      models.chat = model;
      const res = await POST(post({ messages: [userMsg("oi")], profile: complete, frame: { status: "x", segredo: "Lisboa" } }, "10.0.0.2"));
      expect(res.status).toBe(200);
      await res.text();
      expect(warn).toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain("segredo");
      expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain("chame proposeFrame agora");
      warn.mockRestore();
    });

    it("com o cookie ta_lang=en a agente recebe o prompt em inglês", async () => {
      const { POST } = await import("@/app/api/chat/route");
      const model = new MockLanguageModelV4({ doStream: [says("ok")] });
      models.chat = model;
      const req = new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.7", cookie: "ta_lang=en" },
        body: JSON.stringify({ messages: [userMsg("hi")], profile: complete }),
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
      await res.text();
      const prompt = JSON.stringify(model.doStreamCalls[0].prompt);
      expect(prompt).toContain("You speak English");
      expect(prompt).toContain("call proposeFrame now");
    });

    it("messages ou profile malformados continuam com 400", async () => {
      const { POST } = await import("@/app/api/chat/route");
      expect((await POST(post({ messages: [] }, "10.0.0.4"))).status).toBe(400);
      expect((await POST(post({ messages: [userMsg("oi")], profile: { pacing: "rapidíssimo" } }, "10.0.0.5"))).status).toBe(400);
    });

    it("Parar: o sinal do pedido chega ao modelo da conversa e à planejadora", async () => {
      const { POST } = await import("@/app/api/chat/route");
      vi.stubGlobal("fetch", osm);
      const planner = plannerMock();
      models.planner = planner;
      const chat = new MockLanguageModelV4({
        doStream: [
          { stream: convertArrayToReadableStream([toolCall("c1", "proposeFrame", {}), { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage }]) },
          says("Pronto."),
        ],
      });
      models.chat = chat;
      const controller = new AbortController();
      const req = new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.6" },
        body: JSON.stringify({ messages: [userMsg("pode montar")], profile: complete }),
        signal: controller.signal,
      });
      const res = await POST(req);
      await res.text();
      vi.unstubAllGlobals();
      const chatSignal = chat.doStreamCalls[0].abortSignal;
      const plannerSignal = planner.doGenerateCalls[0].abortSignal;
      expect(chatSignal?.aborted).toBe(false);
      controller.abort();
      expect(chatSignal?.aborted).toBe(true);
      expect(plannerSignal?.aborted).toBe(true);
    });

    it("as falas do viajante chegam à planejadora sem o cliente mandar userTexts", async () => {
      const { POST } = await import("@/app/api/chat/route");
      vi.stubGlobal("fetch", osm); // a hospedagem de reserva (OSM) usa o fetch global
      const planner = plannerMock();
      models.planner = planner;
      models.chat = new MockLanguageModelV4({
        doStream: [
          { stream: convertArrayToReadableStream([toolCall("c1", "proposeFrame", {}), { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage }]) },
          says("Pronto."),
        ],
      });
      const res = await POST(post({ messages: [userMsg("queremos ver azulejos antigos")], profile: complete }, "10.0.0.3"));
      await res.text();
      vi.unstubAllGlobals();
      expect(JSON.stringify(planner.doGenerateCalls[0].prompt)).toContain("azulejos antigos");
    });
  });
});
