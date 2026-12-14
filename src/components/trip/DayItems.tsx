"use client";

import { useState } from "react";
import type { Place } from "@/lib/tools/places";
import type { Day, Item, Slot } from "@/lib/trip/schema";
import { locateItem, type ItemPatch } from "./item-edit";
import { ItemEditForm } from "./ItemEditForm";
import { ItemRow } from "./ItemRow";

/**
 * As atividades do dia, em linhas; a que está em edição vira formulário. Os formulários abertos ficam guardados aqui, e
 * não na linha: quando a viagem recarrega, a linha pode mudar de lugar ou sumir, e o texto digitado não pode ir junto.
 */
export function DayItems({
  day,
  byId,
  currency,
  activeId,
  zoomTo,
  days,
  busy,
  onHover,
  onPick,
  onSwap,
  onMove,
  onEdit,
  onMoveDay,
  onRemove,
  printMode,
}: {
  day: Day;
  byId: Map<string, Place>;
  currency: string;
  activeId?: string;
  zoomTo?: string;
  /** Os dias da viagem, para mover a atividade. */
  days: { n: number; title: string }[];
  busy: boolean;
  onHover?: (id?: string) => void;
  onPick?: (placeId: string | null) => void;
  onSwap?: (index: number) => void;
  onMove?: (index: number, toIndex: number) => void;
  /** Devolve se gravou: o formulário só fecha com `true`. */
  onEdit?: (index: number, patch: ItemPatch) => Promise<boolean>;
  /** Devolve se gravou: o formulário só fecha com `true`. */
  onMoveDay?: (index: number, toDay: number, slot: Slot, patch?: ItemPatch) => Promise<boolean>;
  onRemove?: (index: number) => void;
  printMode: boolean;
}) {
  // cada edição guarda o dia como estava quando abriu: é por ele que se acha a atividade depois de uma recarga
  const [edits, setEdits] = useState<{ id: number; items: Item[]; index: number }[]>([]);
  const openEdit = (index: number) => setEdits((es) => [...es, { id: (es.at(-1)?.id ?? 0) + 1, items: day.items, index }]);

  let n = 0;
  const rows = day.items.map((it, i) => {
    const place = it.placeId ? byId.get(it.placeId) : undefined;
    return (
      <ItemRow
        key={`${it.slot}-${i}-${it.placeId ?? it.title}`}
        day={day}
        index={i}
        totalItems={day.items.length}
        place={place}
        num={place ? ++n : null}
        currency={currency}
        activeId={activeId}
        zoomTo={zoomTo}
        busy={busy}
        onHover={onHover}
        onPick={onPick}
        onSwap={onSwap}
        onMove={onMove ? (to) => onMove(i, to) : undefined}
        onEdit={onEdit ? () => openEdit(i) : undefined}
        onRemove={onRemove ? () => onRemove(i) : undefined}
        printMode={printMode}
      />
    );
  });

  const form = (e: (typeof edits)[number], at: number | undefined) => (
    <ItemEditForm
      key={`edit-${e.id}`}
      dayN={day.n}
      before={e.items[e.index]}
      item={at === undefined ? undefined : day.items[at]}
      days={days}
      busy={busy}
      onSave={async (patch) => at !== undefined && !!(await onEdit?.(at, patch))}
      onMoveDay={onMoveDay && (async (toDay, slot, patch) => at !== undefined && (await onMoveDay(at, toDay, slot, patch)))}
      onClose={() => setEdits((es) => es.filter((x) => x.id !== e.id))}
    />
  );
  const taken = new Set<number>();
  const gone: typeof edits = [];
  for (const e of edits) {
    const at = locateItem(e.items, e.index, day.items);
    if (at === undefined || taken.has(at)) gone.push(e);
    else {
      taken.add(at);
      rows[at] = form(e, at);
    }
  }
  // a atividade saiu do dia: o formulário fica onde ela estava, com o texto
  for (const e of gone) rows.splice(Math.min(e.index, rows.length), 0, form(e, undefined));

  return <ol className="@container mt-6 border-t border-line">{rows}</ol>;
}
