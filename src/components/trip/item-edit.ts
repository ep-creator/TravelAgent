/** A edição de uma atividade enquanto a viagem muda por fora (outra aba, a conversa): onde ela está e o que mudou nela. */
import type { TripEdit } from "@/lib/trip/edit";
import type { Item, Slot } from "@/lib/trip/schema";

export type ItemPatch = { title: string; note: string; tip: string | null; slot: Slot; time?: string | null; durationMin?: number | null };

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

/** A faixa da duração, em minutos (a mesma que o motor aceita). */
export const DURATION = { min: 5, max: 720 };

/** Os campos que podem ter um valor que não serve. */
export type CheckedField = "time" | "duration";

/** Os minutos escritos, com vírgula ou ponto; `NaN` quando não é um número simples. */
const minutesOf = (text: string) => (/^\d+([.,]\d+)?$/.test(text) ? Number(text.replace(",", ".")) : NaN);

/** Vazio serve: limpa o valor. */
const SERVES: Record<CheckedField, (text: string) => boolean> = {
  time: (text) => !text || /^([01]\d|2[0-3]):[0-5]\d$/.test(text),
  duration: (text) => !text || (minutesOf(text) >= DURATION.min && minutesOf(text) <= DURATION.max),
};
const serves = (field: CheckedField, text: string) => SERVES[field](text.trim());

/** O que a pessoa digitou (`typed`) e não serve, na ordem da tela. O que ela não tocou não a impede de salvar. */
export const invalidFields = (typed: Partial<ItemDraft>): CheckedField[] => (["time", "duration"] as const).filter((f) => !serves(f, typed[f] ?? ""));

/** O que vai para o servidor. Um valor antigo que não serve fica de fora, e o gravado continua como está. */
export function patchOf(d: ItemDraft): ItemPatch {
  const duration = d.duration.trim();
  return {
    title: d.title.trim(),
    note: d.note.trim(),
    tip: d.tip.trim() || null,
    slot: d.slot,
    ...(serves("time", d.time) && { time: d.time.trim() || null }),
    ...(serves("duration", duration) && { durationMin: duration ? Math.round(minutesOf(duration)) : null }),
  };
}

/** Mudou algo além do período? Ao mudar de dia, o período já vai junto com a mudança. */
export function textChanged(d: ItemDraft, now: Item): boolean {
  return JSON.stringify(patchOf({ ...d, slot: now.slot })) !== JSON.stringify(patchOf(draftOf(now)));
}

/** Leva a atividade para outro dia. Com `patch`, o texto novo vai no mesmo lote: grava tudo ou nada, e um desfazer reverte os dois. */
export function moveOps(day: number, index: number, toDay: number, slot: Slot, patch?: ItemPatch): TripEdit[] {
  return [...(patch ? [{ kind: "updateItem" as const, day, index, patch }] : []), { kind: "moveToDay", fromDay: day, index, toDay, slot }];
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
