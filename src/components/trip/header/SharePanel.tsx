"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import type { Trip } from "@/lib/trip/schema";
import type { ShowToast } from "./TripHeader";

/** O link de visualização da viagem: ligar, desligar e copiar. `onShareToken`: o token novo entra na viagem da tela. */
export function useTripShare({ trip, readOnly, showToast, onShareToken }: { trip: Trip; readOnly: boolean; showToast: ShowToast; onShareToken: (token: string | null) => void }) {
  const tx = useT().trip;
  const [shareBusy, setShareBusy] = useState(false);

  const shareUrl = trip.shareToken
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/trip/${trip.id}?share=${encodeURIComponent(trip.shareToken)}`
    : null;

  const share = async () => {
    const target = shareUrl ?? window.location.href;
    try {
      await navigator.clipboard.writeText(target);
      showToast(shareUrl ? tx.readOnlyCopied : tx.linkCopied);
    } catch {
      showToast(tx.copyAddress(target));
    }
  };

  const toggleShare = async (enabled: boolean) => {
    if (readOnly || shareBusy) return;
    setShareBusy(true);
    try {
      const res = await fetch(`/api/trips/${trip.id}/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const body = (await res.json()) as { shareToken?: string | null; error?: string };
      if (!res.ok) throw new Error(body.error ?? tx.shareFailed);
      onShareToken(body.shareToken ?? null);
      showToast(body.shareToken ? tx.shareOn : tx.shareOff);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.shareFailed, { ms: 4000 });
    } finally {
      setShareBusy(false);
    }
  };

  return { shareUrl, shareBusy, share, toggleShare };
}

/** A faixa de compartilhar, embaixo do topo: estado do link, ligar ou desligar e copiar. */
export function SharePanel({ link, shared, onClose }: { link: ReturnType<typeof useTripShare>; shared: boolean; onClose: () => void }) {
  const tx = useT().trip;
  const { shareUrl, shareBusy, share, toggleShare } = link;
  return (
    <div className="flex flex-col gap-3 border-b border-line bg-surface px-4 py-3.5 text-sm sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">
            {shared ? tx.shareActive : tx.private}
          </p>
          <p className="text-xs text-ink-2">
            {shared
              ? tx.shareActiveHelp
              : tx.privateHelp}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={shareBusy}
            onClick={() => void toggleShare(!shared)}
            className={`btn-press min-h-9 rounded-full px-4 text-xs font-semibold disabled:opacity-50 ${
              shared
                ? "border border-line-strong text-danger hover:border-danger hover:bg-soft"
                : "bg-accent text-bg"
            }`}
          >
            {shared ? tx.disableLink : tx.enableLink}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-full px-3 text-xs text-muted hover:bg-soft hover:text-ink"
          >
            {tx.close}
          </button>
        </div>
      </div>
      {shareUrl && (
        <div className="flex flex-col gap-2 rounded-xl border border-line-strong bg-bg px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 break-all font-mono text-xs text-ink">{shareUrl}</p>
          <button
            type="button"
            onClick={() => void share()}
            className="btn-press min-h-9 shrink-0 rounded-full bg-ink px-4 text-xs font-semibold text-bg"
          >
            {tx.copyLink}
          </button>
        </div>
      )}
    </div>
  );
}
