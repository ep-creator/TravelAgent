import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataPath } from "../data-dir";
import { recordLocalSearch } from "./usage";
import type { Locale } from "@/lib/i18n/locale";

export { SOURCES, type Source } from "./source";

export const SERP_CACHE_MS = 21_600_000;
export const SERP_TIMEOUT_MS = 20_000;
const SERP_URL = "https://serpapi.com/search.json";

/**
 * Teto de buscas na rede por chamada. Com `parent` (o teto do turno), cada busca conta nos dois e vale o menor:
 * quando um deles acaba, `take` recusa.
 */
export class SearchBudget {
  private count = 0;
  constructor(
    private readonly max: number,
    private readonly parent?: SearchBudget,
  ) {}
  get used(): number {
    return this.count;
  }
  get remaining(): number {
    const own = Math.max(0, this.max - this.count);
    return this.parent ? Math.min(own, this.parent.remaining) : own;
  }
  take(): boolean {
    if (this.count >= this.max) return false;
    if (this.parent && !this.parent.take()) return false;
    this.count += 1;
    return true;
  }
}

/** Vez de uma busca na fila de quem pode gastar o teto: espera `wait` e avisa em `done` que já se decidiu. */
export type SearchTurn = { wait: Promise<unknown>; done: () => void };

/**
 * Uma vez para cada busca paralela, na ordem da prioridade: só a decisão de gastar espera as anteriores;
 * as idas à rede continuam juntas. Sem isso, com o teto no fim, leva a busca quem lê o cache mais rápido.
 */
export function searchTurns(count: number): SearchTurn[] {
  const decided: Promise<void>[] = [];
  return Array.from({ length: count }, () => {
    const wait = Promise.all(decided);
    let done = () => {};
    decided.push(new Promise((resolve) => (done = resolve)));
    return { wait, done };
  });
}

export type SerpResult =
  | { ok: true; data: unknown; cached: boolean; fetchedAt: string }
  | { ok: false; reason: "no-key" | "budget" | "quota" | "timeout" | "empty" | "error" | "aborted"; message: string };

type Params = Record<string, string | number | boolean>;
type Ctx = {
  budget: SearchBudget;
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  now?: () => number;
  /** Onde fica o contador local (padrão: .data/serp-usage.json). */
  usageFile?: string;
  /** A pessoa clicou em Parar: a busca nem começa, ou o fetch é abortado. */
  signal?: AbortSignal;
  /** Idioma dos resultados: em inglês, `hl` vira "en" (o mercado, `gl`, não muda). */
  locale?: Locale;
  /** A vez desta busca entre outras paralelas (ver `searchTurns`); quem a criou chama `done` ao terminar, por garantia. */
  turn?: SearchTurn;
};

const fail = (reason: Exclude<SerpResult, { ok: true }>["reason"], message: string): SerpResult => ({ ok: false, reason, message });

function cacheKey(params: Params): string {
  const entries = Object.entries(params)
    .filter(([k]) => k !== "api_key")
    .map(([k, v]) => [k, String(v)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha1").update(JSON.stringify(entries)).digest("hex");
}

type Cached = { empty: true } | { empty: false; data: unknown; fetchedAt: string };

const EMPTY_MESSAGE = "A SerpApi não encontrou resultados para esta busca.";
const ABORTED = (): SerpResult => fail("aborted", "Busca interrompida.");

async function readCache(file: string, now: number): Promise<Cached | null> {
  try {
    const raw = JSON.parse(await readFile(file, "utf8"));
    const at = typeof raw?.fetchedAt === "string" ? Date.parse(raw.fetchedAt) : NaN;
    if (!Number.isFinite(at) || now - at >= SERP_CACHE_MS || now < at) return null;
    if (raw.empty === true) return { empty: true };
    if (!("data" in raw)) return null;
    return { empty: false, data: raw.data, fetchedAt: raw.fetchedAt };
  } catch {
    return null;
  }
}

let tmpCounter = 0;

/** Grava por arquivo temporário + rename; falha aqui não derruba a busca (cache é otimização). */
async function writeCache(dir: string, file: string, payload: unknown): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${tmpCounter++}.tmp`;
    await writeFile(tmp, JSON.stringify(payload), "utf8");
    await rename(tmp, file);
  } catch {
    // ignorado de propósito
  }
}

const inflight = new Map<string, Promise<SerpResult>>();

/** Busca na SerpApi com cache em disco, teto por esqueleto e falhas sem vazar a chave. */
export async function serpSearch(params: Params, ctx: Ctx): Promise<SerpResult> {
  if (ctx.locale === "en" && "hl" in params) params = { ...params, hl: "en" };
  const key = process.env.SERP_API_API_KEY;
  if (!key) return fail("no-key", "Falta SERP_API_API_KEY no .env.local.");
  if (ctx.signal?.aborted) return ABORTED();

  const dir = ctx.cacheDir ?? dataPath("serp-cache");
  const file = join(dir, `${cacheKey(params)}.json`);

  // com sinal, a busca é só desta chamada: Parar não pode abortar a de outra conversa
  const running = ctx.signal ? undefined : inflight.get(file);
  if (running) {
    ctx.turn?.done();
    return running;
  }
  if (ctx.signal) return run(params, ctx, key, dir, file);
  const p = run(params, ctx, key, dir, file).finally(() => inflight.delete(file));
  inflight.set(file, p);
  return p;
}

async function run(params: Params, ctx: Ctx, key: string, dir: string, file: string): Promise<SerpResult> {
  const now = ctx.now ?? Date.now;

  const hit = await readCache(file, now());
  if (hit) {
    ctx.turn?.done();
    return hit.empty ? fail("empty", EMPTY_MESSAGE) : { ok: true, data: hit.data, cached: true, fetchedAt: hit.fetchedAt };
  }

  await ctx.turn?.wait;
  if (ctx.signal?.aborted) return ABORTED();
  const allowed = ctx.budget.take();
  ctx.turn?.done();
  if (!allowed) return fail("budget", "Limite de buscas deste roteiro atingido.");

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (k !== "api_key") search.set(k, String(v));
  search.set("api_key", key);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERP_TIMEOUT_MS);
  const timeout = () => fail("timeout", "A SerpApi demorou demais para responder.");
  try {
    const signal = ctx.signal ? AbortSignal.any([controller.signal, ctx.signal]) : controller.signal;
    const res = await (ctx.fetchImpl ?? fetch)(`${SERP_URL}?${search}`, { signal });
    if (res.status === 429) return fail("quota", "A cota de buscas da SerpApi acabou.");
    const body: unknown = await res.json().catch(() => null);
    if (ctx.signal?.aborted) return ABORTED();
    if (controller.signal.aborted) return timeout();
    const apiError = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : null;
    if (apiError && /run out of searches/i.test(apiError)) return fail("quota", "A cota de buscas da SerpApi acabou.");
    if (apiError && /hasn.?t returned any results/i.test(apiError)) {
      await writeCache(dir, file, { fetchedAt: new Date(now()).toISOString(), empty: true });
      return fail("empty", EMPTY_MESSAGE);
    }
    if (!res.ok) return fail("error", `A SerpApi respondeu com erro (HTTP ${res.status}).`);
    if (apiError || body === null) return fail("error", "A SerpApi não devolveu resultados.");

    const fetchedAt = new Date(now()).toISOString();
    await writeCache(dir, file, { fetchedAt, data: body });
    await recordLocalSearch(now, ctx.usageFile).catch(() => {});
    return { ok: true, data: body, cached: false, fetchedAt };
  } catch (err) {
    if (ctx.signal?.aborted) return ABORTED();
    if (controller.signal.aborted) {
      console.error("[serpapi] timeout");
      return timeout();
    }
    // Registra só o texto do erro, sem URL nem chave (nem a versão codificada dela).
    const text = (err instanceof Error ? err.message : "erro desconhecido")
      .split(key)
      .join("***")
      .split(encodeURIComponent(key))
      .join("***")
      .replace(/https?:\/\/\S+/g, "<url>");
    console.error("[serpapi]", text);
    return fail("error", "Não foi possível consultar a SerpApi.");
  } finally {
    clearTimeout(timer);
  }
}
