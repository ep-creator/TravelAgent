import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { generateText, streamText } from "ai";
import { withUsageTracking, type TrackedTokenUsage } from "./usage-tracker";

const usage = {
  inputTokens: { total: 420, noCache: 320, cacheRead: 100, cacheWrite: 0 },
  outputTokens: { total: 180, text: 130, reasoning: 50 },
};

describe("withUsageTracking", () => {
  it("registra tokens no modo generate sem alterar a resposta", async () => {
    const base = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "olá" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
    const captured: TrackedTokenUsage[] = [];
    const tracked = withUsageTracking(base, (info) => captured.push(info));

    const res = await generateText({ model: tracked, prompt: "oi" });
    expect(res.text).toBe("olá");
    expect(captured).toEqual([
      {
        model: base.modelId,
        inputTokens: 420,
        outputTokens: 180,
        reasoningTokens: 50,
        cachedTokens: 100,
      },
    ]);
  });

  it("registra tokens no modo stream ao receber finish e ignora erro de telemetria", async () => {
    const base = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: "text-start", id: "1" });
            c.enqueue({ type: "text-delta", id: "1", delta: "tudo bem" });
            c.enqueue({ type: "text-end", id: "1" });
            c.enqueue({ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage });
            c.close();
          },
        }),
      }),
    });
    const onUsage = vi.fn(() => {
      throw new Error("falha simulada");
    });
    const tracked = withUsageTracking(base, onUsage);

    const res = streamText({ model: tracked, prompt: "oi" });
    expect(await res.text).toBe("tudo bem");
    expect(onUsage).toHaveBeenCalledWith({
      model: base.modelId,
      inputTokens: 420,
      outputTokens: 180,
      reasoningTokens: 50,
      cachedTokens: 100,
    });
  });
});
