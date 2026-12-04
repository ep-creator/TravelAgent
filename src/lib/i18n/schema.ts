import { jsonSchema, zodSchema, type FlexibleSchema, type Schema } from "ai";
import type { z } from "zod";
import { DESCRIPTIONS_EN } from "./descriptions";
import type { Locale } from "./locale";

type Json = unknown;

/** Copia o JSON Schema trocando cada `description` pelo que `fn` devolver. */
function mapDescriptions(node: Json, fn: (d: string) => string): Json {
  if (Array.isArray(node)) return node.map((n) => mapDescriptions(n, fn));
  if (!node || typeof node !== "object") return node;
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(node)) {
    out[k] = k === "description" && typeof v === "string" ? fn(v) : mapDescriptions(v, fn);
  }
  return out;
}

const toEnglish = (d: string) => DESCRIPTIONS_EN[d] ?? d;

/**
 * O esquema com as descrições (o que o modelo lê sobre cada campo) no idioma pedido.
 * Em português é o próprio esquema zod; em inglês, o mesmo JSON Schema com as descrições
 * traduzidas e a mesma validação do zod.
 */
export function describedIn<S extends z.ZodType>(schema: S, locale: Locale): FlexibleSchema<z.output<S>> {
  if (locale === "pt") return schema as FlexibleSchema<z.output<S>>;
  const base = zodSchema(schema) as Schema<z.output<S>>;
  return jsonSchema<z.output<S>>(async () => mapDescriptions(await base.jsonSchema, toEnglish) as never, { validate: base.validate });
}

/** Descrições de um esquema que ainda não têm tradução (para os testes). */
export async function untranslated(schema: Schema<unknown>): Promise<string[]> {
  const missing = new Set<string>();
  mapDescriptions(await schema.jsonSchema, (d) => {
    if (!(d in DESCRIPTIONS_EN)) missing.add(d);
    return d;
  });
  return [...missing];
}
