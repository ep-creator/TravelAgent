"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { setMapView, type MapFocus } from "@/lib/map/view";
import type { TripSummary } from "@/lib/trip/store";
import { PlacePhoto } from "./PlacePhoto";

/** Atalhos. Os que têm lugar fixo fazem o globo girar até lá quando o mouse passa. */
const SUGGESTIONS: { text: string; peek?: MapFocus }[] = [
  { text: "Recife", peek: { name: "Recife", latitude: -8.05, longitude: -34.88 } },
  { text: "Quioto no outono", peek: { name: "Quioto", latitude: 35.01, longitude: 135.77 } },
  { text: "Lisboa com calma", peek: { name: "Lisboa", latitude: 38.72, longitude: -9.14 } },
  { text: "Montanha e comida boa" },
];

const HEADLINE = "Where to?";
const LEAVE_MS = 260;

export function Hero() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [query, setQuery] = useState("");
  const [savedTrips, setSavedTrips] = useState<TripSummary[]>([]);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    setMapView({ mode: "horizon" });
    router.prefetch("/chat");
    let active = true;
    fetch("/api/trips")
      .then((r) => (r.ok ? (r.json() as Promise<{ trips?: TripSummary[] }>) : null))
      .then((data) => {
        if (active && Array.isArray(data?.trips)) setSavedTrips(data.trips);
      })
      .catch(() => {});
    return () => {
      active = false;
      clearTimeout(leaveTimer.current);
    };
  }, [router]);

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
      className="hero pointer-events-auto relative z-10 mx-auto w-full max-w-[880px] px-5 pt-[10vh] text-center"
    >
      <h1 aria-label={HEADLINE} className="font-serif text-[clamp(72px,13vw,168px)] leading-[0.9] tracking-[-0.02em]">
        {HEADLINE.split("").map((ch, i) => (
          <span key={i} aria-hidden="true" className="hero-letter" style={{ "--i": i } as React.CSSProperties}>
            {ch === " " ? " " : ch}
          </span>
        ))}
      </h1>

      <div className="hero-after">
        <p className="mx-auto mt-6 max-w-[34ch] text-pretty text-[19px] leading-relaxed text-ink-2">
          Diga um lugar ou só o que você quer sentir na viagem. O resto a gente descobre conversando.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(query);
          }}
          className="mx-auto mt-9 flex max-w-[620px] items-center gap-2 rounded-full border border-line-strong bg-surface p-1.5 pl-6 shadow-[0_1px_0_var(--line)] focus-within:border-ink focus-within:ring-2 focus-within:ring-accent/30"
        >
          <label htmlFor="q" className="sr-only">
            Para onde você quer ir?
          </label>
          <input
            id="q"
            name="q"
            required
            maxLength={300}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Lisboa, Japão em abril, praia sem muvuca…"
            className="min-w-0 flex-1 bg-transparent py-3 text-[17px] text-ink focus:outline-none placeholder:text-muted"
          />
          <button type="submit" disabled={leaving} className="btn-press btn-lift min-h-12 rounded-full bg-ink px-6 font-semibold text-bg disabled:opacity-60">
            Começar
          </button>
        </form>

        <ul className="mt-5 flex flex-wrap justify-center gap-2 text-[15px]" aria-label="Sugestões">
          {SUGGESTIONS.map((s) => (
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
          <section aria-label="Suas viagens" className="mx-auto mt-10 max-w-[680px] text-left">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Suas viagens</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {savedTrips.slice(0, 4).map((t) => (
                <Link
                  key={t.id}
                  href={`/trip/${t.id}`}
                  className="btn-press group flex items-center gap-3.5 rounded-2xl border border-line-strong bg-surface p-3 shadow-sm transition-colors hover:border-ink hover:bg-soft"
                >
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
                    <p className="mt-0.5 text-xs tabular-nums text-ink-2">
                      {t.daysCount} {t.daysCount === 1 ? "dia" : "dias"} · {t.placedStops}{" "}
                      {t.placedStops === 1 ? "parada" : "paradas"}
                    </p>
                    <p className="mt-0.5 line-clamp-1 text-xs text-muted">{t.subtitle}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        <p className="mt-8 text-[13px] text-muted">Lugares do Google Maps e OpenStreetMap, clima do Open-Meteo. Preços são estimativas.</p>
      </div>
    </main>
  );
}
