import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SearchBudget, SERP_CACHE_MS, serpSearch } from "./serpapi";

const okFetch = (body: unknown = { ok: 1 }, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

let dir: string;
let usageFile: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "serp-test-"));
  usageFile = join(dir, "usage.json");
  savedKey = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const ctx = (extra: Partial<Parameters<typeof serpSearch>[1]> = {}) => ({
  budget: new SearchBudget(10),
  cacheDir: join(dir, "cache"),
  usageFile,
  ...extra,
});

describe("teto do turno e Parar", () => {
  it("SearchBudget com o teto do turno: vale o menor dos dois", () => {
    const turn = new SearchBudget(3);
    const a = new SearchBudget(2, turn);
    expect(a.remaining).toBe(2);
    expect([a.take(), a.take(), a.take()]).toEqual([true, true, false]);
    expect(turn.used).toBe(2);
    const b = new SearchBudget(6, turn);
    expect(b.remaining).toBe(1);
    expect([b.take(), b.take()]).toEqual([true, false]);
    expect(b.used).toBe(1);
    expect(turn.remaining).toBe(0);
  });

  it("sinal já abortado: não busca nem gasta o teto", async () => {
    const fetchImpl = okFetch();
    const budget = new SearchBudget(10);
    const r = await serpSearch({ engine: "google_hotels", q: "parado" }, ctx({ fetchImpl, budget, signal: AbortSignal.abort() }));
    expect(r).toMatchObject({ ok: false, reason: "aborted" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(budget.used).toBe(0);
  });

  it("Parar no meio da busca: o fetch recebe o sinal e é abortado", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener("abort", () => reject(new DOMException("parado", "AbortError")));
        }),
    );
    const p = serpSearch({ engine: "google_hotels", q: "no meio" }, ctx({ fetchImpl: fetchImpl as unknown as typeof fetch, signal: controller.signal }));
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalled(), { timeout: 30_000 });
    controller.abort();
    expect(await p).toMatchObject({ ok: false, reason: "aborted" });
    expect(seen?.aborted).toBe(true);
  });
});

describe("serpSearch", () => {
  it("repete a mesma busca a partir do cache sem gastar fetch nem teto", async () => {
    const fetchImpl = okFetch({ a: 1 });
    const budget = new SearchBudget(10);
    const a = await serpSearch({ engine: "google_flights", q: "x" }, ctx({ fetchImpl, budget }));
    const b = await serpSearch({ engine: "google_flights", q: "x" }, ctx({ fetchImpl, budget }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.used).toBe(1);
    expect(a).toMatchObject({ ok: true, cached: false, data: { a: 1 } });
    expect(b).toMatchObject({ ok: true, cached: true, data: { a: 1 } });
  });

  it("expira o cache depois de SERP_CACHE_MS", async () => {
    const fetchImpl = okFetch();
    let t = 1_000_000;
    const c = ctx({ fetchImpl, now: () => t });
    await serpSearch({ q: "x" }, c);
    t += SERP_CACHE_MS - 1;
    expect(await serpSearch({ q: "x" }, c)).toMatchObject({ cached: true });
    t += 1;
    expect(await serpSearch({ q: "x" }, c)).toMatchObject({ cached: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("sem chave devolve no-key sem chamar fetch", async () => {
    delete process.env.SERP_API_API_KEY;
    const fetchImpl = okFetch();
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl }))).toMatchObject({ ok: false, reason: "no-key" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("HTTP 429 vira quota", async () => {
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl: okFetch({}, 429) }))).toMatchObject({ ok: false, reason: "quota" });
  });

  it("corpo com 'run out of searches' vira quota", async () => {
    const fetchImpl = okFetch({ error: "Your account has run out of searches." });
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl }))).toMatchObject({ ok: false, reason: "quota" });
  });

  it("outros erros viram error e não gravam cache", async () => {
    const fetchImpl = okFetch({ error: "Invalid API key." });
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl }))).toMatchObject({ ok: false, reason: "error" });
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl: okFetch({}, 500) }))).toMatchObject({ ok: false, reason: "error" });
    await expect(readdir(join(dir, "cache"))).rejects.toThrow();
  });

  it("fetch que não responde em 20 s vira timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchImpl = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    ) as unknown as typeof fetch;
    const p = serpSearch({ q: "x" }, ctx({ fetchImpl }));
    // a leitura do cache é I/O real: espera o fetch começar antes de avançar o relógio
    while (vi.mocked(fetchImpl).mock.calls.length === 0) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(19_999);
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ ok: false, reason: "timeout" });
  });

  it("SearchBudget(1): a segunda busca diferente vira budget sem fetch", async () => {
    const fetchImpl = okFetch();
    const budget = new SearchBudget(1);
    expect(await serpSearch({ q: "a" }, ctx({ fetchImpl, budget }))).toMatchObject({ ok: true });
    expect(await serpSearch({ q: "b" }, ctx({ fetchImpl, budget }))).toMatchObject({ ok: false, reason: "budget" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.used).toBe(1);
  });

  it("a message de erro nunca contém a chave, nem quando o fetch lança com a URL", async () => {
    const leaky = vi.fn(async (url: unknown) => {
      throw new Error(`falhou em ${String(url)} com segredo123`);
    }) as unknown as typeof fetch;
    const cases = [
      await serpSearch({ q: "1" }, ctx({ fetchImpl: leaky })),
      await serpSearch({ q: "2" }, ctx({ fetchImpl: okFetch({}, 429) })),
      await serpSearch({ q: "3" }, ctx({ fetchImpl: okFetch({ error: "bad segredo123" }) })),
      await serpSearch({ q: "4" }, ctx({ fetchImpl: okFetch({}, 500) })),
    ];
    for (const r of cases) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).not.toContain("segredo123");
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("segredo123");
  });

  it("a chave do cache ignora api_key", async () => {
    const fetchImpl = okFetch();
    await serpSearch({ q: "x", api_key: "um" }, ctx({ fetchImpl }));
    const b = await serpSearch({ q: "x", api_key: "outro" }, ctx({ fetchImpl }));
    expect(b).toMatchObject({ cached: true });
    expect(await readdir(join(dir, "cache"))).toHaveLength(1);
  });

  it("não envia a chave de fora no cache em disco", async () => {
    await serpSearch({ q: "x" }, ctx({ fetchImpl: okFetch() }));
    const { readFile } = await import("node:fs/promises");
    const [f] = await readdir(join(dir, "cache"));
    expect(await readFile(join(dir, "cache", f), "utf8")).not.toContain("segredo123");
  });

  it("arquivo de cache corrompido conta como ausente", async () => {
    const fetchImpl = okFetch({ fresh: true });
    await serpSearch({ q: "x" }, ctx({ fetchImpl }));
    const [f] = await readdir(join(dir, "cache"));
    await writeFile(join(dir, "cache", f), "{ não é json", "utf8");
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl }))).toMatchObject({ ok: true, cached: false, data: { fresh: true } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("busca bem-sucedida incrementa o contador local", async () => {
    const { localUsage } = await import("./usage");
    await serpSearch({ q: "x" }, ctx({ fetchImpl: okFetch() }));
    await serpSearch({ q: "x" }, ctx({ fetchImpl: okFetch() }));
    expect(await localUsage(Date.now, usageFile)).toBe(1);
  });

  it("duas buscas simultâneas iguais fazem 1 fetch e 1 take", async () => {
    const fetchImpl = okFetch({ a: 1 });
    const budget = new SearchBudget(10);
    const [a, b] = await Promise.all([
      serpSearch({ q: "x" }, ctx({ fetchImpl, budget })),
      serpSearch({ q: "x" }, ctx({ fetchImpl, budget })),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.used).toBe(1);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true });
    expect(await readdir(join(dir, "cache"))).toHaveLength(1);
  });

  it("'Google hasn't returned any results' vira empty e é cacheado como vazio", async () => {
    const fetchImpl = okFetch({ error: "Google hasn't returned any results for this query." });
    const budget = new SearchBudget(10);
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl, budget }))).toMatchObject({ ok: false, reason: "empty" });
    expect(await serpSearch({ q: "x" }, ctx({ fetchImpl, budget }))).toMatchObject({ ok: false, reason: "empty" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(budget.used).toBe(1);
    expect(await readdir(join(dir, "cache"))).toHaveLength(1);
  });

  it("o vazio também expira com o cache", async () => {
    const fetchImpl = okFetch({ error: "Google hasn't returned any results for this query." });
    let t = 1_000_000;
    const c = ctx({ fetchImpl, now: () => t });
    await serpSearch({ q: "x" }, c);
    t += SERP_CACHE_MS;
    await serpSearch({ q: "x" }, c);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("2 e '2' dão a mesma chave de cache", async () => {
    const fetchImpl = okFetch();
    await serpSearch({ adults: 2 }, ctx({ fetchImpl }));
    expect(await serpSearch({ adults: "2" }, ctx({ fetchImpl }))).toMatchObject({ cached: true });
  });

  it("abort durante res.json() vira timeout", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const res = new Response("{}", { status: 200 });
      res.json = () =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      return res;
    }) as unknown as typeof fetch;
    const p = serpSearch({ q: "x" }, ctx({ fetchImpl }));
    while (vi.mocked(fetchImpl).mock.calls.length === 0) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await p).toMatchObject({ ok: false, reason: "timeout" });
  });

  it("busca que vai à rede e falha consome o teto", async () => {
    const boom = vi.fn(async () => {
      throw new Error("rede caiu");
    }) as unknown as typeof fetch;
    const fetchImpl = okFetch();
    const budget = new SearchBudget(1);
    expect(await serpSearch({ q: "a" }, ctx({ fetchImpl: boom, budget }))).toMatchObject({ ok: false, reason: "error" });
    expect(await serpSearch({ q: "b" }, ctx({ fetchImpl, budget }))).toMatchObject({ ok: false, reason: "budget" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("o log não vaza a chave nem a versão codificada dela", async () => {
    process.env.SERP_API_API_KEY = "a b&c";
    const leaky = vi.fn(async () => {
      throw new Error("falhou com a%20b%26c e a b&c");
    }) as unknown as typeof fetch;
    await serpSearch({ q: "x" }, ctx({ fetchImpl: leaky }));
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("a%20b%26c");
    expect(logged).not.toContain("a b&c");
  });
});
