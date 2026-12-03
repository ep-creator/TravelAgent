"use client";

import { useEffect, useRef, useState } from "react";
import type { Place } from "@/lib/tools/places";
import { isMealKind } from "@/lib/trip/meals";
import { SLOTS, SLOT_LABEL, type Item, type Slot } from "@/lib/trip/schema";
import { KIND_LABEL } from "@/lib/trip/view";
import type { PlaceSearchKind } from "@/lib/trip/search-places";
import { PlacePhoto } from "../PlacePhoto";
import { RouteDots } from "../RouteDots";

type StopInput = {
  slot: Slot;
  title: string;
  note: string;
  tip?: string;
  role?: Item["role"];
  place?: Place;
};

const ratingFmt = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const numFmt = new Intl.NumberFormat("pt-BR");

const KIND_TABS: { id: PlaceSearchKind; label: string }[] = [
  { id: "all", label: "Tudo" },
  { id: "attraction", label: "Passeios" },
  { id: "food", label: "Comida & Café" },
];

function formatDist(m: number): string {
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} m`;
  return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

function buildPlaceNote(p: Place): string {
  const rating =
    p.rating !== undefined
      ? `nota ${ratingFmt.format(p.rating)}${p.reviews ? ` (${numFmt.format(p.reviews)})` : ""}`
      : "";
  return [p.cuisine, rating, `a ${formatDist(p.distanceM)}`].filter(Boolean).join(" · ");
}

export function AddStopForm({
  tripId,
  dayN,
  busy,
  onAdd,
  onCancel,
}: {
  tripId: string;
  dayN: number;
  busy: boolean;
  onAdd: (stop: StopInput) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<"search" | "custom">("search");
  const [slot, setSlot] = useState<Slot>("afternoon");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<PlaceSearchKind>("all");
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<Place[]>([]);

  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tip, setTip] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "search") searchRef.current?.focus();
    else titleRef.current?.focus();
  }, [mode]);

  const runSearch = async (qText = query, qKind = kind) => {
    const trimmed = qText.trim();
    if (trimmed.length < 2 || searching) return;
    setSearching(true);
    setSearchError(null);
    setSearched(true);
    try {
      const params = new URLSearchParams({ q: trimmed, day: String(dayN), kind: qKind });
      const res = await fetch(`/api/trips/${tripId}/places?${params}`);
      const body = (await res.json()) as { places?: Place[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Não consegui buscar lugares agora.");
      setResults(body.places ?? []);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : "Não consegui buscar lugares agora.");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      className="option-in mt-4 flex flex-col gap-3.5 rounded-2xl border border-line-strong bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="font-serif text-[22px] leading-none">Nova parada no dia</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-line-strong bg-bg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("search")}
              className={`btn-press min-h-8 rounded-full px-3 ${mode === "search" ? "bg-ink font-semibold text-bg" : "text-ink-2 hover:text-ink"}`}
            >
              Buscar lugar real
            </button>
            <button
              type="button"
              onClick={() => setMode("custom")}
              className={`btn-press min-h-8 rounded-full px-3 ${mode === "custom" ? "bg-ink font-semibold text-bg" : "text-ink-2 hover:text-ink"}`}
            >
              Parada livre
            </button>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="add-slot" className="text-xs text-muted">
              Período
            </label>
            <select
              id="add-slot"
              value={slot}
              onChange={(e) => setSlot(e.target.value as Slot)}
              className="min-h-9 rounded-full border border-line-strong bg-bg px-3 text-base text-ink sm:text-sm"
            >
              {SLOTS.map((s) => (
                <option key={s} value={s} className="bg-surface text-ink">
                  {SLOT_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {mode === "search" ? (
        <div className="flex flex-col gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
            className="flex flex-wrap gap-2"
          >
            <label htmlFor="add-place-search" className="sr-only">
              Buscar lugar real perto da base
            </label>
            <input
              id="add-place-search"
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={80}
              placeholder="Ex.: livraria, ramen, mirante, café especial…"
              className="min-w-0 flex-1 rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
            />
            <button
              type="submit"
              disabled={searching || busy || query.trim().length < 2}
              className="btn-press btn-lift min-h-11 rounded-full bg-accent px-5 text-sm font-semibold text-bg disabled:opacity-50"
            >
              {searching ? "Buscando…" : "Buscar"}
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {KIND_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setKind(t.id);
                    if (query.trim().length >= 2) void runSearch(query, t.id);
                  }}
                  className={`btn-press min-h-8 rounded-full border px-3 text-xs ${
                    kind === t.id ? "border-ink bg-soft font-semibold text-ink" : "border-line-strong text-ink-2 hover:border-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button type="button" onClick={onCancel} className="btn-press min-h-8 rounded-full px-3 text-xs text-muted hover:text-ink">
              Fechar
            </button>
          </div>

          {searching && <RouteDots label="Procurando lugares reais perto da base" />}
          {searchError && (
            <p role="alert" className="rounded-xl border border-warn/40 bg-bg px-3.5 py-2.5 text-sm text-warn">
              {searchError}
            </p>
          )}
          {!searching && searched && !searchError && !results.length && (
            <p className="text-sm text-ink-2">
              Nenhum lugar encontrado para “{query.trim()}”. Tente outro termo ou mude para <button type="button" onClick={() => setMode("custom")} className="underline underline-offset-2 hover:text-ink">Parada livre</button>.
            </p>
          )}
          {!searching && results.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line bg-bg">
              {results.map((p) => {
                const isMeal = isMealKind(p.kind) || p.kind === "nightlife";
                return (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <PlacePhoto src={p.image} alt={p.name} className="h-14 w-16 flex-none rounded-lg bg-soft object-cover" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{p.name}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                          <span>{KIND_LABEL[p.kind]}</span>
                          {p.cuisine && <span>{p.cuisine}</span>}
                          {p.rating !== undefined && (
                            <span className="inline-flex items-center gap-0.5 tabular-nums">
                              {ratingFmt.format(p.rating)}
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5L2.6 9.3l6.5-.9L12 2.5z" />
                              </svg>
                              {p.reviews ? ` (${numFmt.format(p.reviews)})` : ""}
                            </span>
                          )}
                          <span className="tabular-nums">{formatDist(p.distanceM)}</span>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onAdd({
                          slot,
                          title: p.name,
                          note: buildPlaceNote(p),
                          role: isMeal ? "meal" : "secondary",
                          place: p,
                        })
                      }
                      className="btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-xs font-semibold hover:border-ink hover:bg-soft disabled:opacity-50"
                    >
                      Adicionar
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const t = title.trim();
            if (!t || busy) return;
            onAdd({ slot, title: t, note: note.trim(), ...(tip.trim() ? { tip: tip.trim() } : {}) });
          }}
          className="flex flex-col gap-3"
        >
          <div>
            <label htmlFor="add-title" className="sr-only">
              Nome da atividade
            </label>
            <input
              id="add-title"
              ref={titleRef}
              name="title"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Livraria Bertrand, passeio de barco, café da tarde…"
              className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2.5 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-[15px]"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="add-note" className="sr-only">
                Descrição
              </label>
              <input
                id="add-note"
                name="note"
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Por que ir (opcional)…"
                className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="add-tip" className="sr-only">
                Dica prática
              </label>
              <input
                id="add-tip"
                name="tip"
                maxLength={300}
                value={tip}
                onChange={(e) => setTip(e.target.value)}
                placeholder="Dica prática (opcional)…"
                className="w-full rounded-xl border border-line-strong bg-bg px-3.5 py-2 text-base text-ink outline-none placeholder:text-muted focus:border-ink focus:ring-2 focus:ring-accent/30 sm:text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="btn-press min-h-10 rounded-full border border-line-strong px-4 text-sm hover:bg-soft">
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || !title.trim()}
              className="btn-press btn-lift min-h-10 rounded-full bg-ink px-5 text-sm font-semibold text-bg disabled:opacity-50"
            >
              Adicionar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
