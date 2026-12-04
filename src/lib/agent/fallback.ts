import { RetryError } from "ai";
import type { Locale } from "@/lib/i18n/locale";
import type { LanguageModelV4, LanguageModelV4CallOptions } from "@ai-sdk/provider";

/**
 * Encadeia modelos: se o primeiro recusar a chamada por sobrecarga/limite (429, 5xx, rede),
 * tenta o próximo na hora, sem esperar. Evita o "Failed after 3 attempts" lento quando o
 * Gemini está com "high demand".
 *
 * Só troca de modelo ANTES do streaming começar (doStream lança antes de devolver o stream);
 * um erro no meio da resposta não é repetido para não duplicar texto.
 */

export function isOverloadError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { statusCode?: number; isRetryable?: boolean; name?: string; message?: string };
  if (typeof e.statusCode === "number") return e.statusCode === 408 || e.statusCode === 429 || e.statusCode >= 500;
  if (e.isRetryable) return true;
  return /high demand|overloaded|unavailable|rate limit|quota|timeout|fetch failed|ECONNRESET/i.test(e.message ?? "");
}

/** O AI SDK embrulha o erro final em RetryError; devolve o erro real da última tentativa. */
function unwrapRetry(error: unknown): unknown {
  return RetryError.isInstance(error) ? error.lastError : error;
}

/** Segundos de espera que o Google pede num 429 (retryDelay), ou null se não vier. */
export function retryAfterSeconds(error: unknown): number | null {
  error = unwrapRetry(error);
  if (!error || typeof error !== "object") return null;
  const e = error as { responseBody?: unknown; message?: unknown };
  for (const text of [e.responseBody, e.message]) {
    if (typeof text !== "string") continue;
    const m = text.match(/retryDelay"\s*:\s*"(\d+)s/);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Mensagem para o usuário (em português, ou inglês), a partir de um erro do modelo. */
export function friendlyModelError(error: unknown, locale: Locale = "pt"): string {
  error = unwrapRetry(error);
  const en = locale === "en";
  if ((error as { statusCode?: number } | null)?.statusCode === 429) {
    const s = retryAfterSeconds(error);
    if (en) return `We hit Gemini's free per-minute limit. Try again in ${s ? `about ${s} seconds` : "a minute"}.`;
    return `Chegamos ao limite gratuito do Gemini por minuto. Tente de novo em ${s ? `uns ${s} segundos` : "um minuto"}.`;
  }
  if (isOverloadError(error)) {
    if (en) return "Gemini's models are overloaded right now. Wait a few seconds and try again.";
    return "Os modelos do Gemini estão sobrecarregados agora. Espere alguns segundos e tente de novo.";
  }
  if (en) return "The agent had a problem replying. Try again.";
  return "A agente teve um problema para responder. Tente de novo.";
}

export type FallbackOptions = {
  /** Tempo máximo por tentativa de modelo (exceto o último da cadeia) antes de passar ao próximo. */
  modelTimeoutMs?: number;
};

export function withFallback(
  models: LanguageModelV4[],
  onFallback?: (from: string, to: string, error: unknown) => void,
  opts?: FallbackOptions,
): LanguageModelV4 {
  if (models.length === 0) throw new Error("withFallback: lista de modelos vazia");
  const [first] = models;

  async function attempt<T>(call: (m: LanguageModelV4, signal?: AbortSignal) => PromiseLike<T>, outerSignal?: AbortSignal): Promise<T> {
    let lastError: unknown;
    const timeoutMs = opts?.modelTimeoutMs;
    for (let i = 0; i < models.length; i++) {
      const next = models[i + 1];
      const useTimeout = Boolean(next && timeoutMs && timeoutMs > 0);
      const ctrl = useTimeout ? new AbortController() : undefined;
      const timer = ctrl ? setTimeout(() => ctrl.abort(new DOMException("Model timeout", "TimeoutError")), timeoutMs) : undefined;
      const signal = ctrl ? (outerSignal ? AbortSignal.any([outerSignal, ctrl.signal]) : ctrl.signal) : outerSignal;
      try {
        return await call(models[i], signal);
      } catch (error) {
        lastError = error;
        if (outerSignal?.aborted) throw error;
        if (!next || (!ctrl?.signal.aborted && !isOverloadError(error))) throw error;
        onFallback?.(models[i].modelId, next.modelId, error);
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError;
  }

  return {
    specificationVersion: "v4",
    provider: first.provider,
    modelId: models.map((m) => m.modelId).join(" → "),
    supportedUrls: first.supportedUrls,
    doGenerate: (options: LanguageModelV4CallOptions) =>
      attempt((m, signal) => m.doGenerate(signal ? { ...options, abortSignal: signal } : options), options.abortSignal),
    doStream: (options: LanguageModelV4CallOptions) =>
      attempt((m, signal) => m.doStream(signal ? { ...options, abortSignal: signal } : options), options.abortSignal),
  };
}
