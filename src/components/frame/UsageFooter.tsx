"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n/locale";

type UsageView = { used: number; limit: number; left: number };

/** Abaixo disto o rodapé fica âmbar (a cota grátis está acabando). */
const LOW_LEFT = 25;

/** O JSON de /api/usage, ou null se vier num formato inesperado. */
export function parseUsage(json: unknown): UsageView | null {
  if (!json || typeof json !== "object") return null;
  const { used, limit, left } = json as Record<string, unknown>;
  if (typeof used !== "number" || typeof limit !== "number" || typeof left !== "number") return null;
  return { used, limit, left };
}

export function usageText(u: UsageView, locale: Locale = "pt"): { text: string; low: boolean } {
  const label = locale === "en" ? "Google searches this month" : "Buscas Google este mês";
  return { text: `${label}: ${u.used}/${u.limit}`, low: u.left < LOW_LEFT };
}

/**
 * Rodapé discreto do chat com o uso mensal da SerpApi. Busca ao montar e de novo cada vez que uma
 * resposta termina (`status` volta a `ready`). Sem chave (204) ou com erro, não mostra nada.
 */
export function UsageFooter({ status }: { status: string }) {
  const locale = useLocale();
  const [usage, setUsage] = useState<UsageView | null>(null);
  const ready = status === "ready";

  useEffect(() => {
    if (!ready) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/usage", { signal: ctrl.signal, cache: "no-store" });
        const next = res.status === 200 ? parseUsage(await res.json()) : null;
        if (!ctrl.signal.aborted) setUsage(next);
      } catch {
        if (!ctrl.signal.aborted) setUsage(null);
      }
    })();
    return () => ctrl.abort();
  }, [ready]);

  if (!usage) return null;
  const { text, low } = usageText(usage, locale);
  return <p className={`mt-2.5 px-5 text-xs tabular-nums ${low ? "text-warn" : "text-muted"}`}>{text}</p>;
}
