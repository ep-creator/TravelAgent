"use client";

import { useEffect, useRef, useState } from "react";
import { tripVersion, type Trip } from "@/lib/trip/schema";
import { RouteDots } from "../RouteDots";
import { useT } from "@/lib/i18n/client";
import type { WriteLock } from "./SwapPanel";

export type RefineMode = { scope: "day"; day: number; dayTitle: string; initialInstruction?: string } | { scope: "trip" };

export function RefineDrawer({
  trip,
  mode,
  onClose,
  onRefined,
  onConflict,
  busy = false,
  writeLock,
}: {
  trip: Trip;
  mode: RefineMode;
  onClose: () => void;
  onRefined: (trip: Trip, summary: string) => void;
  /** A viagem mudou em outra aba (409): quem abriu a gaveta recarrega e mostra a mensagem. */
  onConflict?: (message: string) => void | Promise<void>;
  /** Outra escrita da viagem em andamento: aplicar fica desligado. */
  busy?: boolean;
  writeLock?: WriteLock;
}) {
  const t = useT();
  const tx = t.refine;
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
    if (writeLock && !writeLock.begin()) return;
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
        body: JSON.stringify({ ...payload, baseVersion: tripVersion(trip) }),
      });
      const body = (await res.json()) as { trip?: Trip; summary?: string; error?: string };
      if (res.status === 409 && onConflict) {
        await onConflict(body.error ?? tx.failed);
        return;
      }
      if (!res.ok || !body.trip) throw new Error(body.error ?? tx.failed);
      onRefined(body.trip, body.summary ?? tx.done);
    } catch (e) {
      setError(e instanceof Error ? e.message : tx.failed);
    } finally {
      setLoading(false);
      writeLock?.end();
    }
  };

  const suggestions = mode.scope === "day" ? tx.daySuggestions : tx.tripSuggestions;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 print:hidden">
      <button type="button" aria-label={tx.close} onClick={() => !loading && onClose()} className="scrim absolute inset-0 bg-ink/25" />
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
              {mode.scope === "day" ? `${t.trip.dayN(mode.day)} · ${mode.dayTitle}` : tx.wholeTrip(trip.days.length)}
            </p>
            <h2 id="refine-title" className="mt-1 font-serif text-[28px] leading-[1.05] sm:text-[34px]">
              {mode.scope === "day" ? tx.dayHeading : tx.tripHeading}
            </h2>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            aria-label={tx.close}
            className="btn-press grid h-11 w-11 flex-none place-items-center rounded-full border border-line-strong hover:bg-soft disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <p className="text-[15px] leading-relaxed text-ink-2">
          {mode.scope === "day"
            ? tx.dayIntro
            : tx.tripIntro}
        </p>

        <div className="flex flex-wrap gap-2 text-[14px]">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading || busy}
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
            {tx.yourRequest}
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
                ? tx.dayPlaceholder
                : tx.tripPlaceholder
            }
            className="w-full resize-none rounded-2xl border border-line-strong bg-bg px-4 py-3 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-muted">{instruction.length}/400</span>
            <button
              type="submit"
              disabled={loading || busy || instruction.trim().length < 2}
              className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 text-sm font-semibold text-bg disabled:opacity-50"
            >
              {loading ? tx.applying : tx.apply}
            </button>
          </div>
        </form>

        {loading && <RouteDots label={tx.working} />}
        {error && (
          <p role="alert" className="rounded-2xl border border-warn/40 bg-bg p-4 text-sm text-warn">
            {error}
          </p>
        )}

        <button type="button" disabled={loading} onClick={onClose} className="mt-auto self-start text-sm text-ink-2 underline underline-offset-4 hover:text-ink disabled:opacity-50">
          {tx.cancel}
        </button>
      </aside>
    </div>
  );
}
