import { stripAccents } from "@/lib/text";
import type { Trip } from "@/lib/trip/schema";
import type { ReviewFinding } from "./schema";

/** Lista fechada do que o revisor pode aplicar sozinho: não toca escolhas do viajante (em updateItem, só slot/time). */
export const AUTO_OPS: ReadonlySet<string> = new Set(["moveItem", "moveToDay", "swapDays", "swapStop", "updateItem"]);

/**
 * O que o revisor nunca propõe (nem como pergunta): tirar regra da pessoa, anotar ou tirar fato dela (fato é o que a
 * pessoa conta, não o que o revisor supõe), refazer a viagem mais barata ou o esqueleto
 * por texto livre, renomear a viagem e reescrever o título/resumo de um dia. A correção ou a opção que trouxer uma delas
 * sai inteira (as operações dependem umas das outras); sem correção, o achado vira `warn`.
 */
export const FORBIDDEN_OPS: ReadonlySet<string> = new Set([
  "removeRule",
  "addFact",
  "removeFact",
  "cheaper",
  "frameCustom",
  "renameTrip",
  "updateDay",
]);

/** Categorias em que um achado sem ligação com um dia/base/item ainda faz sentido. */
const GENERIC_OK: ReadonlySet<string> = new Set(["documents", "health", "money"]);

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const;

/** Hash FNV-1a de 32 bits em base36: puro e determinístico (sem node:crypto). */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function normalize(s: string): string {
  return stripAccents(s).toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Id estável: categoria:base:dia:lugar + o assunto (`topic`, que o prompt pede em todo achado): outra redação da
 * mesma mensagem dá o mesmo id. Só sem assunto vale o hash curto da mensagem normalizada.
 */
export function findingId(f: Pick<ReviewFinding, "category" | "day" | "baseId" | "placeId" | "message"> & { topic?: string }): string {
  const key = f.topic ? `t-${f.topic}` : shortHash(normalize(f.message));
  const id = `${f.category}:${f.baseId ?? ""}:${f.day ?? ""}:${f.placeId ?? ""}:${key}`;
  return id.length <= 120 ? id : `${id.slice(0, 100)}:${shortHash(id)}`.slice(0, 120);
}

type Op = NonNullable<ReviewFinding["fix"]>[number];

/** Uma op pode ser aplicada sozinha? Na lista fechada; updateItem só muda slot/time. */
function opIsAuto(op: Op, trip?: Trip): boolean {
  if (!AUTO_OPS.has(op.kind)) return false;
  if (trip) {
    const baseOf = (n: number) => trip.days.find((d) => d.n === n)?.base;
    if (op.kind === "moveToDay") {
      const a = baseOf(op.fromDay);
      return a !== undefined && a === baseOf(op.toDay);
    }
    if (op.kind === "swapDays") {
      const a = baseOf(op.dayA);
      return a !== undefined && a === baseOf(op.dayB);
    }
    if (op.kind === "swapStop") {
      const a = baseOf(op.day);
      const place = trip.places.find((pl) => pl.id === op.placeId);
      return a !== undefined && place?.baseId === a;
    }
  }
  if (op.kind === "updateItem") {
    // patch vazio não muda nada: não é correção automática
    const set = Object.entries(op.patch as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return set.length > 0 && set.every(([k]) => k === "slot" || k === "time");
  }
  return true;
}

const allowedOps = (ops: readonly Op[]) => ops.every((op) => !FORBIDDEN_OPS.has(op.kind));

/** Tira do achado a correção e as opções com operação proibida (sem elas, o campo some). */
function withoutForbidden(f: ReviewFinding): ReviewFinding {
  const out = { ...f };
  if (out.fix && !allowedOps(out.fix)) delete out.fix;
  if (out.options) {
    const kept = out.options.filter((o) => allowedOps(o.ops));
    if (kept.length) out.options = kept;
    else delete out.options;
  }
  return out;
}

/** Garante em código a política auto/ask/warn, o anti-ruído e o teto de achados por rodada. */
export function enforcePolicy(findings: ReviewFinding[], o: { dismissed: string[]; max?: number; trip?: Trip }): ReviewFinding[] {
  const dismissed = new Set(o.dismissed);
  const seen = new Set<string>();
  const out: ReviewFinding[] = [];
  for (const raw of findings) {
    const f: ReviewFinding = withoutForbidden({ ...raw, id: findingId(raw) });
    if (dismissed.has(f.id) || seen.has(f.id)) continue;
    if (f.day === undefined && !f.baseId && !f.placeId && !GENERIC_OK.has(f.category)) continue;
    const hasFix = (f.fix?.length ?? 0) > 0 || (f.options?.length ?? 0) > 0;
    if (f.action !== "warn" && !hasFix) f.action = "warn";
    else if (f.action === "auto" && ((f.options?.length ?? 0) > 0 || !f.fix!.every((x) => opIsAuto(x, o.trip)))) f.action = "ask";
    seen.add(f.id);
    out.push(f);
  }
  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return out.slice(0, o.max ?? 8);
}

/** Os dias que uma operação automática mexe (as duas pontas de uma troca ou mudança de dia). */
function touchedDays(op: Op): number[] {
  switch (op.kind) {
    case "swapDays":
      return [op.dayA, op.dayB];
    case "moveToDay":
      return [op.fromDay, op.toDay];
    case "moveItem":
    case "updateItem":
    case "swapStop":
    case "removeItem":
    case "addItem":
      return [op.day];
    default:
      return [];
  }
}

/**
 * Quais achados `auto` entram no lote automático: os já aplicados sozinhos numa revisão anterior (`autoApplied`: a
 * pessoa pode ter desfeito) e os que mexem num dia já mexido por outro do lote (os índices de um mudariam sob o
 * outro) não entram e viram `ask`. A ordem é a da política (por severidade): o primeiro de cada dia ganha.
 */
export function autoBatch(findings: ReviewFinding[], o: { autoApplied?: readonly string[] } = {}): ReviewFinding[] {
  const before = new Set(o.autoApplied ?? []);
  const taken = new Set<number>();
  return findings.map((f) => {
    if (f.action !== "auto") return f;
    const days = (f.fix ?? []).flatMap(touchedDays);
    if (before.has(f.id) || days.some((d) => taken.has(d))) return { ...f, action: "ask" };
    for (const d of days) taken.add(d);
    return f;
  });
}
