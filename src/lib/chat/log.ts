import type { UIMessage } from "ai";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";

/**
 * Linha de registro da conversa: o que o viajante mudou pelos botões da tela. Puro e sem módulos de servidor
 * (a gaveta, no cliente, também reconhece essas linhas). Fica como mensagem `user` com `metadata.log = true`.
 */
const PREFIX: Record<Locale, string> = { pt: "(Mudança feita na tela)", en: "(Change made on screen)" };
const REVIEW_PREFIX: Record<Locale, string> = { pt: "(Correção automática da revisão)", en: "(Automatic review fix)" };
const UNDONE: Record<Locale, string> = { pt: "desfeito", en: "undone" };

/** O texto da linha: `(Mudança feita na tela) <rótulos>`; um desfazer vira `desfeito: <rótulo>`. */
export function logLineText(lang: unknown, o: { labels: string[] } | { undone: string } | { review: string[] }): string {
  const l = localeOrDefault(lang);
  if ("review" in o) return `${REVIEW_PREFIX[l]} ${o.review.join(" ")}`.trim();
  if ("undone" in o) return `${PREFIX[l]} ${UNDONE[l]}${o.undone ? `: ${o.undone}` : ""}`;
  return `${PREFIX[l]} ${o.labels.join(" ")}`.trim();
}

/** A mensagem de registro, pronta para o chat store. */
export function logMessage(id: string, text: string): UIMessage {
  return { id, role: "user", parts: [{ type: "text", text }], metadata: { log: true } };
}

/** Linha de registro (e não fala do viajante)? Aceita qualquer mensagem, inclusive as tipadas sem metadados. */
export function isLogMessage(m: { metadata?: unknown }): boolean {
  const meta = m.metadata;
  return !!meta && typeof meta === "object" && (meta as { log?: unknown }).log === true;
}
