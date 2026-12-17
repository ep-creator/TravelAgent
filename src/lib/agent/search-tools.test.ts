import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import { APICallError } from "@ai-sdk/provider";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { cleanupTripCtxs, tripCtx } from "./__fixtures__/trip";
import { runAgent } from "./run";
import { buildTools } from "./tools";
import { emptyProfile } from "@/lib/profile";
import { resetServerHealth } from "@/lib/tools/places";

const ctx = { toolCallId: "t", messages: [] } as never;
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const options = [
  { name: "Gramado", country: "Brasil", why: "Serra fria." },
  { name: "Bariloche", country: "Argentina", why: "Lagos e montanhas." },
];
const FAILED = { ok: false, error: "Não consegui pensar em destinos agora." };

const answering = () =>
  new MockLanguageModelV4({
    doGenerate: { content: [{ type: "text", text: JSON.stringify({ options }) }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] },
  });

/** Uma planejadora que só termina quando o sinal aborta; `started` resolve quando ela é chamada. */
function pendingPlanner() {
  let onStart!: () => void;
  const started = new Promise<void>((resolve) => (onStart = resolve));
  const planner = new MockLanguageModelV4({
    doGenerate: ({ abortSignal }) => {
      onStart();
      // sem sinal ficaria presa para sempre: falha na hora, para o teste dizer o motivo
      if (!abortSignal) return Promise.reject(new Error("a planejadora não recebeu o sinal"));
      return new Promise((_, reject) => abortSignal.addEventListener("abort", () => reject(abortSignal.reason), { once: true }));
    },
  });
  return { planner, started };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
afterAll(cleanupTripCtxs);

describe("suggestDestinations e o Parar", () => {
  it("cancelar no meio termina a chamada da IA, sem nova tentativa, registro de erro nem aviso", async () => {
    const ac = new AbortController();
    const { planner, started } = pendingPlanner();
    const tools = buildTools(await tripCtx(emptyProfile()), fetch, new Date(), { planner, signal: ac.signal });
    const out = Promise.resolve(tools.suggestDestinations.execute!({ wish: "praia" }, ctx));
    const settled = out.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await started;
    ac.abort();

    expect(await settled).toEqual({ error: ac.signal.reason });
    expect(planner.doGenerateCalls).toHaveLength(1);
    expect(logged).not.toHaveBeenCalled();
  });

  it("cancelar depois de uma falha passageira não faz a segunda tentativa", async () => {
    const ac = new AbortController();
    const planner = new MockLanguageModelV4({
      doGenerate: async () => {
        ac.abort();
        throw new APICallError({ message: "sobrecarga", url: "https://ia.test", requestBodyValues: {}, statusCode: 503, isRetryable: true });
      },
    });
    const tools = buildTools(await tripCtx(emptyProfile()), fetch, new Date(), { planner, signal: ac.signal });

    await expect(tools.suggestDestinations.execute!({ wish: "praia" }, ctx)).rejects.toThrow();
    expect(planner.doGenerateCalls).toHaveLength(1);
    expect(logged).not.toHaveBeenCalled();
  });

  it("na conversa, Parar encerra a resposta sem guardar o aviso de que a sugestão falhou", async () => {
    const ac = new AbortController();
    const { planner, started } = pendingPlanner();
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: "tool-call", toolCallId: "c1", toolName: "suggestDestinations", input: JSON.stringify({ wish: "praia" }) },
          { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
        ]),
      },
    });
    const message: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Quero praia" }] };
    const result = await runAgent({ model, planner, messages: [message], ...(await tripCtx(emptyProfile())), signal: ac.signal });

    const onError = vi.fn(() => "falhou");
    let saved: UIMessage | undefined;
    const response = result.toUIMessageStreamResponse({
      originalMessages: [message],
      onError,
      onEnd: ({ responseMessage }) => {
        saved = responseMessage;
      },
    });
    const body = response.text();
    await started;
    ac.abort();
    await body;

    expect(planner.doGenerateCalls[0].abortSignal?.aborted).toBe(true);
    expect(saved?.parts.filter((p) => p.type === "tool-suggestDestinations")).toMatchObject([{ state: "input-available" }]);
    expect(onError).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it("falha de verdade continua avisando e registrando, mesmo com o sinal presente", async () => {
    const planner = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("a IA caiu");
      },
    });
    const tools = buildTools(await tripCtx(emptyProfile()), fetch, new Date(), { planner, signal: new AbortController().signal });

    expect(await tools.suggestDestinations.execute!({ wish: "praia" }, ctx)).toEqual(FAILED);
    expect(logged).toHaveBeenCalledOnce();
  });

  it("sem sinal continua sugerindo", async () => {
    const tools = buildTools(await tripCtx(emptyProfile()), fetch, new Date(), { planner: answering() });
    expect(await tools.suggestDestinations.execute!({ wish: "praia" }, ctx)).toEqual({ ok: true, options });
  });
});

describe("searchPlaces e o Parar", () => {
  beforeEach(() => resetServerHealth());

  it("cancelar no meio interrompe a busca e não tenta outro servidor", async () => {
    const ac = new AbortController();
    const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => {
      ac.abort();
      return init?.signal?.aborted ? Promise.reject(init.signal.reason) : Promise.resolve(Response.json({ elements: [] }));
    });
    const tools = buildTools(await tripCtx(emptyProfile()), fetchImpl as unknown as typeof fetch, new Date(), { signal: ac.signal });

    const out = await tools.searchPlaces.execute!({ latitude: 38.7, longitude: -9.1, kinds: ["museum"], radiusM: 2000, limit: 5 }, ctx);
    expect(out).toMatchObject({ ok: false });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe("geocode, getClimate e o Parar", () => {
  const cases = [
    ["geocode", { query: "Recife" }],
    ["getClimate", { latitude: -8, longitude: -34.9, month: 1 }],
  ] as const;

  it.each(cases)("na conversa, Parar interrompe o pedido do %s sem guardar falha", async (toolName, input) => {
    const ac = new AbortController();
    let onStart!: () => void;
    const started = new Promise<void>((resolve) => (onStart = resolve));
    let seen: AbortSignal | null | undefined;
    const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => {
      seen = init?.signal;
      onStart();
      return new Promise<Response>((_, reject) => seen?.addEventListener("abort", () => reject(seen?.reason), { once: true }));
    });
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: "tool-call", toolCallId: "c1", toolName, input: JSON.stringify(input) },
          { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
        ]),
      },
    });
    const message: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Oi" }] };
    const result = await runAgent({
      model,
      messages: [message],
      ...(await tripCtx(emptyProfile())),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      signal: ac.signal,
    });

    const onError = vi.fn(() => "falhou");
    let saved: UIMessage | undefined;
    const response = result.toUIMessageStreamResponse({
      originalMessages: [message],
      onError,
      onEnd: ({ responseMessage }) => {
        saved = responseMessage;
      },
    });
    const body = response.text();
    await started;
    ac.abort();
    // na hora, e não quando vence o limite de tempo da busca
    expect(seen?.aborted).toBe(true);
    await body;

    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(saved?.parts.filter((p) => p.type === `tool-${toolName}`)).toMatchObject([{ state: "input-available" }]);
    expect(onError).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });
});
