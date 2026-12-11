import { z } from "zod";

/**
 * Fatos do viajante (spec 5.5): o que ele contou sobre si ou sobre o que já tem (passaporte, carteira internacional,
 * ingresso comprado, reserva feita, restrição de saúde ou mobilidade). Valem só nesta viagem e servem para a agente e o
 * revisor não perguntarem de novo. Regra é o que ele exige; fato é o que ele é ou já tem.
 * Puro (sem servidor): a tela importa daqui.
 */

/** Teto de fatos por viagem. */
export const MAX_FACTS = 30;

export const FactTextSchema = z.string().trim().min(1).max(200);

export const TravelerFactSchema = z.object({
  id: z.string().min(1).max(60),
  text: FactTextSchema,
  /** Quando foi registrado (ISO). */
  at: z.string().max(40),
});
export type TravelerFact = z.infer<typeof TravelerFactSchema>;

/** Id novo "f1", "f2"… que não colide com os existentes. */
export function newFactId(existing: string[]): string {
  const taken = new Set(existing);
  let n = 1;
  while (taken.has(`f${n}`)) n++;
  return `f${n}`;
}

/** Chave de comparação: mesmo texto sem diferença de maiúsculas nem de espaços. */
export const factKey = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Já existe um fato com este texto (sem diferença de maiúsculas/espaços)? */
export function hasFact(facts: readonly TravelerFact[], text: string): boolean {
  const k = factKey(text);
  return facts.some((f) => factKey(f.text) === k);
}

/**
 * Acrescenta fatos ao fim da lista: texto repetido (ou repetido no próprio lote) é ignorado; o que passar do teto também.
 * Devolve a lista nova e quantos foram descartados pelo teto.
 */
export function addFacts(facts: readonly TravelerFact[], texts: readonly string[], at: string): { facts: TravelerFact[]; dropped: number } {
  const out = [...facts];
  let dropped = 0;
  for (const raw of texts) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || hasFact(out, text)) continue;
    if (out.length >= MAX_FACTS) {
      dropped++;
      continue;
    }
    out.push({ id: newFactId(out.map((f) => f.id)), text, at });
  }
  return { facts: out, dropped };
}

/** Uma linha por fato para o bloco de dados do prompt: o id (é o que vai em removeFact) e o texto numa linha só. */
export function factLines(facts: readonly TravelerFact[], flat: (t: string, max: number) => string): string[] {
  return facts.map((f) => `- ${flat(f.id, 60)}: ${flat(f.text, 200)}`);
}
