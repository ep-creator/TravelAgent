import { google } from "@ai-sdk/google";
import { withFallback } from "./fallback";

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

function chained(ids: string[]) {
  return withFallback(ids.map((id) => google(id)), (from, to, error) =>
    console.warn(`[agente] ${from} indisponível (${(error as Error)?.message ?? error}); usando ${to}`),
  );
}

/** Modelo da conversa: Pro otimizado para uso de ferramentas, com reservas em Pro e 3.8 Flash. */
export function chatModel() {
  return chained(
    modelChain(process.env.CHAT_MODEL, process.env.CHAT_FALLBACK_MODELS, {
      primary: "gemini-3.1-pro-preview-customtools",
      fallbacks: ["gemini-3.1-pro-preview", "gemini-3.8-flash"],
    }),
  );
}

/** Modelo forte que monta o esqueleto e o roteiro. */
export function plannerModel() {
  return chained(
    modelChain(process.env.PLANNER_MODEL, process.env.PLANNER_FALLBACK_MODELS, {
      primary: "gemini-3.1-pro-preview",
      fallbacks: ["gemini-3.8-flash", "gemini-3.7-flash"],
    }),
  );
}
