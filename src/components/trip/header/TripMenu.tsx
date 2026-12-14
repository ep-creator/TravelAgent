"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import type { ShowToast } from "./TripHeader";

/** Duplicar e excluir a viagem: o estado é um só para os botões do computador e o menu do celular. */
export function useTripManage({ tripId, showToast }: { tripId: string; showToast: ShowToast }) {
  const router = useRouter();
  const tx = useT().trip;
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState(false);
  const [managingTrip, setManagingTrip] = useState(false);

  const duplicateTrip = async () => {
    if (managingTrip) return;
    setManagingTrip(true);
    try {
      const res = await fetch(`/api/trips/${tripId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "duplicate" }),
      });
      const body = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !body.id) throw new Error(body.error ?? tx.duplicateFailed);
      router.push(`/trip/${body.id}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.duplicateFailed, { ms: 4000 });
      setManagingTrip(false);
    }
  };

  const deleteTrip = async () => {
    if (managingTrip) return;
    setManagingTrip(true);
    try {
      const res = await fetch(`/api/trips/${tripId}`, { method: "DELETE" });
      if (!res.ok) throw new Error(tx.deleteFailed);
      router.push("/");
    } catch (e) {
      showToast(e instanceof Error ? e.message : tx.deleteFailed, { ms: 4000 });
      setManagingTrip(false);
    }
  };

  return { managingTrip, confirmDeleteTrip, setConfirmDeleteTrip, duplicateTrip, deleteTrip };
}

type MenuProps = {
  manage: ReturnType<typeof useTripManage>;
  /** A viagem tem um link de visualização ativo. */
  shared: boolean;
  shareOpen: boolean;
  onToggleShare: () => void;
  showChat: boolean;
  chatOpen: boolean;
  /** A agente está respondendo: com a gaveta fechada, o botão avisa. */
  agentWorking: boolean;
  onToggleChat: () => void;
};

/** Os botões de quem só lê (link compartilhado). */
export function ReaderMenu({ onShare }: { onShare: () => void }) {
  const tx = useT().trip;
  return (
    <>
      <span className="rounded-full bg-soft px-3 py-1 text-xs font-medium text-ink-2">{tx.readOnly}</span>
      <Link href="/" className="btn-press hidden min-h-10 items-center rounded-full border border-line-strong px-4 hover:bg-soft sm:inline-flex">
        {tx.home}
      </Link>
      <button type="button" onClick={onShare} className="btn-press min-h-10 rounded-full border border-line-strong px-4 hover:bg-soft">
        {tx.share}
      </button>
      <button type="button" onClick={() => window.print()} className="btn-press hidden min-h-10 items-center rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex">
        {tx.pdf}
      </button>
    </>
  );
}

/** Os botões de quem edita, no computador, e o "Opções" que abre o `MobileMenu`. */
export function DesktopMenu({ manage, shared, shareOpen, onToggleShare, showChat, chatOpen, agentWorking, onToggleChat, menuOpen, onToggleMenu }: MenuProps & { menuOpen: boolean; onToggleMenu: () => void }) {
  const t = useT();
  const tx = t.trip;
  const { managingTrip, confirmDeleteTrip, setConfirmDeleteTrip, duplicateTrip, deleteTrip } = manage;
  return (
    <>
      {showChat && (
        <button
          type="button"
          aria-expanded={chatOpen}
          onClick={onToggleChat}
          className={`btn-press hidden min-h-11 items-center rounded-full border px-4 md:inline-flex ${chatOpen ? "border-ink bg-soft" : "border-line-strong hover:bg-soft"}`}
        >
          {tx.chat}
          {agentWorking && !chatOpen && (
            <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-muted" role="status">
              <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
              {t.tripChat.working}
            </span>
          )}
        </button>
      )}
      <button
        type="button"
        disabled={managingTrip}
        onClick={() => void duplicateTrip()}
        className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft disabled:opacity-50 md:inline-flex md:items-center"
      >
        {tx.duplicate}
      </button>
      <button
        type="button"
        aria-expanded={shareOpen}
        onClick={onToggleShare}
        className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex md:items-center"
      >
        {shared ? tx.shared : tx.share}
      </button>
      <button type="button" onClick={() => window.print()} className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 hover:bg-soft md:inline-flex md:items-center">
        {tx.pdf}
      </button>
      {confirmDeleteTrip ? (
        <div className="hidden items-center gap-1.5 md:flex">
          <button
            type="button"
            disabled={managingTrip}
            onClick={() => void deleteTrip()}
            className="btn-press min-h-11 rounded-full bg-danger px-4 text-sm font-semibold text-bg disabled:opacity-50"
          >
            {tx.confirmDelete}
          </button>
          <button
            type="button"
            disabled={managingTrip}
            onClick={() => setConfirmDeleteTrip(false)}
            className="btn-press min-h-11 rounded-full border border-line-strong px-3.5 text-sm hover:bg-soft"
          >
            {tx.cancel}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={managingTrip}
          onClick={() => setConfirmDeleteTrip(true)}
          className="btn-press hidden min-h-11 rounded-full border border-line-strong px-4 text-danger hover:border-danger hover:bg-soft disabled:opacity-50 md:inline-flex md:items-center"
        >
          {tx.deleteTrip}
        </button>
      )}
      <button
        type="button"
        aria-expanded={menuOpen}
        aria-controls="trip-mobile-actions"
        onClick={onToggleMenu}
        className="btn-press min-h-11 rounded-full border border-line-strong px-3.5 text-sm hover:bg-soft md:hidden"
      >
        {menuOpen ? tx.close : tx.options}
      </button>
    </>
  );
}

/** As mesmas ações no celular, na faixa que abre embaixo do topo. */
export function MobileMenu({ manage, shared, shareOpen, onToggleShare, showChat, chatOpen, agentWorking, onToggleChat }: MenuProps) {
  const t = useT();
  const tx = t.trip;
  const { managingTrip, confirmDeleteTrip, setConfirmDeleteTrip, duplicateTrip, deleteTrip } = manage;
  return (
    <div id="trip-mobile-actions" className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 text-sm md:hidden">
      {showChat && (
        <button
          type="button"
          aria-expanded={chatOpen}
          onClick={onToggleChat}
          className="btn-press inline-flex min-h-10 items-center rounded-full border border-line-strong px-3.5 hover:bg-soft"
        >
          {tx.chat}
          {agentWorking && !chatOpen && (
              <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-muted" role="status">
                <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                {t.tripChat.working}
              </span>
            )}
        </button>
      )}
      <button
        type="button"
        disabled={managingTrip}
        onClick={() => void duplicateTrip()}
        className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft disabled:opacity-50"
      >
        {tx.duplicate}
      </button>
      <button
        type="button"
        aria-expanded={shareOpen}
        onClick={onToggleShare}
        className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft"
      >
        {shared ? tx.shared : tx.share}
      </button>
      <button type="button" onClick={() => window.print()} className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 hover:bg-soft">
        {tx.pdf}
      </button>
      {confirmDeleteTrip ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={managingTrip}
            onClick={() => void deleteTrip()}
            className="btn-press min-h-10 rounded-full bg-danger px-3.5 font-semibold text-bg disabled:opacity-50"
          >
            {tx.confirmDelete}
          </button>
          <button
            type="button"
            disabled={managingTrip}
            onClick={() => setConfirmDeleteTrip(false)}
            className="btn-press min-h-10 rounded-full border border-line-strong px-3 hover:bg-soft"
          >
            {tx.cancel}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={managingTrip}
          onClick={() => setConfirmDeleteTrip(true)}
          className="btn-press min-h-10 rounded-full border border-line-strong px-3.5 text-danger hover:border-danger hover:bg-soft disabled:opacity-50"
        >
          {tx.deleteTrip}
        </button>
      )}
    </div>
  );
}
