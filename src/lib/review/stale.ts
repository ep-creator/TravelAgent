/**
 * Operações por dia/posição: valem só na versão da viagem em que a revisão as escreveu (os números de dia e índices
 * de item mudam a cada edição). As outras (por base, regra, datas) valem em qualquer versão e vão com a versão de agora.
 * Puro e sem dependências de servidor: a tela também usa.
 */
export const INDEX_OPS: ReadonlySet<string> = new Set(["moveItem", "moveToDay", "swapDays", "swapStop", "updateItem", "removeItem", "addItem"]);

type Op = { kind: string };
/** O que importa de um achado aqui: as operações da correção única e das opções. */
type Fixes = { fix?: readonly Op[]; options?: readonly { ops: readonly Op[] }[] };

/** A lista de operações usa dia/posição? */
export const usesIndex = (ops: readonly Op[]): boolean => ops.some((op) => INDEX_OPS.has(op.kind));

/** Todas as operações de um achado (a correção única e as das opções). */
export const findingOps = (f: Fixes): Op[] => [...(f.fix ?? []), ...(f.options ?? []).flatMap((o) => o.ops)];

/**
 * A correção de um achado ficou para trás? Só a que usa dia/posição, e só quando a viagem não está mais na versão
 * da revisão (ou não se sabe qual era) ou quando outra correção foi aplicada (ou deu conflito) desde que os achados
 * chegaram. Correção por base nunca fica para trás por isso: vai com a versão de agora.
 */
export function isStale(
  f: Fixes,
  o: { reviewVersion: number | null; tripVersion: number; appliedSince: boolean },
): boolean {
  if (!usesIndex(findingOps(f))) return false;
  return o.appliedSince || o.reviewVersion === null || o.reviewVersion !== o.tripVersion;
}

/** A versão com que uma correção vai ao motor: a da revisão quando usa dia/posição; senão, a de agora. */
export const baseVersionFor = (ops: readonly Op[], o: { reviewVersion: number | null; tripVersion: number }): number | null =>
  usesIndex(ops) ? o.reviewVersion : o.tripVersion;
