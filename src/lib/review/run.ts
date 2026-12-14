import { google } from "@ai-sdk/google";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { line, reviewTripSummary } from "@/lib/agent/trip-summary";
import type { Locale } from "@/lib/i18n/locale";
import type { Trip } from "@/lib/trip/schema";
import { CHECKLIST } from "./checklist.text";
import { isHttp, MAX_SOURCE_TITLE, MAX_SOURCES, MAX_URL, reviewSources } from "./cite";
import { enforcePolicy } from "./policy";
import { REVIEW_TEXT } from "./run.text";
import { salvage } from "./salvage";
import type { ReviewFinding } from "./schema";
import { isRedirectUrl, resolveSources, type Source } from "./sources";

/** Teto de achados aceitos do modelo por rodada (a política ainda corta para 8). */
const MAX_MODEL_FINDINGS = 12;
/** Teto de itens brutos olhados na resposta do modelo (o resto nem é validado). */
const MAX_RAW_ITEMS = 30;
/** Teto das notas da pesquisa no prompt do passo 2. */
const MAX_NOTES = 6000;
/** Teto de ids dispensados no prompt (o código descarta todos, estejam no prompt ou não). */
const MAX_DISMISSED = 40;
/** Teto de cada linha de nota da pesquisa. */
const MAX_NOTE_LINE = 600;

/**
 * O que o modelo devolve no passo 2: uma lista de qualquer coisa (decisão R4). Cada item é validado no código, um por
 * um, para um item ruim não derrubar os outros; sem `.max`, o teto é cortado aqui. O esquema NÃO vai ao Gemini
 * (`structuredOutputs: false`): a decodificação presa a `items: {}` saía com chaves lixo e parava em 1–2 itens
 * (diagnosis.md, RC1). O Gemini ainda responde JSON (responseMimeType) e o SDK confere o formato de cima.
 */
const ModelOutputSchema = z.object({ findings: z.array(z.unknown()) });

/**
 * Notas da pesquisa dentro de um bloco de dados: uma linha por nota, cada uma com espaços colapsados e prefixo "- "
 * (nenhuma linha começa como título nem como instrução), sem aspas triplas (não fecha o bloco) e cortado no total.
 */
const notesBlock = (t: string, max: number) => {
  const out: string[] = [];
  let used = 0;
  for (const raw of t.split(/\r?\n/)) {
    const l = line(raw, MAX_NOTE_LINE);
    if (!l) continue;
    const entry = `- ${l}`;
    if (used + entry.length + 1 > max) break;
    out.push(entry);
    used += entry.length + 1;
  }
  return out.join("\n");
};

/**
 * A revisão "viajante experiente" da viagem pronta, em dois passos:
 * 1. pesquisa na web (busca do Google) com o checklist e o bloco de dados da viagem: notas curtas com URL;
 * 2. estrutura: as notas e as fontes viram achados (esquema frouxo, validados um a um no código).
 * Depois a política (enforcePolicy) garante auto/ask/warn, o anti-ruído e o teto. Falha da pesquisa (rede, cota)
 * segue sem notas; falha do passo 2 lança (a rota trata); o pedido abortado lança.
 */
export async function runReview(o: {
  trip: Trip;
  model: LanguageModel;
  searchModel?: LanguageModel;
  locale: Locale;
  dismissed: string[];
  signal?: AbortSignal;
  now?: Date;
  /** Só para testes: o `fetch` que resolve os links temporários da busca. */
  fetch?: typeof fetch;
}): Promise<ReviewFinding[]> {
  const T = REVIEW_TEXT[o.locale];
  const today = T.today((o.now ?? new Date()).toISOString().slice(0, 10));
  const dismissed = o.dismissed.slice(0, MAX_DISMISSED).map((id) => `- ${line(id, 120)}`);
  const data = [
    `${T.data}:`,
    '"""',
    reviewTripSummary(o.trip, o.locale),
    ...(dismissed.length ? ["", `${T.dismissed}:`, ...dismissed] : []),
    '"""',
  ].join("\n");

  o.signal?.throwIfAborted();

  // 1. pesquisa
  let notes = "";
  let sources: Source[] = [];
  try {
    const r = await generateText({
      model: o.searchModel ?? o.model,
      system: `${T.research}\n\n${CHECKLIST[o.locale]}\n\n${today}`,
      prompt: data,
      tools: { google_search: google.tools.googleSearch({}) },
      abortSignal: o.signal,
      maxRetries: 1,
    });
    notes = r.text;
    const seen = new Set<string>();
    for (const s of r.sources) {
      if (s.sourceType !== "url" || !isHttp(s.url) || s.url.length > MAX_URL || seen.has(s.url)) continue;
      seen.add(s.url);
      sources.push({ url: s.url, title: line(s.title?.trim() || new URL(s.url).hostname, MAX_SOURCE_TITLE) });
      if (sources.length >= MAX_SOURCES) break;
    }
  } catch (e) {
    o.signal?.throwIfAborted();
    console.warn("[review] pesquisa indisponível; seguindo sem notas", (e as Error)?.message ?? e);
    notes = "";
    sources = [];
  }
  o.signal?.throwIfAborted();

  // links temporários da busca viram a URL legível do destino; o que não resolveu fica fora da lista
  const res = sources.some((s) => isRedirectUrl(s.url)) ? await resolveSources(sources, { fetch: o.fetch, signal: o.signal }) : null;
  if (res) sources = res.sources.filter((s) => s.url.length <= MAX_URL).concat(sources.filter((s) => isRedirectUrl(s.url) && !res.resolved.has(s.url)));
  o.signal?.throwIfAborted();

  // 2. estrutura
  const { listed, allowed, readable } = reviewSources(sources, notes);
  // o achado que cita o link temporário original sai com o destino resolvido
  for (const [from, to] of res?.resolved ?? []) if (!readable.has(from) && allowed.has(to)) readable.set(from, to);
  const known = new Map([...sources, ...listed].map((s) => [s.url, s.title]));
  // notas e fontes no mesmo bloco de dados (não são instruções)
  const research = notes.trim()
    ? [
        `${T.notes}:`,
        '"""',
        notesBlock(notes, MAX_NOTES),
        ...(listed.length ? ["", `${T.sources}:`, ...listed.map((s) => `- ${line(s.url, MAX_URL)} — ${s.title}`)] : []),
        '"""',
        ...(listed.length ? [] : [T.noSources]),
      ].join("\n")
    : T.noNotes;
  const { output } = await generateText({
    model: o.model,
    system: `${T.structure}\n\n${CHECKLIST[o.locale]}\n\n${today}`,
    prompt: `${data}\n\n${research}`,
    output: Output.object({ schema: ModelOutputSchema }),
    // sem decodificação presa ao esquema (RC1): o JSON livre traz todos os itens; o código valida um a um
    providerOptions: { google: { structuredOutputs: false } },
    abortSignal: o.signal,
    maxRetries: 1,
  });

  const findings = output.findings
    .slice(0, MAX_RAW_ITEMS)
    .map((raw) => salvage(raw, known, allowed, readable))
    .filter((f): f is ReviewFinding => f !== null)
    .slice(0, MAX_MODEL_FINDINGS);
  return enforcePolicy(findings, { dismissed: o.dismissed, trip: o.trip });
}
