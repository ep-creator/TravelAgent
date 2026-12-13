"use client";

import { useT } from "@/lib/i18n/client";

export type Tab = "roteiro" | "visao";

/** Roteiro ou visão geral, também pelas setas, Home e End. */
export function TripTabs({ tab, onPick }: { tab: Tab; onPick: (tab: Tab) => void }) {
  const tx = useT().trip;
  return (
    <div role="tablist" aria-label={tx.sections} className="flex gap-6">
      {(
        [
          ["roteiro", tx.itinerary],
          ["visao", tx.overview],
        ] as const
      ).map(([id, label], idx, list) => (
        <button
          key={id}
          id={`tab-${id}`}
          role="tab"
          type="button"
          tabIndex={tab === id ? 0 : -1}
          aria-selected={tab === id}
          aria-controls={`panel-${id}`}
          onClick={() => onPick(id)}
          onKeyDown={(e) => {
            let nextIdx = -1;
            if (e.key === "ArrowRight") nextIdx = (idx + 1) % list.length;
            else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + list.length) % list.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = list.length - 1;
            if (nextIdx >= 0) {
              e.preventDefault();
              const nextId = list[nextIdx][0];
              onPick(nextId);
              document.getElementById(`tab-${nextId}`)?.focus();
            }
          }}
          className={`tab relative min-h-11 pb-3.5 text-[15px] sm:pb-4 ${tab === id ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
