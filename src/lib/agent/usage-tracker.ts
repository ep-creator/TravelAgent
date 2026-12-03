import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart, LanguageModelV4Usage } from "@ai-sdk/provider";

export type TrackedTokenUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
};

function extractUsage(model: string, usage: LanguageModelV4Usage | undefined): TrackedTokenUsage {
  return {
    model,
    inputTokens: Math.max(0, Math.round(usage?.inputTokens?.total ?? 0)),
    outputTokens: Math.max(0, Math.round(usage?.outputTokens?.total ?? 0)),
    reasoningTokens: Math.max(0, Math.round(usage?.outputTokens?.reasoning ?? 0)),
    cachedTokens: Math.max(0, Math.round(usage?.inputTokens?.cacheRead ?? 0)),
  };
}

/**
 * Envolve um LanguageModelV4 registrando os tokens de cada resposta (geração ou streaming).
 * Erros na gravação nunca quebram a resposta ao usuário.
 */
export function withUsageTracking(model: LanguageModelV4, onUsage: (info: TrackedTokenUsage) => void): LanguageModelV4 {
  const report = (usage: LanguageModelV4Usage | undefined) => {
    try {
      onUsage(extractUsage(model.modelId, usage));
    } catch {}
  };

  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    async doGenerate(options: LanguageModelV4CallOptions) {
      const res = await model.doGenerate(options);
      report(res.usage);
      return res;
    },
    async doStream(options: LanguageModelV4CallOptions) {
      const res = await model.doStream(options);
      const stream = res.stream.pipeThrough(
        new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(chunk, controller) {
            if (chunk.type === "finish") report(chunk.usage);
            controller.enqueue(chunk);
          },
        }),
      );
      return { ...res, stream };
    },
  };
}
