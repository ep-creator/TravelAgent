"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Base } from "@/lib/frame/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { ratingFmt } from "@/lib/i18n/format";
import { chosenOf } from "@/lib/trip/display/dayview";
import type { TripOp } from "@/lib/trip/engine/ops";
import { parkingStateOf, type ParkingState } from "@/lib/trip/rules/parking";
import type { Trip } from "@/lib/trip/schema";
import { Price } from "./Price";

type Stay = Base["areas"][number]["stays"][number];

/** Aviso ao terminar: texto pronto ou lido da viagem nova (ex.: o nome do hotel que o servidor achou). */
export type DoneMsg = string | ((next: Trip) => string);
/** Roda uma operação pela trava de escrita da viagem; `key` marca o controle que mostra "trabalhando". */
export type RunOp = (op: TripOp, done: DoneMsg, opts?: { long?: boolean; key?: string }) => Promise<boolean>;

export const chooseCls =
  "btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-[13px] font-semibold hover:border-ink hover:bg-soft disabled:opacity-50";
export const chosenCls = "flex-none rounded-full bg-soft px-3 py-1 text-[12px] text-ink-2";

/** Quantos resultados da busca pelo nome aparecem. */
const SEARCH_SHOW = 5;

/** Selo do estacionamento do hotel (só em base com carro): com estacionamento, neutro; sem ou não confirmado, aviso. */
export function ParkingBadge({ state }: { state: ParkingState | "unknown" }) {
  const tx = useT().logistics;
  const ok = state === "onsite" || state === "nearby";
  return (
    <span className={`ml-2 inline-block rounded-full border px-2 py-px align-[1px] text-[11px] font-medium ${ok ? "border-line-strong text-ink-2" : "border-warn/40 text-warn"}`}>
      {tx.parking[state]}
    </span>
  );
}

/** Nome, nota, diária e (com carro na base) o estado do estacionamento de um hotel. */
function StayFacts({ stay, currency, withCar }: { stay: Stay; currency: string; withCar: boolean }) {
  const locale = useLocale();
  const tf = useT().frame;
  const parking = withCar ? (parkingStateOf(stay) ?? "unknown") : undefined;
  return (
    <div className="min-w-0">
      <p className="font-medium leading-snug">
        {stay.name}
        {stay.rating !== undefined && (
          <span className="ml-1.5 font-normal tabular-nums text-muted">
            {ratingFmt(locale).format(stay.rating)}
            <span aria-hidden="true"> ★</span>
          </span>
        )}
      </p>
      <p className="text-[13px] text-ink-2">
        {stay.nightly && <Price range={stay.nightly} currency={currency} source={stay.source} suffix={tf.perNight} />}
        {parking && <ParkingBadge state={parking} />}
      </p>
    </div>
  );
}

/**
 * Controles de hospedagem de uma base: bairro, hotel do bairro escolhido e busca de hotel pelo nome para fixar.
 * Só aparecem para quem edita; `locked` desliga tudo enquanto outra escrita roda.
 */
export function LodgingControls({
  tripId,
  base,
  currency,
  withCar,
  locked,
  pending,
  run,
}: {
  tripId: string;
  base: Base;
  currency: string;
  withCar: boolean;
  locked: boolean;
  pending: string | null;
  run: RunOp;
}) {
  const tx = useT().logistics;
  const ids = useId();
  const { area } = chosenOf(base);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Stay[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchAbort = useRef<AbortController | null>(null);
  useEffect(() => () => searchAbort.current?.abort(), []);

  const search = async () => {
    const q = query.trim();
    if (q.length < 2 || searching) return;
    searchAbort.current?.abort();
    const ctrl = new AbortController();
    searchAbort.current = ctrl;
    setSearching(true);
    setSearchError(null);
    try {
      const params = new URLSearchParams({ base: base.id, q });
      const res = await fetch(`/api/trips/${tripId}/hotels?${params}`, { cache: "no-store", signal: ctrl.signal });
      const body = (await res.json().catch(() => ({}))) as { stays?: Stay[]; error?: string };
      if (!res.ok || !body.stays) throw new Error(body.error ?? tx.searchFailed);
      setResults(body.stays.slice(0, SEARCH_SHOW));
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setResults(null);
      setSearchError(e instanceof Error ? e.message : tx.searchFailed);
    } finally {
      if (searchAbort.current === ctrl) setSearching(false);
    }
  };

  const pinKey = `pin:${base.id}`;
  const areaKey = `area:${base.id}`;
  const pin = async (name: string) => {
    const ok = await run(
      { kind: "pinHotel", base: base.id, name },
      (next) => tx.done.hotel(chosenOf(next.frame?.bases.find((b) => b.id === base.id) ?? base).stay?.name ?? name),
      { long: true, key: pinKey },
    );
    if (ok) {
      setResults(null);
      setQuery("");
    }
  };

  return (
    <details className="group mt-2 print:hidden">
      <summary className="btn-press inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-full px-1 text-sm font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {tx.change}
      </summary>

      <div className="mt-2 flex flex-col gap-4 rounded-xl border border-line px-3.5 py-3">
        {base.areas.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`${ids}-area`} className="text-sm text-muted">
              {tx.area}
            </label>
            <select
              id={`${ids}-area`}
              value={base.chosenArea}
              disabled={locked}
              onChange={(e) => {
                const i = Number(e.target.value);
                const name = base.areas[i]?.name ?? "";
                void run({ kind: "setArea", base: base.id, area: i }, tx.done.area(name), { long: true, key: areaKey });
              }}
              className="min-h-9 min-w-0 rounded-full border border-line-strong bg-surface px-3 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
            >
              {base.areas.map((a, i) => (
                <option key={`${a.name}-${i}`} value={i}>
                  {a.name}
                </option>
              ))}
            </select>
            {pending === areaKey && <span className="text-xs text-muted">{tx.working}</span>}
          </div>
        )}

        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{tx.stays}</p>
          {area && area.stays.length > 0 ? (
            <ul className="flex flex-col">
              {area.stays.map((s, si) => (
                <li key={`${s.name}-${si}`} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0">
                  <StayFacts stay={s} currency={currency} withCar={withCar} />
                  {base.chosenStay === si ? (
                    <span className={chosenCls}>{tx.chosen}</span>
                  ) : (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => void run({ kind: "setHotel", base: base.id, area: base.chosenArea, stay: si }, tx.done.hotel(s.name))}
                      aria-label={`${tx.choose}: ${s.name}`}
                      className={chooseCls}
                    >
                      {tx.choose}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{tx.noStays}</p>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <label htmlFor={`${ids}-q`} className="sr-only">
            {tx.searchLabel}
          </label>
          <input
            id={`${ids}-q`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={120}
            placeholder={tx.searchPlaceholder}
            className="min-h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-surface px-4 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          <button
            type="submit"
            disabled={searching || query.trim().length < 2}
            className="btn-press min-h-10 flex-none rounded-full bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50"
          >
            {searching ? tx.working : tx.search}
          </button>
        </form>
        <div aria-live="polite" className="empty:hidden">
          {searchError && <p className="text-sm text-warn">{searchError}</p>}
          {results && results.length === 0 && <p className="text-sm text-muted">{tx.searchEmpty}</p>}
          {results && results.length > 0 && (
            <ul className="flex flex-col">
              {results.map((s, i) => (
                <li key={`${s.name}-${i}`} className="flex items-center justify-between gap-3 border-b border-line py-2 text-sm last:border-b-0">
                  <StayFacts stay={s} currency={currency} withCar={withCar} />
                  <button type="button" disabled={locked} onClick={() => void pin(s.name)} aria-label={`${tx.pin}: ${s.name}`} className={chooseCls}>
                    {tx.pin}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {pending === pinKey && <p className="mt-1 text-xs text-muted">{tx.working}</p>}
        </div>
      </div>
    </details>
  );
}
