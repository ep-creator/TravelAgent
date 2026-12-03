import { describe, expect, it, vi } from "vitest";
import { APICallError, RetryError, streamText } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { friendlyModelError, isOverloadError, retryAfterSeconds, withFallback } from "./fallback";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const okModel = (id: string, text: string) =>
  new MockLanguageModelV4({
    modelId: id,
    doStream: {
      stream: convertArrayToReadableStream([
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: text },
        { type: "text-end", id: "t" },
        { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
      ]),
    },
  });

const failingModel = (id: string, statusCode: number) =>
  new MockLanguageModelV4({
    modelId: id,
    doStream: async () => {
      throw new APICallError({
        message: statusCode === 503 ? "This model is currently experiencing high demand." : "Bad request",
        url: "https://example.test",
        requestBodyValues: {},
        statusCode,
        isRetryable: statusCode >= 500,
      });
    },
  });

describe("withFallback", () => {
  it("usa o próximo modelo quando o primeiro está sobrecarregado (503)", async () => {
    const onFallback = vi.fn();
    const model = withFallback([failingModel("a", 503), okModel("b", "oi do b")], onFallback);
    const r = streamText({ model, prompt: "oi", maxRetries: 0 });
    expect(await r.text).toBe("oi do b");
    expect(onFallback).toHaveBeenCalledWith("a", "b", expect.anything());
  });

  it("não troca de modelo em erro do pedido (400)", async () => {
    const second = okModel("b", "não deveria");
    const model = withFallback([failingModel("a", 400), second]);
    const r = streamText({ model, prompt: "oi", maxRetries: 0, onError: () => {} });
    await expect(r.text).rejects.toThrow();
    expect(second.doStreamCalls).toHaveLength(0);
  });
});

describe("isOverloadError", () => {
  it("reconhece sobrecarga e limites", () => {
    expect(isOverloadError({ statusCode: 503 })).toBe(true);
    expect(isOverloadError({ statusCode: 429 })).toBe(true);
    expect(isOverloadError({ statusCode: 400 })).toBe(false);
    expect(isOverloadError(new Error("Failed after 3 attempts. Last error: high demand"))).toBe(true);
    expect(isOverloadError(new Error("schema inválido"))).toBe(false);
  });
});

describe("limite do Gemini", () => {
  it("lê o tempo de espera do 429 do Google", () =>
    expect(retryAfterSeconds({ statusCode: 429, responseBody: '{"error":{"details":[{"retryDelay":"23s"}]}}' })).toBe(23));
  it("mensagem de limite com segundos", () =>
    expect(friendlyModelError({ statusCode: 429, responseBody: '"retryDelay": "7s"' })).toBe(
      "Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em uns 7 segundos."));
  it("mensagem de limite sem segundos", () =>
    expect(friendlyModelError({ statusCode: 429 })).toBe("Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em um minuto."));
  it("sobrecarga e erro genérico", () => {
    expect(friendlyModelError({ statusCode: 503 })).toBe("Os modelos do Gemini estão sobrecarregados agora. Espere alguns segundos e tente de novo.");
    expect(friendlyModelError(new Error("x"))).toBe("A agente teve um problema para responder. Tente de novo.");
  });
});

describe("RetryError do AI SDK", () => {
  const retry429 = () =>
    new RetryError({
      message: "Failed after 2 attempts",
      reason: "maxRetriesExceeded",
      errors: [
        new APICallError({
          message: "quota",
          url: "https://x",
          requestBodyValues: {},
          statusCode: 429,
          responseBody: '{"error":{"details":[{"retryDelay":"12s"}]}}',
          isRetryable: true,
        }),
      ],
    });
  it("lê o tempo de espera dentro do RetryError", () => expect(retryAfterSeconds(retry429())).toBe(12));
  it("mostra a mensagem de limite quando o 429 vem embrulhado", () =>
    expect(friendlyModelError(retry429())).toBe(
      "Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em uns 12 segundos."));
});
