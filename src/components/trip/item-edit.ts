/** A edição de uma atividade enquanto a viagem muda por fora (outra aba, a conversa): onde ela está e o que mudou nela. */
import type { Item, Slot } from "@/lib/trip/schema";

export type ItemPatch = { title: string; note: string; tip: string | null; slot: Slot; time: string | null; durationMin: number | null };

/** Os campos do formulário, como texto. */
export type ItemDraft = { title: string; note: string; tip: string; slot: Slot; time: string; duration: string };

export const draftOf = (it: Item): ItemDraft => ({
  title: it.title,
  note: it.note,
  tip: it.tip ?? "",
  slot: it.slot,
  time: it.time ?? "",
  duration: it.durationMin ? String(it.durationMin) : "",
});

/** O que vai para o servidor. Horário ou duração que não valem vão vazios. */
export function patchOf(d: ItemDraft): ItemPatch {
  const duration = d.duration.trim() ? Number(d.duration.trim()) : null;
  return {
    title: d.title.trim(),
    note: d.note.trim(),
    tip: d.tip.trim() || null,
    slot: d.slot,
    time: /^\d{2}:\d{2}$/.test(d.time.trim()) ? d.time.trim() : null,
    durationMin: duration !== null && Number.isFinite(duration) && duration >= 5 && duration <= 720 ? Math.round(duration) : null,
  };
}

/** Os campos que a pessoa mudou (`typed`) e que também mudaram por fora, para outro valor: salvar troca o de lá. */
export function clashes(typed: Partial<ItemDraft>, before: Item, now: Item): (keyof ItemDraft)[] {
  const a = draftOf(before);
  const b = draftOf(now);
  return (Object.keys(a) as (keyof ItemDraft)[]).filter((f) => typed[f] !== undefined && b[f] !== a[f] && b[f] !== typed[f]?.trim());
}

/** A mesma atividade: o mesmo lugar ou, sem lugar, o mesmo título. */
const same = (a: Item, b: Item) => a.placeId === b.placeId && (a.placeId !== null || a.title === b.title);

/**
 * Onde está agora a atividade que era `before[index]` (as atividades não têm id), ou `undefined` se saiu do dia. Na
 * dúvida também é `undefined`: melhor não salvar do que escrever por cima de outra.
 */
export function locateItem(before: Item[], index: number, now: Item[]): number | undefined {
  const target = before[index];
  // o resto do dia está igual: é ela, mesmo com outro título
  const restUnchanged = now.length === before.length && now.every((it, i) => i === index || same(it, before[i]));
  if (restUnchanged && now[index].placeId === target.placeId) return index;
  if (before.filter((it) => same(it, target)).length > 1) return undefined;
  const found = now.flatMap((it, i) => (same(it, target) ? [i] : []));
  return found.length === 1 ? found[0] : undefined;
}
