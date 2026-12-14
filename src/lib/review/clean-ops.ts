import type { z } from "zod";
import { line } from "@/lib/agent/trip-summary";
import { PublicTripOpSchema } from "@/lib/trip/engine/ops";

type Op = z.infer<typeof PublicTripOpSchema>;

/** Apaga o `null` no caminho dado, se houver; diz se apagou. */
function dropNullAt(root: unknown, path: readonly PropertyKey[]): boolean {
  let cur: unknown = root;
  for (const key of path.slice(0, -1)) {
    if (!cur || typeof cur !== "object") return false;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  const last = path[path.length - 1];
  if (!cur || typeof cur !== "object" || last === undefined) return false;
  const obj = cur as Record<PropertyKey, unknown>;
  if (obj[last] !== null) return false;
  delete obj[last];
  return true;
}

/**
 * Onde um `null` recusado pode sair: só campos que não apontam o alvo (período, papel, dica, duração e o que vai no
 * `patch`). Nunca day, index, base, area, stay nem placeId: tirar `refineDays.day` faria a op valer para a viagem
 * inteira. Op com null nesses campos continua inválida e cai.
 */
const NULL_DROPPABLE: ReadonlySet<PropertyKey> = new Set(["slot", "role", "tip", "durationMin"]);
const nullDroppable = (path: readonly PropertyKey[]) =>
  (path.length === 1 && NULL_DROPPABLE.has(path[0])) || (path.length === 2 && path[0] === "patch");

/**
 * Uma operação do modelo, validada no esquema público. O `null` que o esquema recusa num campo que não aponta o alvo
 * (ex.: `"slot": null`) sai e a op é validada de novo; o `null` que ele aceita (ex.: `patch.time: null`, limpar o
 * horário) fica. updateItem com `patch` vazio (nada a mudar) não vale. Op que ainda falha: null.
 */
function cleanOp(raw: unknown): Op | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const cur = structuredClone(raw);
  for (let i = 0; i < 4; i++) {
    const p = PublicTripOpSchema.safeParse(cur);
    if (p.success) {
      if (p.data.kind === "updateItem" && !Object.values(p.data.patch).some((v) => v !== undefined)) return null;
      return p.data;
    }
    let changed = false;
    for (const issue of p.error.issues) if (nullDroppable(issue.path) && dropNullAt(cur, issue.path)) changed = true;
    if (!changed) return null;
  }
  return null;
}

/** Uma lista de operações inteira (1 a 5, todas válidas), ou null: as ops dependem umas das outras, nada de meia correção. */
function cleanOps(raw: unknown): Op[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 5) return null;
  const ops = raw.map(cleanOp);
  return ops.every((op): op is Op => op !== null) ? ops : null;
}

/** Correção única e opções, uma a uma: a correção ruim sai (o achado vira `warn` na política); das opções, ficam as boas. */
export function cleanFixes(item: Record<string, unknown>): Record<string, unknown> {
  const out = { ...item };
  if ("fix" in out) {
    const fix = cleanOps(out.fix);
    if (fix) out.fix = fix;
    else delete out.fix;
  }
  if ("options" in out) {
    const opts = (Array.isArray(out.options) ? out.options : []).flatMap((o: unknown) => {
      if (!o || typeof o !== "object") return [];
      const { label, ops } = o as { label?: unknown; ops?: unknown };
      const clean = cleanOps(ops);
      const text = typeof label === "string" ? line(label, 120) : "";
      return clean && text ? [{ label: text, ops: clean }] : [];
    });
    if (opts.length) out.options = opts.slice(0, 3);
    else delete out.options;
  }
  return out;
}
