/** Teto de noites de uma base na operação `setNights` (o esquema de `/ops` aceita 1 a 13). */
const MAX_NIGHTS = 13;

/**
 * Se os botões − / + de noites de uma base podem agir, como o ajuste do esqueleto (`setNights` em frame/adjust/nights.ts):
 * a duração da viagem não muda, então a noite a mais sai de outra base (que fica com no mínimo 1) e a noite a menos
 * vai para outra. Base única: nada muda. Sem dependências: vale no navegador.
 */
export function nightLimits(bases: { id: string; nights: number }[], baseId: string): { less: boolean; more: boolean } {
  const base = bases.find((b) => b.id === baseId);
  if (!base || bases.length < 2) return { less: false, more: false };
  const total = bases.reduce((n, b) => n + b.nights, 0);
  const max = Math.min(MAX_NIGHTS, total - (bases.length - 1));
  return { less: base.nights > 1, more: base.nights < max };
}

/** Uma outra base cujas noites mudaram junto (cedeu ou recebeu a noite). */
export type NightShift = { name: string; nights: number };

/**
 * As outras bases cujas noites mudaram de um esqueleto para o outro (quem pagou a noite a mais ou recebeu a noite a menos),
 * na ordem do esqueleto novo. Bases que entraram ou saíram não contam. Sem dependências: vale no navegador.
 */
export function nightShifts(
  before: { id: string; nights: number }[],
  after: { id: string; name: string; nights: number }[],
  baseId: string,
): NightShift[] {
  const old = new Map(before.map((b) => [b.id, b.nights]));
  return after.filter((b) => b.id !== baseId && old.has(b.id) && old.get(b.id) !== b.nights).map((b) => ({ name: b.name, nights: b.nights }));
}

/** " (Lisboa: 2, Sintra: 1)" para pôr depois das noites da base mudada; sem outras, "". Igual em pt e en. */
export const nightShiftsText = (shifts: NightShift[] = []) => (shifts.length ? ` (${shifts.map((s) => `${s.name}: ${s.nights}`).join(", ")})` : "");
