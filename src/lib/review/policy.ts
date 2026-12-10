import type { Trip } from "@/lib/trip/schema";
import type { ReviewFinding } from "./schema";

/** Lista fechada do que o revisor pode aplicar sozinho: não toca escolhas do viajante (em updateItem, só slot/time). */
export const AUTO_OPS: ReadonlySet<string> = new Set(["moveItem", "moveToDay", "swapDays", "swapStop", "updateItem"]);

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
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Id estável: categoria:base:dia:lugar + hash curto da mensagem normalizada. */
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
    const patch = op.patch as Record<string, unknown>;
    return Object.entries(patch).every(([k, v]) => v === undefined || k === "slot" || k === "time");
  }
  return true;
}

/** Garante em código a política auto/ask/warn, o anti-ruído e o teto de achados por rodada. */
export function enforcePolicy(findings: ReviewFinding[], o: { dismissed: string[]; max?: number; trip?: Trip }): ReviewFinding[] {
  const dismissed = new Set(o.dismissed);
  const seen = new Set<string>();
  const out: ReviewFinding[] = [];
  for (const raw of findings) {
    const f: ReviewFinding = { ...raw, id: findingId(raw) };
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
