/**
 * O mapa único (MapStage) ocupa o elemento que a página reserva (o "slot").
 * Um quadro 0×0 quebra o MapLibre em projeção globo (matrizes nulas → NaN no mouse),
 * então só aceitamos tamanhos utilizáveis e slots que ainda estão na página.
 */

type Size = { width: number; height: number };
type SlotLike = { isConnected: boolean; getBoundingClientRect(): Size };

export function isUsableRect(r: Size): boolean {
  return r.width >= 2 && r.height >= 2;
}

/** `ids` lista vários ids separados por espaço: vale o primeiro na página e com tamanho. */
export function findSlot(ids: string, doc: Pick<Document, "getElementById">): HTMLElement | null {
  for (const id of ids.split(/\s+/).filter(Boolean)) {
    const el = doc.getElementById(id) as (HTMLElement & SlotLike) | null;
    if (el && el.isConnected && isUsableRect(el.getBoundingClientRect())) return el;
  }
  return null;
}
