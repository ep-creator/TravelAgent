"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { setMapView, type MapFocus } from "@/lib/map/view";
import { readNdjson } from "@/lib/trip/ndjson";
import type { TripSummary } from "@/lib/trip/store";
import { PlacePhoto } from "./PlacePhoto";
import { useLocale, useT } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n/locale";

/** Atalhos. Os que têm lugar fixo fazem o globo girar até lá quando o mouse passa. */
const SUGGESTIONS: Record<Locale, { text: string; peek?: MapFocus }[]> = {
  pt: [
    { text: "Recife", peek: { name: "Recife", latitude: -8.05, longitude: -34.88 } },
    { text: "Quioto no outono", peek: { name: "Quioto", latitude: 35.01, longitude: 135.77 } },
    { text: "Lisboa com calma", peek: { name: "Lisboa", latitude: 38.72, longitude: -9.14 } },
    { text: "Montanha e comida boa" },
  ],
  en: [
    { text: "Recife", peek: { name: "Recife", latitude: -8.05, longitude: -34.88 } },
    { text: "Kyoto in the fall", peek: { name: "Kyoto", latitude: 35.01, longitude: 135.77 } },
    { text: "Lisbon, slowly", peek: { name: "Lisbon", latitude: 38.72, longitude: -9.14 } },
    { text: "Mountains and good food" },
  ],
};

const HEADLINE = "Where to?";
const LEAVE_MS = 260;

export function Hero({ initialTrips }: { initialTrips?: TripSummary[] }) {
  const router = useRouter();
  const locale = useLocale();
  const tx = useT().home;
  const [leaving, setLeaving] = useState(false);
  const [query, setQuery] = useState("");
  const [savedTrips, setSavedTrips] = useState<TripSummary[]>(initialTrips ?? []);
  const [showAllTrips, setShowAllTrips] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setMapView({ mode: "horizon" });
    // /chat cria um rascunho a cada visita: nada de pré-carregar
    let active = true;
    if (initialTrips === undefined) {
      fetch("/api/trips")
        .then((r) => (r.ok ? (r.json() as Promise<{ trips?: TripSummary[] }>) : null))
        .then((data) => {
          if (active && Array.isArray(data?.trips)) setSavedTrips(data.trips);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      clearTimeout(leaveTimer.current);
    };
  }, [initialTrips]);

  /** Busca a lista de novo (títulos e versões atuais). */
  const refreshTrips = async () => {
    const listRes = await fetch("/api/trips");
    if (listRes.ok) {
      const data = (await listRes.json()) as { trips?: TripSummary[] };
      if (Array.isArray(data.trips)) setSavedTrips(data.trips);
    }
  };

  const renameSavedTrip = async (id: string) => {
    const clean = editingTitle.trim();
    if (!clean || busyId) return;
    setBusyId(id);
    try {
      // a versão que a lista mostra: se a viagem mudou em outra aba, o servidor responde 409 e nada muda
      const baseVersion = savedTrips.find((t) => t.id === id)?.version ?? 0;
      const res = await fetch(`/api/trips/${id}/ops`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseVersion, ops: [{ kind: "renameTrip", title: clean }] }),
      });
      let savedVersion: number | undefined;
      if (res.ok && res.body) {
        // a rota /ops responde em NDJSON: o evento `done` traz a viagem salva; `error` (com `conflict`) deixa tudo como estava
        let conflict = false;
        await readNdjson(res.body, (raw) => {
          const e = raw as { type?: string; trip?: { version?: number }; conflict?: boolean };
          if (e.type === "done" && typeof e.trip?.version === "number") savedVersion = e.trip.version;
          if (e.type === "error" && e.conflict === true) conflict = true;
        });
        if (savedVersion !== undefined) {
          const v = savedVersion;
          setSavedTrips((prev) => prev.map((t) => (t.id === id ? { ...t, destination: clean, version: v } : t)));
          setEditingId(null);
        } else if (conflict) {
          await refreshTrips();
        }
      } else if (res.status === 409) {
        // outra aba mexeu na viagem: recarrega a lista (título e versão atuais) e deixa a edição aberta para tentar de novo
        await refreshTrips();
      }
    } finally {
      setBusyId(null);
    }
  };

  const duplicateSavedTrip = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    setConfirmDeleteId(null);
    try {
      const res = await fetch(`/api/trips/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "duplicate" }),
      });
      if (res.ok) {
        const listRes = await fetch("/api/trips");
        if (listRes.ok) {
          const data = (await listRes.json()) as { trips?: TripSummary[] };
          if (Array.isArray(data.trips)) setSavedTrips(data.trips);
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  const deleteSavedTrip = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/trips/${id}`, { method: "DELETE" });
      if (res.ok) {
        setSavedTrips((prev) => prev.filter((t) => t.id !== id));
        setConfirmDeleteId(null);
      }
    } finally {
      setBusyId(null);
    }
  };

  const peek = (p?: MapFocus) => !leaving && setMapView(p ? { mode: "horizon", peek: p } : { mode: "horizon" });

  /** O texto sai, o globo desliza até o painel do chat, e então a página troca. */
  const go = (q: string) => {
    const text = q.trim();
    if (!text || leaving) return;
    setLeaving(true);
    setMapView({ mode: "panel", slot: "chat-map chat-map-mobile", padRight: 380 });
    leaveTimer.current = setTimeout(() => router.push(`/chat?q=${encodeURIComponent(text)}`), LEAVE_MS);
  };

  return (
    <main
      id="main-content"
      data-leaving={leaving || undefined}
      className="hero pointer-events-auto relative z-10 mx-auto w-full max-w-[880px] px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[5vh] text-center sm:px-5 sm:pt-[10vh]"
    >
      <h1 aria-label={HEADLINE} className="font-serif text-[clamp(52px,15vw,168px)] leading-[0.9] tracking-[-0.02em]">
        {HEADLINE.split("").map((ch, i) => (
          <span key={i} aria-hidden="true" className="hero-letter" style={{ "--i": i } as React.CSSProperties}>
            {ch === " " ? " " : ch}
          </span>
        ))}
      </h1>

      <div className="hero-after">
        <p className="mx-auto mt-5 max-w-[34ch] text-pretty text-[17px] leading-relaxed text-ink-2 sm:mt-6 sm:text-[19px]">
          {tx.lead}
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(query);
          }}
          className="mx-auto mt-7 flex max-w-[620px] items-center gap-2 rounded-full border border-line-strong bg-surface p-1.5 pl-4 shadow-[0_1px_0_var(--line)] focus-within:border-ink focus-within:ring-2 focus-within:ring-accent/30 sm:mt-9 sm:pl-6"
        >
          <label htmlFor="q" className="sr-only">
            {tx.whereLabel}
          </label>
          <input
            id="q"
            name="q"
            required
            maxLength={300}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tx.placeholder}
            className="min-w-0 flex-1 bg-transparent py-3 text-base text-ink focus:outline-none placeholder:text-muted sm:text-[17px]"
          />
          <button type="submit" disabled={leaving} className="btn-press btn-lift min-h-12 flex-none rounded-full bg-ink px-5 font-semibold text-bg disabled:opacity-60 sm:px-6">
            {tx.start}
          </button>
        </form>

        <ul className="mt-5 flex flex-wrap justify-center gap-2 text-[15px]" aria-label={tx.suggestions}>
          {SUGGESTIONS[locale].map((s) => (
            <li key={s.text}>
              <button
                type="button"
                onClick={() => go(s.text)}
                onMouseEnter={() => peek(s.peek)}
                onMouseLeave={() => peek()}
                onFocus={() => peek(s.peek)}
                onBlur={() => peek()}
                className="btn-press min-h-11 rounded-full border border-line-strong bg-bg/70 px-4 backdrop-blur-sm hover:border-ink hover:bg-soft"
              >
                {s.text}
              </button>
            </li>
          ))}
        </ul>

        {savedTrips.length > 0 && (
          <section aria-label={tx.yourTrips} className="mx-auto mt-10 max-w-[680px] text-left">
            <div className="mb-3 flex items-center justify-between gap-4">
              <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">{tx.yourTrips}</h2>
              {savedTrips.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllTrips((v) => !v)}
                  className="text-xs font-medium text-ink-2 underline underline-offset-4 hover:text-ink"
                >
                  {showAllTrips ? tx.showLess : tx.showAll(savedTrips.length)}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(showAllTrips ? savedTrips : savedTrips.slice(0, 4)).map((t) => {
                const isEditing = editingId === t.id;
                const isConfirming = confirmDeleteId === t.id;
                const isBusy = busyId === t.id;
                return (
                  <article
                    key={t.id}
                    className="cv-auto flex flex-col justify-between rounded-2xl border border-line-strong bg-surface p-3 shadow-sm transition-colors hover:border-ink"
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void renameSavedTrip(t.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        className="flex flex-col gap-2"
                      >
                        <label htmlFor={`rename-trip-${t.id}`} className="sr-only">
                          {tx.newName}
                        </label>
                        <input
                          id={`rename-trip-${t.id}`}
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          maxLength={80}
                          required
                          autoFocus
                          className="w-full rounded-xl border border-line-strong bg-bg px-3 py-2 text-base font-medium text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 sm:py-1.5 sm:text-sm"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="btn-press min-h-9 rounded-full border border-line-strong px-3 text-xs text-ink-2 hover:bg-soft"
                          >
                            {tx.cancel}
                          </button>
                          <button
                            type="submit"
                            disabled={isBusy || !editingTitle.trim()}
                            className="btn-press min-h-9 rounded-full bg-ink px-3.5 text-xs font-semibold text-bg disabled:opacity-50"
                          >
                            {tx.save}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <Link href={t.stage === "ready" ? `/trip/${t.id}` : `/chat/${t.id}`} className="group flex items-center gap-3.5">
                        <div className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-soft text-muted">
                          {t.coverImage ? (
                            <PlacePhoto src={t.coverImage} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.75">
                              <path d="M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10Z" />
                              <circle cx="12" cy="11" r="2.2" />
                            </svg>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-[15px] text-ink group-hover:text-accent">{t.destination}</p>
                          {t.stage === "ready" ? (
                            <p className="mt-0.5 text-xs tabular-nums text-ink-2">
                              {tx.days(t.daysCount)} · {tx.stops(t.placedStops)}
                            </p>
                          ) : (
                            <p className="mt-0.5">
                              <span className="rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-ink-2">{tx.draft}</span>
                            </p>
                          )}
                          {t.subtitle && <p className="mt-0.5 line-clamp-1 text-xs text-muted">{t.subtitle}</p>}
                        </div>
                      </Link>
                    )}

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-xs">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setEditingId(t.id);
                            setEditingTitle(t.destination);
                          }}
                          className="min-h-9 rounded-md px-2.5 text-ink-2 hover:bg-soft hover:text-ink disabled:opacity-50"
                        >
                          {tx.rename}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void duplicateSavedTrip(t.id)}
                          className="min-h-9 rounded-md px-2.5 text-ink-2 hover:bg-soft hover:text-ink disabled:opacity-50"
                        >
                          {isBusy && !isEditing && !isConfirming ? tx.copying : tx.duplicate}
                        </button>
                      </div>
                      {isConfirming ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void deleteSavedTrip(t.id)}
                            className="min-h-9 rounded-full bg-warn px-3 font-semibold text-bg disabled:opacity-50"
                          >
                            {tx.confirm}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-9 rounded-full border border-line-strong px-2.5 text-ink-2 hover:bg-soft"
                          >
                            {tx.cancel}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(null);
                            setConfirmDeleteId(t.id);
                          }}
                          className="min-h-9 rounded-md px-2.5 text-muted hover:bg-soft hover:text-warn disabled:opacity-50"
                        >
                          {tx.delete}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        <p className="mt-8 text-[13px] text-muted">{tx.credits}</p>
      </div>
    </main>
  );
}
