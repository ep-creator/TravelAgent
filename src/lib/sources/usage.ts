import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { dataPath } from "../data-dir";

export const SERP_MONTHLY_LIMIT = 250;
const USAGE_TTL_MS = 5 * 60_000;
const ACCOUNT_URL = "https://serpapi.com/account.json";

export type Usage = { used: number; limit: number; left: number; source: "account" | "local" };

type Opts = { usageFile?: string; now?: () => number };

const defaultFile = () => dataPath("serp-usage.json");
const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);

/** `null` quando o arquivo existe mas não dá para ler (não deve ser sobrescrito). */
async function readMonths(file: string): Promise<Record<string, number> | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? {} : null;
  }
  try {
    const raw = JSON.parse(text);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, number>) : null;
  } catch {
    return null;
  }
}

let writeQueue: Promise<unknown> = Promise.resolve();
let tmpCounter = 0;

async function increment(now: () => number, file: string): Promise<void> {
  const months = await readMonths(file);
  if (!months) return; // arquivo ilegível: não regrava por cima
  const key = monthOf(now());
  const current = Number(months[key]);
  months[key] = (Number.isFinite(current) ? current : 0) + 1;
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${tmpCounter++}.tmp`;
  await writeFile(tmp, JSON.stringify(months), "utf8");
  await rename(tmp, file);
}

/** Soma uma busca ao contador local do mês (`YYYY-MM`). Gravações são serializadas e atômicas. */
export function recordLocalSearch(now: () => number = Date.now, file: string = defaultFile()): Promise<void> {
  const run = writeQueue.then(() => increment(now, file));
  writeQueue = run.catch(() => {});
  return run;
}

/** Buscas feitas neste app no mês corrente. */
export async function localUsage(now: () => number = Date.now, file: string = defaultFile()): Promise<number> {
  const n = Number((await readMonths(file))?.[monthOf(now())]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const LOCAL_TTL_MS = 60_000;
let memo: { at: number; value: Usage } | null = null;
let localMemo: { at: number; value: Usage } | null = null;

/** Só para testes. */
export function resetUsageCache(): void {
  memo = null;
  localMemo = null;
}

/** Uso da conta SerpApi (account.json não gasta busca); cai no contador local se falhar. `null` sem chave. */
export async function getUsage(fetchImpl: typeof fetch = fetch, opts: Opts = {}): Promise<Usage | null> {
  const key = process.env.SERP_API_API_KEY;
  if (!key) return null;
  const now = opts.now ?? Date.now;
  if (memo && now() - memo.at < USAGE_TTL_MS) return memo.value;
  if (localMemo && now() - localMemo.at < LOCAL_TTL_MS) return localMemo.value;

  try {
    const res = await fetchImpl(`${ACCOUNT_URL}?api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as Record<string, unknown>;
    const used = body.this_month_usage;
    const limit = body.searches_per_month;
    const left = body.total_searches_left;
    if (typeof used !== "number" || typeof limit !== "number" || typeof left !== "number") {
      throw new Error("account.json sem os campos esperados");
    }
    const value: Usage = { used, limit, left, source: "account" };
    memo = { at: now(), value };
    return value;
  } catch {
    // Sem log: a mensagem do erro poderia carregar a URL com a chave.
    const used = await localUsage(now, opts.usageFile);
    const value: Usage = { used, limit: SERP_MONTHLY_LIMIT, left: Math.max(0, SERP_MONTHLY_LIMIT - used), source: "local" };
    localMemo = { at: now(), value };
    return value;
  }
}
