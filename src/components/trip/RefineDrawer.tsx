"use client";

import { useEffect, useRef, useState } from "react";
import type { Trip } from "@/lib/trip/schema";
import { RouteDots } from "../RouteDots";

const DAY_SUGGESTIONS = [
  "Mais tranquilo",
  "Mais gastronomia e bares",
  "Plano para chuva",
  "Menos caminhada",
  "Mais lugares fora do óbvio",
];

const TRIP_SUGGESTIONS = [
  "Ritmo mais leve no geral",
  "Mais experiências locais e comida",
  "Menos museus, mais rua e mirantes",
  "Mais opções ao pôr do sol e à noite",
];

export type RefineMode = { scope: "day"; day: number; dayTitle: string; initialInstruction?: string } | { scope: "trip" };

export function RefineDrawer({
  trip,
  mode,
  onClose,
  onRefined,
}: {
  trip: Trip;
  mode: RefineMode;
  onClose: () => void;
  onRefined: (trip: Trip, summary: string) => void;
}) {
  const [instruction, setInstruction] = useState(
    mode.scope === "day" && mode.initialInstruction ? mode.initialInstruction : "",
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !asideRef.current) return;
      const focusables = Array.from(
        asideRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || active === first || !asideRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !asideRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (prevFocus && typeof prevFocus.focus === "function") prevFocus.focus();
    };
  }, [onClose, loading]);

  const submit = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 2 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const payload =
        mode.scope === "day"
          ? { scope: "day", day: mode.day, instruction: trimmed }
          : { scope: "trip", instruction: trimmed };
      const res = await fetch(`/api/trips/${trip.id}/refine`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json()) as { trip?: Trip; summary?: string; error?: string };
      if (!res.ok || !body.trip) throw new Error(body.error ?? "Não consegui ajustar o roteiro agora.");
      onRefined(body.trip, body.summary ?? "Roteiro ajustado.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ajustar o roteiro agora.");
    } finally {
      setLoading(false);
    }
  };

  const suggestions = mode.scope === "day" ? DAY_SUGGESTIONS : TRIP_SUGGESTIONS;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 print:hidden">
      <button type="button" aria-label="Fechar" onClick={() => !loading && onClose()} className="scrim absolute inset-0 bg-ink/25" />
      <aside
        ref={asideRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="refine-title"
        className="drawer overscroll-contain absolute bottom-0 right-0 top-0 flex w-full max-w-[520px] flex-col gap-5 overflow-y-auto bg-surface px-5 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:px-8 sm:py-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-muted">
              {mode.scope === "day" ? `Dia ${mode.day} · ${mode.dayTitle}` : `Viagem inteira · ${trip.days.length} dias`}
            </p>
            <h2 id="refine-title" className="mt-1 font-serif text-[28px] leading-[1.05] sm:text-[34px]">
              {mode.scope === "day" ? "Como melhorar este dia?" : "O que ajustar na viagem?"}
            </h2>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            aria-label="Fechar"
            className="btn-press grid h-11 w-11 flex-none place-items-center rounded-full border border-line-strong hover:bg-soft disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <p className="text-[15px] leading-relaxed text-ink-2">
          {mode.scope === "day"
            ? "A agente busca novos lugares reais na região e reorganiza passeios, dicas e refeições deste dia sem repetir o que já está nos outros."
            : "A agente repensa a curadoria dos dias mantendo suas bases e hospedagens aprovadas."}
        </p>

        <div className="flex flex-wrap gap-2 text-[14px]">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => {
                setInstruction(s);
                void submit(s);
              }}
              className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:border-ink hover:bg-soft disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(instruction);
          }}
          className="flex flex-col gap-3"
        >
          <label htmlFor="refine-instruction" className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">
            Seu pedido
          </label>
          <textarea
            id="refine-instruction"
            name="refine-instruction"
            ref={inputRef}
            rows={3}
            maxLength={400}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder={
              mode.scope === "day"
                ? "Ex.: quero um fim de tarde em um bar com vista e menos museus…"
                : "Ex.: troque dias muito parecidos e inclua mais mercados locais…"
            }
            className="w-full resize-none rounded-2xl border border-line-strong bg-bg px-4 py-3 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-muted">{instruction.length}/400</span>
            <button
              type="submit"
              disabled={loading || instruction.trim().length < 2}
              className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 text-sm font-semibold text-bg disabled:opacity-50"
            >
              {loading ? "Ajustando…" : "Aplicar ajuste"}
            </button>
          </div>
        </form>

        {loading && <RouteDots label="Repensando o roteiro com lugares reais" />}
        {error && (
          <p role="alert" className="rounded-2xl border border-warn/40 bg-bg p-4 text-sm text-warn">
            {error}
          </p>
        )}

        <button type="button" disabled={loading} onClick={onClose} className="mt-auto self-start text-sm text-ink-2 underline underline-offset-4 hover:text-ink disabled:opacity-50">
          Cancelar
        </button>
      </aside>
    </div>
  );
}
