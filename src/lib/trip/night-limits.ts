/** Teto de noites de uma base na operação `setNights` (o esquema de `/ops` aceita 1 a 13). */
const MAX_NIGHTS = 13;

/**
 * Se os botões − / + de noites de uma base podem agir, como o ajuste do esqueleto (`setNights` em frame/adjust.ts):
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
