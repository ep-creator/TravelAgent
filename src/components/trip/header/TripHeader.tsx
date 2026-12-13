"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { useT } from "@/lib/i18n/client";
import type { Trip } from "@/lib/trip/schema";
import { SiteHeader } from "../../SiteHeader";
import { SharePanel, useTripShare } from "./SharePanel";
import { DesktopMenu, MobileMenu, ReaderMenu, useTripManage } from "./TripMenu";
import { TripTabs, type Tab } from "./TripTabs";
import { TripTitle } from "./TripTitle";

export type ShowToast = (msg: string, opts?: { ms?: number }) => void;

/**
 * O topo da página da viagem: ações, compartilhar, título e abas. Não grava o conteúdo da viagem: renomear passa por
 * `onRename`, com a trava de escrita e o conflito da página (`busy`: há uma escrita em andamento).
 */
export function TripHeader({
  trip,
  readOnly,
  busy,
  showToast,
  onRename,
  onShareToken,
  showChat,
  chatOpen,
  agentWorking,
  onToggleChat,
  menuOpen,
  onMenuOpen,
  tab,
  onPickTab,
  mapOpen,
  onToggleMap,
}: {
  trip: Trip;
  readOnly: boolean;
  busy: boolean;
  showToast: ShowToast;
  onRename: (title: string) => Promise<boolean>;
  onShareToken: (token: string | null) => void;
  showChat: boolean;
  chatOpen: boolean;
  agentWorking: boolean;
  onToggleChat: () => void;
  /** O menu do celular: a página também o fecha, ao abrir a conversa. */
  menuOpen: boolean;
  onMenuOpen: Dispatch<SetStateAction<boolean>>;
  tab: Tab;
  onPickTab: (tab: Tab) => void;
  /** O mapa do celular. */
  mapOpen: boolean;
  onToggleMap: () => void;
}) {
  const tx = useT().trip;
  const [shareOpen, setShareOpen] = useState(false);
  const manage = useTripManage({ tripId: trip.id, showToast });
  const link = useTripShare({ trip, readOnly, showToast, onShareToken });
  const shared = !!trip.shareToken;
  const toggleShareOpen = () => setShareOpen((v) => !v);
  const menu = { manage, shared, shareOpen, showChat, chatOpen, agentWorking, onToggleChat };

  return (
    <>
      <div className="pointer-events-auto print:hidden">
        <SiteHeader compact>
          {readOnly ? <ReaderMenu onShare={() => void link.share()} /> : <DesktopMenu {...menu} onToggleShare={toggleShareOpen} menuOpen={menuOpen} onToggleMenu={() => onMenuOpen((v) => !v)} />}
        </SiteHeader>
        {!readOnly && menuOpen && (
          <MobileMenu
            {...menu}
            onToggleShare={() => {
              toggleShareOpen();
              onMenuOpen(false);
            }}
          />
        )}
        {!readOnly && shareOpen && <SharePanel link={link} shared={shared} onClose={() => setShareOpen(false)} />}
      </div>

      <div className="pointer-events-auto flex flex-none flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-line bg-bg px-4 pt-4 sm:px-6 sm:pt-5 lg:px-8">
        <TripTitle trip={trip} readOnly={readOnly} busy={busy} onRename={onRename} />
        <div className="flex w-full items-center justify-between gap-4 sm:w-auto print:hidden">
          <TripTabs tab={tab} onPick={onPickTab} />
          {tab === "roteiro" && (
            <button
              type="button"
              onClick={onToggleMap}
              className="btn-press mb-2 min-h-9 rounded-full border border-line-strong px-3 text-xs font-medium text-ink-2 hover:bg-soft lg:hidden"
            >
              {mapOpen ? tx.hideMap : tx.showMap}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
