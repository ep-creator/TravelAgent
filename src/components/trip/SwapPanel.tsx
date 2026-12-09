"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Place } from "@/lib/tools/places";
import { isMealKind } from "@/lib/trip/meals";
import { tripVersion, type Trip } from "@/lib/trip/schema";
import { useLocale, useT } from "@/lib/i18n/client";
import { numberFmt } from "@/lib/i18n/format";
import { kindLabel } from "@/lib/trip/view";
import { getDict } from "@/lib/i18n/dict";
import { localeOrDefault } from "@/lib/i18n/locale";
import { PlacePhoto } from "../PlacePhoto";
import { RouteDots } from "../RouteDots";


type Option = { place: Place; why: string; tip?: string; durationMin?: number };

/** Trava de escrita da viagem (dona: a tela da viagem): `begin` devolve `false` se outra escrita está em andamento. */
export type WriteLock = { begin: () => boolean; end: () => void };

export function SwapPanel({
  trip,
  at,
  onClose,
  onApplied,
  onMakeFree,
  onRemove,
  onConflict,
  busy = false,
  writeLock,
}: {
  trip: Trip;
  at: { day: number; index: number };
  onClose: () => void;
  onApplied: (trip: Trip) => void;
  onMakeFree?: () => void;
  onRemove?: () => void;
  /** A viagem mudou em outra aba (409): quem abriu o painel recarrega e mostra a mensagem. */
  onConflict?: (message: string) => void | Promise<void>;
  /** Outra escrita da viagem em andamento: os botões de aplicar ficam desligados. */
  busy?: boolean;
  writeLock?: WriteLock;
}) {
  const locale = useLocale();
  const t = useT();
  const tx = t.swap;
  const dayObj = trip.days.find((d) => d.n === at.day);
  const item = dayObj?.items[at.index];
  const baseName =
    (dayObj?.base ? trip.frame?.bases.find((b) => b.id === dayObj.base)?.name : undefined) ??
    trip.profile.destination?.name ??
    tx.destination;
  const usedIds = useMemo(
    () => new Set(trip.days.flatMap((d) => d.items.map((it) => it.placeId)).filter((id): id is string => !!id)),
    [trip.days],
  );
  const dayBase = dayObj?.base;
  const catalogPool = useMemo(() => {
    if (!item || item.role === "meal") return [];
    return trip.places
      .filter(
        (p) =>
          !usedIds.has(p.id) &&
          p.id !== item.placeId &&
          !isMealKind(p.kind) &&
          (!dayBase || !p.baseId || p.baseId === dayBase),
      )
      .sort(
        (a, b) =>
          (b.rating ?? 0) * Math.log10((b.reviews ?? 0) + 1) -
          (a.rating ?? 0) * Math.log10((a.reviews ?? 0) + 1),
      )
      .slice(0, 8);
  }, [trip.places, usedIds, item, dayBase]);
  const [request, setRequest] = useState("");
  const [options, setOptions] = useState<Option[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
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
  }, [onClose]);

  const search = async (text: string) => {
    setLoading(true);
    setError(null);
    setOptions(null);
    try {
      const res = await fetch(`/api/trips/${trip.id}/swap`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...at, request: text }),
      });
      const body = (await res.json()) as { options?: Option[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? tx.searchFailed);
      setOptions(body.options ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : tx.searchFailed);
    } finally {
      setLoading(false);
    }
  };

  const apply = async (o: Option) => {
    if (writeLock && !writeLock.begin()) return;
    setApplying(o.place.id);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${trip.id}/swap`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...at,
          baseVersion: tripVersion(trip),
          placeId: o.place.id,
          why: o.why,
          ...(o.tip ? { tip: o.tip } : {}),
          ...(o.durationMin !== undefined ? { durationMin: o.durationMin } : {}),
        }),
      });
      const body = (await res.json()) as Trip & { error?: string };
      if (res.status === 409 && onConflict) {
        await onConflict(body.error ?? tx.swapFailed);
        return;
      }
      if (!res.ok) throw new Error(body.error ?? tx.swapFailed);
      onApplied(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : tx.swapFailed);
      setApplying(null);
    } finally {
      writeLock?.end();
    }
  };

  if (!item) return null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 print:hidden">
      <button type="button" aria-label={tx.close} onClick={onClose} className="scrim absolute inset-0 bg-ink/25" />
      <aside
        ref={asideRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="swap-title"
        className="drawer overscroll-contain absolute bottom-0 right-0 top-0 flex w-full max-w-[520px] flex-col gap-5 overflow-y-auto bg-surface px-5 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:px-8 sm:py-8"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-muted">
              {t.trip.dayN(at.day)}, {t.slots[item.slot].toLowerCase()}: {item.title}
            </p>
            <h2 id="swap-title" className="mt-1 font-serif text-[28px] leading-[1.05] sm:text-[34px]">
              {tx.heading}
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label={tx.close} className="btn-press grid h-11 w-11 flex-none place-items-center rounded-full border border-line-strong hover:bg-soft">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="flex flex-wrap gap-2 text-[15px]">
          {tx.quick.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => {
                setRequest(q);
                void search(q);
              }}
              className="btn-press min-h-11 rounded-full border border-line-strong px-4 hover:border-ink hover:bg-soft"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search(request);
          }}
          className="flex items-center gap-2 rounded-full border border-line-strong bg-bg p-1.5 pl-5 focus-within:border-ink focus-within:ring-2 focus-within:ring-accent/30"
        >
          <label htmlFor="swap-request" className="sr-only">
            {tx.describe}
          </label>
          <input
            id="swap-request"
            name="swap-request"
            ref={inputRef}
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            maxLength={300}
            autoComplete="off"
            placeholder={tx.placeholder}
            className="min-w-0 flex-1 bg-transparent py-2.5 text-base focus:outline-none placeholder:text-muted sm:text-[15px]"
          />
          <button type="submit" disabled={loading} className="btn-press min-h-11 rounded-full bg-ink px-5 font-semibold text-bg disabled:opacity-50">
            {tx.search}
          </button>
        </form>

        {loading && <RouteDots label={tx.searching} />}
        {error && (
          <p role="alert" className="rounded-2xl border border-line-strong p-4 text-sm">
            {error}
          </p>
        )}

        {!options && !loading && catalogPool.length > 0 && (
          <div className="flex flex-col gap-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
              {tx.discovered(baseName)}
            </h3>
            <div className="flex flex-col gap-2">
              {catalogPool.map((p) => (
                <article key={p.id} className="flex items-center justify-between gap-3 rounded-2xl border border-line-strong bg-bg p-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <PlacePhoto src={p.image} alt={p.name} className="h-14 w-16 flex-none rounded-xl bg-soft object-cover" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[15px] text-ink">{p.name}</p>
                      <p className="text-xs tabular-nums text-muted">
                        {kindLabel(p.kind, locale)}
                        {p.rating !== undefined ? ` · ${numberFmt(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(p.rating)}★` : ""}
                        {p.reviews ? ` (${numberFmt(locale).format(p.reviews)})` : ""}
                      </p>
                      {(p.openingHours || p.description) && (
                        <p className="mt-0.5 line-clamp-1 text-xs text-ink-2">{p.openingHours ?? p.description}</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!!applying || busy}
                    onClick={() =>
                      apply({
                        place: p,
                        why: p.description ?? getDict(localeOrDefault(trip.lang)).trip.catalogWhy(kindLabel(p.kind, localeOrDefault(trip.lang)), baseName),
                        ...(p.openingHours ? { tip: getDict(localeOrDefault(trip.lang)).trip.hoursTip(p.openingHours) } : {}),
                      })
                    }
                    className="btn-press min-h-9 flex-none rounded-full border border-line-strong px-3.5 text-xs font-semibold text-ink hover:border-ink hover:bg-soft disabled:opacity-50"
                  >
                    {applying === p.id ? tx.swapping : tx.choose}
                  </button>
                </article>
              ))}
            </div>
          </div>
        )}

        {options && (
          <div className="flex flex-col gap-3" aria-live="polite">
            {options.length === 0 ? (
              <p className="text-ink-2">{tx.noneFound}</p>
            ) : (
              <>
                <p className="text-sm text-muted">{tx.realNearby}</p>
                {options.map((o, i) => (
                  <article
                    key={o.place.id}
                    className="option-in grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 rounded-2xl border border-line-strong bg-bg p-4"
                    style={{ "--i": i } as React.CSSProperties}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <PlacePhoto src={o.place.image} alt={o.place.name} className="h-20 w-24 flex-none rounded-xl bg-soft object-cover" />
                      <div className="min-w-0">
                        <h3 className="font-serif text-[22px] leading-tight">{o.place.name}</h3>
                        <p className="mt-1 text-[15px] text-ink-2">{o.why}</p>
                        {o.tip && <p className="mt-1 text-[13px] text-ink">{t.item.tipPrefix} {o.tip}</p>}
                        <p className="mt-1 text-[13px] text-muted">
                          {kindLabel(o.place.kind, locale)}
                          {o.place.cuisine ? `, ${o.place.cuisine}` : ""}
                          {o.durationMin ? ` · ~${o.durationMin} min` : ""}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!!applying || busy}
                      onClick={() => apply(o)}
                      className="btn-press min-h-11 rounded-full bg-ink px-4 text-sm font-semibold text-bg disabled:opacity-50"
                    >
                      {applying === o.place.id ? tx.swapping : tx.useThis}
                    </button>
                  </article>
                ))}
              </>
            )}
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
          <button type="button" onClick={onClose} className="text-sm text-ink-2 underline underline-offset-4 hover:text-ink">
            {tx.keep(item.title)}
          </button>
          <div className="flex flex-wrap items-center gap-3">
            {onMakeFree && item.placeId && (
              <button type="button" disabled={busy} onClick={onMakeFree} className="btn-press rounded-full border border-line-strong px-3.5 py-1.5 text-xs text-ink-2 hover:border-ink hover:text-ink">
                {tx.makeFree}
              </button>
            )}
            {onRemove && (
              <button type="button" disabled={busy} onClick={onRemove} className="btn-press rounded-full border border-line-strong px-3.5 py-1.5 text-xs text-warn hover:border-warn">
                {tx.removeFromDay}
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
