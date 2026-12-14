import { line } from "@/lib/agent/trip-summary";
import { stripAccents } from "@/lib/text";
import { MAX_SOURCE_TITLE } from "./cite";
import { cleanFixes } from "./clean-ops";
import { findingId } from "./policy";
import { ModelFindingSchema, type ReviewFinding } from "./schema";
import { isRedirectUrl } from "./sources";

/** Chave do assunto no formato do esquema (minúsculas, hífens, até 40): "Passport Validity" vira "passport-validity". */
const topicKey = (t: string) =>
  stripAccents(t)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

/** Tira chaves `null` do topo (o Gemini costuma mandar null no opcional), acerta o assunto e a fonte (título cortado, ou o da pesquisa). */
function tidy(raw: unknown, known: Map<string, string>): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null) out[k] = v;
  if (typeof out.topic === "string") {
    const key = topicKey(out.topic);
    if (key) out.topic = key;
    else delete out.topic;
  }
  const src = out.source;
  if (src && typeof src === "object" && !Array.isArray(src)) {
    const { url, title } = src as { url?: unknown; title?: unknown };
    if (typeof url === "string") {
      const t = typeof title === "string" && title.trim() ? title : (known.get(url) ?? url);
      out.source = { url, title: line(t, MAX_SOURCE_TITLE) };
    }
  }
  return out;
}

const SALVAGEABLE: ReadonlySet<PropertyKey> = new Set(["source", "fix", "options"]);

/**
 * Um item do modelo vira achado, ou nada. A correção e as opções são limpas uma a uma (cleanFixes); se ainda sobrar
 * falha só na fonte, na correção ou nas opções, esses campos saem e o achado fica (sem correção, vira `warn`). Fonte que
 * a pesquisa não trouxe também sai (o achado não cita uma URL inventada); a URL temporária da busca troca pela legível
 * do mesmo site (`readable`), quando as notas a trouxeram.
 */
export function salvage(raw: unknown, known: Map<string, string>, allowed: Set<string>, readable: Map<string, string>): ReviewFinding | null {
  const tidied = tidy(raw, known);
  if (!tidied || typeof tidied !== "object" || Array.isArray(tidied)) return null;
  const item = cleanFixes(tidied as Record<string, unknown>);
  const parsed = ModelFindingSchema.safeParse(item);
  let f = parsed.success ? parsed.data : null;
  if (!parsed.success && parsed.error.issues.every((i) => SALVAGEABLE.has(i.path[0] as PropertyKey))) {
    const copy = { ...item };
    for (const i of parsed.error.issues) delete copy[i.path[0] as string];
    const again = ModelFindingSchema.safeParse(copy);
    if (again.success) f = again.data;
  }
  if (!f) return null;
  if (f.source) {
    const url = readable.get(f.source.url) ?? f.source.url;
    // nunca grava o link temporário da busca, mesmo que tenha passado pela lista
    if (allowed.has(url) && !isRedirectUrl(url)) f = { ...f, source: { url, title: f.source.title } };
    else {
      const { source: _s, ...rest } = f;
      void _s;
      f = rest;
    }
  }
  return { ...f, id: findingId(f) };
}
