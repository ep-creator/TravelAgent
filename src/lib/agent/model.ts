import { google } from "@ai-sdk/google";
import { defaultAuthStore } from "../auth/db";
import { withFallback, type FallbackOptions } from "./fallback";
import { withUsageTracking } from "./usage-tracker";

/** Monta a cadeia de ids: variável de ambiente (ou padrão) + reservas, sem repetir o principal. */
export function modelChain(
  primary: string | undefined,
  fallbacks: string | undefined,
  defaults: { primary: string; fallbacks: string[] },
): string[] {
  const main = primary?.trim() || defaults.primary;
  const rest = (fallbacks ?? defaults.fallbacks.join(","))
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== main);
  return [main, ...rest];
}

function chained(ids: string[], userId?: string, fallbackOpts?: FallbackOptions) {
  const models = ids.map((id) => {
    const base = google(id);
    if (!userId) return base;
    return withUsageTracking(base, (info) => {
      try {
        defaultAuthStore().recordTokenUsage({ userId, ...info });
      } catch {}
    });
  });
  return withFallback(
    models,
    (from, to, error) => console.warn(`[agente] ${from} indisponível (${(error as Error)?.message ?? error}); usando ${to}`),
    fallbackOpts,
  );
}

export const PLANNER_MODEL_TIMEOUT_MS = 35_000;

export const CHAT_DEFAULTS = {
  primary: "gemini-4-neon",
  fallbacks: ["gemini-4-carbon", "gemini-4-hydrogen"],
};

export const PLANNER_DEFAULTS = {
  primary: "gemini-4-carbon",
  fallbacks: ["gemini-4-neon", "gemini-4-hydrogen"],
};

/** Modelo da conversa: Gemini 4 Neon (rápido para ferramentas e múltiplos passos), com reservas Carbon e Hydrogen. */
export function chatModel(userId?: string) {
  return chained(modelChain(process.env.CHAT_MODEL, process.env.CHAT_FALLBACK_MODELS, CHAT_DEFAULTS), userId);
}

/** Modelo forte que monta o esqueleto, o roteiro, trocas e refinos: Gemini 4 Carbon, com reservas Neon e Hydrogen. */
export function plannerModel(userId?: string) {
  return chained(modelChain(process.env.PLANNER_MODEL, process.env.PLANNER_FALLBACK_MODELS, PLANNER_DEFAULTS), userId, {
    modelTimeoutMs: PLANNER_MODEL_TIMEOUT_MS,
  });
}
