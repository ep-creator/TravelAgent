import { describe, expect, it, vi } from "vitest";
import { isFetchable, isRedirectUrl, resolveSources } from "./sources";

const R = (id: string) => `https://vertexaisearch.cloud.google.com/grounding-api-redirect/${id}`;
const asFetch = (f: unknown) => f as typeof fetch;
const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

describe("resolveSources", () => {
  it("resolve o 302 lendo o Location, com redirect manual e título = domínio do destino", async () => {
    const f = vi.fn(async () => redirect("https://www.kunsthaus.ch/en/visit/"));
    const { sources, resolved } = await resolveSources([{ url: R("a"), title: "kunsthaus.ch" }], { fetch: asFetch(f) });
    expect(sources).toEqual([{ url: "https://www.kunsthaus.ch/en/visit/", title: "kunsthaus.ch" }]);
    expect(resolved.get(R("a"))).toBe("https://www.kunsthaus.ch/en/visit/");
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0]).toEqual([R("a"), expect.objectContaining({ method: "HEAD", redirect: "manual" })]);
  });

  it("ignora destino que não é http(s), com usuário/senha ou o próprio host de redirecionamento", async () => {
    for (const loc of ["javascript:alert(1)", "ftp://x.example/a", "https://u:p@x.example/a", R("outro")]) {
      const f = vi.fn(async () => redirect(loc));
      const { sources } = await resolveSources([{ url: R("a"), title: "x" }], { fetch: asFetch(f) });
      expect(sources).toEqual([]);
      expect(f).toHaveBeenCalledTimes(1); // nunca segue o destino
    }
  });

  it("host diferente não recebe pedido (passa como está); host parecido também não", async () => {
    const f = vi.fn(async () => redirect("https://x.example/"));
    const { sources } = await resolveSources(
      [
        { url: "https://example.com/p", title: "example.com" },
        { url: "https://vertexaisearch.cloud.google.com.evil.example/a", title: "evil" },
      ],
      { fetch: asFetch(f) },
    );
    expect(f).not.toHaveBeenCalled();
    expect(sources.map((s) => s.url)).toEqual(["https://example.com/p", "https://vertexaisearch.cloud.google.com.evil.example/a"]);
  });

  it("respeita o tempo limite por pedido", async () => {
    const f = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("abort")))));
    const t0 = Date.now();
    const { sources } = await resolveSources([{ url: R("a"), title: "x" }], { fetch: asFetch(f), timeoutMs: 30 });
    expect(sources).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("respeita o tempo total mesmo com fetch que ignora o sinal", async () => {
    const f = vi.fn(() => new Promise<Response>(() => {}));
    const urls = Array.from({ length: 20 }, (_, i) => ({ url: R(String(i)), title: "x" }));
    const t0 = Date.now();
    const { sources } = await resolveSources(urls, { fetch: asFetch(f), timeoutMs: 40, totalMs: 100 });
    expect(sources).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("cai para GET em 405 e quando o HEAD não traz Location", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      calls.push(init?.method ?? "");
      return init?.method === "HEAD" ? new Response(null, { status: 405 }) : redirect("https://sbb.ch/x");
    });
    const a = await resolveSources([{ url: R("a"), title: "sbb.ch" }], { fetch: asFetch(f) });
    expect(a.sources[0].url).toBe("https://sbb.ch/x");
    expect(calls).toEqual(["HEAD", "GET"]);

    const g = vi.fn(async (_u: unknown, init?: RequestInit) => (init?.method === "HEAD" ? new Response(null, { status: 200 }) : redirect("https://sbb.ch/y")));
    const b = await resolveSources([{ url: R("b"), title: "sbb.ch" }], { fetch: asFetch(g) });
    expect(b.sources[0].url).toBe("https://sbb.ch/y");
  });

  it("no máximo 8 pedidos ao mesmo tempo", async () => {
    let now = 0;
    let peak = 0;
    const f = vi.fn(async () => {
      now++;
      peak = Math.max(peak, now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      return redirect("https://ok.example/");
    });
    const urls = Array.from({ length: 30 }, (_, i) => ({ url: R(String(i)), title: "x" }));
    await resolveSources(urls, { fetch: asFetch(f) });
    expect(f).toHaveBeenCalledTimes(30);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it("nunca devolve URL do host de redirecionamento", async () => {
    const f = vi.fn(async () => new Response(null, { status: 500 }));
    const { sources } = await resolveSources([{ url: R("a"), title: "x" }, { url: "https://ok.example/", title: "ok" }], { fetch: asFetch(f) });
    expect(sources.some((s) => isRedirectUrl(s.url))).toBe(false);
    expect(sources).toHaveLength(1);
  });

  it("nunca faz pedido com usuário/senha, porta ou http", async () => {
    const f = vi.fn(async () => redirect("https://x.example/"));
    const bad = [
      "https://user:pw@vertexaisearch.cloud.google.com/a",
      "https://vertexaisearch.cloud.google.com:8443/a",
      "http://vertexaisearch.cloud.google.com/a",
    ];
    const { sources } = await resolveSources(bad.map((url) => ({ url, title: "x" })), { fetch: asFetch(f) });
    expect(f).not.toHaveBeenCalled();
    expect(sources).toEqual([]);
    expect(isFetchable(R("a"))).toBe(true);
  });

  it("host com ponto final conta como o host de redirecionamento", async () => {
    expect(isRedirectUrl("https://vertexaisearch.cloud.google.com./a")).toBe(true);
    const f = vi.fn(async () => redirect("https://vertexaisearch.cloud.google.com./b"));
    const { sources } = await resolveSources([{ url: R("a"), title: "x" }], { fetch: asFetch(f) });
    expect(sources).toEqual([]);
  });

  it("o tempo total é duro mesmo com fetch que ignora o sinal", async () => {
    const f = vi.fn(() => new Promise<Response>(() => {}));
    const t0 = Date.now();
    await resolveSources([{ url: R("a"), title: "x" }], { fetch: asFetch(f), timeoutMs: 5000, totalMs: 60 });
    expect(Date.now() - t0).toBeLessThan(400);
  });

  it("o sinal externo aborta a resolução", async () => {
    const f = vi.fn(() => new Promise<Response>(() => {}));
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 30);
    const t0 = Date.now();
    const { sources } = await resolveSources([{ url: R("a"), title: "x" }], { fetch: asFetch(f), timeoutMs: 5000, totalMs: 5000, signal: ctl.signal });
    expect(sources).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(400);
  });

  it("fetch que lança de forma síncrona conta como falha", async () => {
    const f = vi.fn(() => {
      throw new Error("boom");
    });
    const { sources } = await resolveSources([{ url: R("a"), title: "x" }, { url: "https://ok.example/", title: "ok" }], { fetch: asFetch(f) });
    expect(sources.map((s) => s.url)).toEqual(["https://ok.example/"]);
  });
});
