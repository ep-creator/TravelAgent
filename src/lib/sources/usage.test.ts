import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getUsage, localUsage, recordLocalSearch, resetUsageCache } from "./usage";

let dir: string;
let file: string;
let savedKey: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "usage-test-"));
  file = join(dir, "serp-usage.json");
  savedKey = process.env.SERP_API_API_KEY;
  process.env.SERP_API_API_KEY = "segredo123";
  resetUsageCache();
});

afterEach(async () => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  await rm(dir, { recursive: true, force: true });
});

const account = { this_month_usage: 42, searches_per_month: 250, total_searches_left: 208 };
const accountFetch = () => vi.fn(async () => Response.json(account));

describe("contador local", () => {
  it("conta por mês", async () => {
    const jan = () => Date.UTC(2026, 0, 15);
    const feb = () => Date.UTC(2026, 1, 1);
    await recordLocalSearch(jan, file);
    await recordLocalSearch(jan, file);
    await recordLocalSearch(feb, file);
    expect(await localUsage(jan, file)).toBe(2);
    expect(await localUsage(feb, file)).toBe(1);
    expect(await localUsage(() => Date.UTC(2026, 2, 1), file)).toBe(0);
  });

  it("arquivo corrompido conta como zero e não é sobrescrito", async () => {
    await writeFile(file, "lixo", "utf8");
    expect(await localUsage(Date.now, file)).toBe(0);
    await recordLocalSearch(Date.now, file);
    expect(await readFile(file, "utf8")).toBe("lixo");
  });

  it("20 gravações simultâneas resultam em 20, sem arquivo temporário sobrando", async () => {
    await Promise.all(Array.from({ length: 20 }, () => recordLocalSearch(Date.now, file)));
    expect(await localUsage(Date.now, file)).toBe(20);
    expect(await readdir(dir)).toEqual(["serp-usage.json"]);
  });
});

describe("getUsage", () => {
  it("lê account.json", async () => {
    expect(await getUsage(accountFetch(), { usageFile: file })).toEqual({ used: 42, limit: 250, left: 208, source: "account" });
  });

  it("devolve null sem chave, sem chamar fetch", async () => {
    delete process.env.SERP_API_API_KEY;
    const f = accountFetch();
    expect(await getUsage(f, { usageFile: file })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("cacheia por 5 minutos", async () => {
    const f = accountFetch();
    let t = 0;
    const opts = { usageFile: file, now: () => t };
    await getUsage(f, opts);
    t = 5 * 60_000 - 1;
    await getUsage(f, opts);
    expect(f).toHaveBeenCalledTimes(1);
    t = 5 * 60_000;
    await getUsage(f, opts);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("com falha usa o contador local", async () => {
    await recordLocalSearch(Date.now, file);
    await recordLocalSearch(Date.now, file);
    const boom = vi.fn(async () => {
      throw new Error("rede caiu");
    }) as unknown as typeof fetch;
    expect(await getUsage(boom, { usageFile: file })).toEqual({ used: 2, limit: 250, left: 248, source: "local" });
  });

  it("resposta sem os campos esperados cai no contador local", async () => {
    const f = vi.fn(async () => Response.json({ foo: 1 }));
    expect(await getUsage(f, { usageFile: file })).toMatchObject({ source: "local", used: 0 });
  });

  it("exige números nos campos (string cai no contador local)", async () => {
    const f = vi.fn(async () => Response.json({ this_month_usage: "42", searches_per_month: "250", total_searches_left: "208" }));
    expect(await getUsage(f, { usageFile: file })).toMatchObject({ source: "local" });
  });

  it("memoriza o fallback local por 60 s", async () => {
    const boom = vi.fn(async () => {
      throw new Error("rede caiu");
    }) as unknown as typeof fetch;
    let t = 0;
    const opts = { usageFile: file, now: () => t };
    await getUsage(boom, opts);
    t = 59_999;
    await getUsage(boom, opts);
    expect(boom).toHaveBeenCalledTimes(1);
    t = 60_000;
    await getUsage(boom, opts);
    expect(boom).toHaveBeenCalledTimes(2);
  });
});
