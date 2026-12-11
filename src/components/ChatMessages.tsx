"use client";

import type { ReactNode } from "react";
import { isLogMessage } from "@/lib/chat/log";
import { toolNote } from "@/lib/chat/notes";
import type { AgentUIMessage } from "@/lib/frame/client";
import { useLocale } from "@/lib/i18n/client";
import { Markdown } from "./Markdown";

/** Erros do servidor chegam como texto ou como JSON {"error": "..."}; mostra só a frase. */
export function friendlyError(message: string, fallback: string): string {
  try {
    const parsed = JSON.parse(message) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {}
  return message || fallback;
}

/** Consultas que viram uma linha de nota na conversa. */
const NOTE_TOOLS = new Set(["tool-geocode", "tool-getClimate", "tool-searchPlaces", "tool-suggestDestinations"]);

type Part = AgentUIMessage["parts"][number];

/**
 * As mensagens da conversa com a agente: falas do viajante, texto da agente, notas das consultas e as respostas
 * sugeridas (só na última mensagem, fora de uma resposta em andamento). `renderPart` desenha partes próprias de
 * quem usa (ex.: o cartão do esqueleto); devolver `undefined` cai no desenho comum. `renderMessage` faz o mesmo com a
 * mensagem inteira (ex.: a mensagem da revisão, com cartões). `compact`: tipo menor (gaveta).
 */
export function ChatMessages({
  messages,
  busy,
  onSend,
  compact = false,
  renderPart,
  renderMessage,
}: {
  messages: AgentUIMessage[];
  busy: boolean;
  onSend: (text: string) => void;
  compact?: boolean;
  renderPart?: (part: Part, key: number) => ReactNode | undefined;
  renderMessage?: (message: AgentUIMessage) => ReactNode | undefined;
}) {
  const locale = useLocale();
  const gap = compact ? "gap-4" : "gap-5 sm:gap-6";
  const userText = compact ? "text-[15px] leading-relaxed" : "text-[15px] leading-relaxed sm:max-w-[82%] sm:px-[18px] sm:py-3 sm:text-[16px]";
  const agentText = compact ? "text-[17px] leading-[1.45]" : "text-[18px] leading-[1.45] sm:text-[21px]";
  return (
    <div aria-live="polite" className={`flex flex-col ${gap}`}>
      {messages.map((m, mi) => {
        const own = renderMessage?.(m);
        if (own !== undefined) return own;
        return m.role === "user" && isLogMessage(m) ? (
          // mudança feita pelos botões da tela: um registro discreto no meio da conversa, não uma fala do viajante
          <p key={m.id} className="msg-in max-w-[92%] self-center text-balance text-center text-[13px] leading-snug text-muted">
            {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
          </p>
        ) : m.role === "user" ? (
          <div key={m.id} className={`msg-in max-w-[88%] self-end whitespace-pre-wrap rounded-[18px] rounded-br-md bg-soft px-4 py-2.5 ${userText}`}>
            {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
          </div>
        ) : (
          <div key={m.id} className="msg-in flex max-w-[96%] flex-col gap-3">
            {m.parts.map((p, i) => {
              const own = renderPart?.(p, i);
              if (own !== undefined) return own;
              if (p.type === "text") {
                return p.text ? (
                  <div key={i} className={`font-serif text-ink ${agentText}`}>
                    <Markdown text={p.text} />
                  </div>
                ) : null;
              }
              if (NOTE_TOOLS.has(p.type) && "state" in p && p.state === "output-available") {
                const note = toolNote(p.type.slice(5), p.output, locale);
                if (!note) return null;
                return (
                  <p key={i} className="note flex items-start gap-2 text-[13px] leading-snug text-muted">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="mt-px flex-none" aria-hidden="true">
                      <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
                      <circle cx="12" cy="9.5" r="2.4" />
                    </svg>
                    <span>{note}</span>
                  </p>
                );
              }
              if (p.type === "tool-suggestReplies" && p.state === "output-available" && p.output.options.length > 0 && mi === messages.length - 1 && !busy) {
                return (
                  <div key={i} className={`chips-in flex flex-wrap gap-2 pt-1 ${compact ? "text-[14px]" : "text-[15px]"}`}>
                    {p.output.options.map((o) => (
                      <button
                        key={o}
                        type="button"
                        onClick={() => onSend(o)}
                        className={`btn-press rounded-full border border-line-strong hover:border-ink hover:bg-soft ${compact ? "min-h-10 px-3.5" : "min-h-11 px-4"}`}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                );
              }
              return null;
            })}
          </div>
        );
      })}
    </div>
  );
}
