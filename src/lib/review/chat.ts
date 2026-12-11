/**
 * A revisão na conversa da viagem: a mensagem da assistente que a revisão deixa (`metadata.review`), a leitura
 * validada dela e as contas puras da página (achados abertos por dia/base, onde fica o cartão de cada achado).
 * Puro e sem módulos de servidor: a gaveta e a página (cliente) também usam.
 */

/** Achados guardados por revisão (o mesmo teto da lista guardada). */
const MAX_IDS = 20;
/** Rótulos do que a revisão corrigiu sozinha (o mesmo teto de `applied`). */
const MAX_APPLIED = 40;
/** Tetos de cada id, mensagem de achado e rótulo do motor (os mesmos do esquema da revisão). */
const MAX_ID = 120;
const MAX_TEXT = 400;
const MAX_LABEL = 300;

/**
 * `metadata.review` da mensagem: a versão da viagem a que os achados se referem, os ids dos achados abertos daquela
 * revisão e, na mesma ordem, a mensagem de cada um (para o cartão já resolvido continuar legível na conversa);
 * `applied`: os rótulos do motor do que foi corrigido sozinho.
 */
export type ReviewChatMeta = { version: number; ids: string[]; texts: string[]; applied?: string[] };

type Msg = { id: string; metadata?: unknown };

const strings = (v: unknown, max: number, len: number): string[] | null =>
  Array.isArray(v) && v.length <= max && v.every((s) => typeof s === "string" && s.length <= len) ? (v as string[]) : null;

/** A `metadata.review` da mensagem, validada; `null` quando não é uma mensagem da revisão (ou está estragada). */
export function reviewChatMeta(m: { metadata?: unknown }): ReviewChatMeta | null {
  const meta = m.metadata;
  if (!meta || typeof meta !== "object") return null;
  const r = (meta as { review?: unknown }).review;
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 0) return null;
  const ids = strings(o.ids, MAX_IDS, MAX_ID);
  const texts = strings(o.texts, MAX_IDS, MAX_TEXT);
  if (!ids || !texts || texts.length !== ids.length) return null;
  const applied = o.applied === undefined ? undefined : strings(o.applied, MAX_APPLIED, MAX_LABEL);
  if (applied === null) return null;
  return { version: o.version, ids, texts, ...(applied?.length ? { applied } : {}) };
}

/** Mensagem da revisão (e não fala da agente)? */
export const isReviewMessage = (m: { metadata?: unknown }): boolean => reviewChatMeta(m) !== null;

/** A mensagem da revisão, pronta para o chat store: o texto curto de resumo e os achados nos metadados. */
export function reviewMessage(id: string, text: string, meta: ReviewChatMeta) {
  return {
    id,
    role: "assistant" as const,
    parts: [{ type: "text" as const, text }],
    // cortado nos mesmos tetos da leitura (reviewChatMeta): um texto longo nunca invalida a mensagem inteira
    metadata: {
      review: {
        version: meta.version,
        ids: meta.ids.slice(0, MAX_IDS).map((id) => id.slice(0, MAX_ID)),
        texts: meta.texts.slice(0, MAX_IDS).map((t) => t.slice(0, MAX_TEXT)),
        ...(meta.applied?.length ? { applied: meta.applied.slice(0, MAX_APPLIED).map((l) => l.slice(0, MAX_LABEL)) } : {}),
      },
    },
  };
}

/**
 * Onde fica o cartão de cada achado: na última mensagem da revisão que o cita (o id é estável entre revisões; uma
 * revisão nova que acha o mesmo ponto leva o cartão para baixo). Devolve id do achado → id da mensagem.
 */
export function cardPlacement(messages: readonly Msg[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of messages) {
    const meta = reviewChatMeta(m);
    if (meta) for (const id of meta.ids) out.set(id, m.id);
  }
  return out;
}

type Located = { id: string; day?: number; baseId?: string };

/** Quantos achados abertos por dia (`finding.day`), para o indicador da linha do tempo. */
export function countByDay(findings: readonly Located[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const f of findings) if (f.day !== undefined) m.set(f.day, (m.get(f.day) ?? 0) + 1);
  return m;
}

/** Quantos achados abertos por base (`finding.baseId`), para o indicador da Logística. */
export function countByBase(findings: readonly Located[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of findings) if (f.baseId) m.set(f.baseId, (m.get(f.baseId) ?? 0) + 1);
  return m;
}

/** O primeiro achado aberto do dia ou da base (a lista vem por severidade): o cartão que o indicador abre. */
export function firstFindingAt(findings: readonly Located[], at: { day: number } | { baseId: string }): string | undefined {
  return findings.find((f) => ("day" in at ? f.day === at.day : f.baseId === at.baseId))?.id;
}

/**
 * O estado de um achado citado na conversa: aberto (cartão com botões); resolvido (correção aplicada, aviso entendido
 * ou corrigido sozinho); ignorado; ou fora da última revisão (uma revisão depois não o achou de novo, sem ninguém agir).
 */
export type FindingStatus = "open" | "resolved" | "ignored" | "superseded";

export function findingStatus(
  id: string,
  o: { open: readonly { id: string }[]; resolved: readonly string[]; ignored: readonly string[] },
): FindingStatus {
  if (o.open.some((f) => f.id === id)) return "open";
  if (o.resolved.includes(id)) return "resolved";
  if (o.ignored.includes(id)) return "ignored";
  return "superseded";
}

/** O rótulo de um achado fechado: resolvido pela conversa (com a resposta citada, se houver), resolvido, ignorado, fora. */
export type ClosedLabel = { kind: "resolvedByChat"; answer: string } | { kind: "resolved" | "ignored" | "superseded" };

export function closedLabel(status: Exclude<FindingStatus, "open">, answer: string | undefined): ClosedLabel {
  if (status === "resolved" && answer !== undefined) return { kind: "resolvedByChat", answer };
  return { kind: status };
}

/** Só o que está fechado de fato (resolvido ou ignorado) se reabre; o que ficou fora da última revisão, não. */
export const canReopen = (status: FindingStatus | null | undefined): boolean => status === "resolved" || status === "ignored";
