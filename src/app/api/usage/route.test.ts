import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";
import { resetUsageCache } from "@/lib/sources/usage";

let savedKey: string | undefined;

beforeEach(() => {
  savedKey = process.env.SERP_API_API_KEY;
  resetUsageCache();
});

afterEach(() => {
  if (savedKey === undefined) delete process.env.SERP_API_API_KEY;
  else process.env.SERP_API_API_KEY = savedKey;
  vi.unstubAllGlobals();
});

describe("GET /api/usage", () => {
  it("devolve o uso da conta sem expor a chave no corpo nem nos headers", async () => {
    process.env.SERP_API_API_KEY = "segredo123";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ this_month_usage: 10, searches_per_month: 250, total_searches_left: 240, api_key: "segredo123" })));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ used: 10, limit: 250, left: 240, source: "account" });
    expect(body).not.toContain("segredo123");
    expect(JSON.stringify([...res.headers])).not.toContain("segredo123");
  });

  it("204 sem chave", async () => {
    delete process.env.SERP_API_API_KEY;
    const res = await GET();
    expect(res.status).toBe(204);
  });
});
