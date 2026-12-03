import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildOverpassQuery, COOLDOWN_MS, haversineM, overpassEndpoints, resetServerHealth, searchOverpass, searchPlaces } from "./places";

beforeEach(() => resetServerHealth());

const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

const CENTER = { latitude: -8.0539, longitude: -34.8811 };

describe("haversineM", () => {
  it("mede distâncias em metros", () => {
    // 1 grau de latitude ≈ 111,2 km
    expect(haversineM({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeGreaterThan(111_000);
    expect(haversineM({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeLessThan(111_400);
    expect(haversineM(CENTER, CENTER)).toBe(0);
  });
});

describe("buildOverpassQuery", () => {
  it("inclui só os tipos pedidos, o raio e o centro", () => {
    const q = buildOverpassQuery({ ...CENTER, radiusM: 2500, kinds: ["food", "museum"] });
    expect(q).toContain('["amenity"="restaurant"]');
    expect(q).toContain('["tourism"="museum"]');
    expect(q).not.toContain('"cafe"');
    expect(q).toContain("(around:2500,-8.0539,-34.8811)");
    expect(q).toContain("out center tags");
    expect(q.startsWith("[out:json]")).toBe(true);
  });

  it("pede ao servidor no máximo 12 s, para sobrar tempo para um segundo servidor", () => {
    const q = buildOverpassQuery({ ...CENTER, radiusM: 2500, kinds: ["food"] });
    expect(q.startsWith("[out:json][timeout:12];")).toBe(true);
  });
});

describe("searchPlaces", () => {
  const elements = [
    // restaurante sem nada além do nome, perto
    { type: "node", id: 1, lat: -8.054, lon: -34.881, tags: { name: "Bode do Nô", amenity: "restaurant", cuisine: "regional" } },
    // museu famoso (wikidata), um pouco mais longe
    { type: "way", id: 2, center: { lat: -8.06, lon: -34.87 }, tags: { name: "Paço do Frevo", tourism: "museum", wikidata: "Q10345", website: "https://pacodofrevo.org.br" } },
    // sem nome: descartado
    { type: "node", id: 3, lat: -8.05, lon: -34.88, tags: { amenity: "cafe" } },
    // duplicado (mesmo nome e tipo): descartado
    { type: "node", id: 4, lat: -8.0541, lon: -34.8811, tags: { name: "Bode do Nô", amenity: "restaurant" } },
    // café com horário
    { type: "node", id: 5, lat: -8.055, lon: -34.882, tags: { name: "Café Castro", amenity: "cafe", opening_hours: "Mo-Fr 08:00-18:00" } },
  ];

  it("faz POST para o Overpass com a query em data=", async () => {
    const f = json({ elements: [] });
    await searchPlaces({ ...CENTER, radiusM: 1000, kinds: ["cafe"], limit: 5 }, f);
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [URL | string, RequestInit];
    expect(String(url)).toBe("https://overpass.openstreetmap.fr/api/interpreter");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toMatch(/^data=/);
  });

  it("converte, filtra, deduplica e ordena por notoriedade e distância", async () => {
    const r = await searchPlaces({ ...CENTER, radiusM: 3000, kinds: ["food", "cafe", "museum"], limit: 10 }, json({ elements }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.places.map((p) => p.name)).toEqual(["Paço do Frevo", "Café Castro", "Bode do Nô"]);
    expect(r.places[0]).toMatchObject({
      id: "osm:way/2",
      kind: "museum",
      latitude: -8.06,
      longitude: -34.87,
      website: "https://pacodofrevo.org.br",
      wikidata: "Q10345",
    });
    expect(r.places[2]).toMatchObject({ id: "osm:node/1", kind: "food", cuisine: "regional" });
    expect(r.places[1].openingHours).toBe("Mo-Fr 08:00-18:00");
    expect(r.places[2].distanceM).toBeLessThan(r.places[0].distanceM);
  });

  it("respeita o limite", async () => {
    const r = await searchPlaces({ ...CENTER, radiusM: 3000, kinds: ["food", "cafe", "museum"], limit: 1 }, json({ elements }));
    expect(r.ok && r.places.length).toBe(1);
  });

  const IN_ARGS = { ...CENTER, radiusM: 1000, kinds: ["food" as const], limit: 5 };

  it("tenta o próximo servidor quando um responde 429", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
    const r = await searchPlaces(IN_ARGS, f as never);
    expect(r.ok).toBe(true);
    expect(String(f.mock.calls[1][0])).not.toBe(String(f.mock.calls[0][0]));
  });

  it("todos falham: devolve o motivo real", async () => {
    const f = vi.fn(async () => new Response("", { status: 504 }));
    expect(await searchPlaces(IN_ARGS, f as never)).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (504).",
    });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("tempo esgotado em todos: avisa 'tempo esgotado'", async () => {
    const f = vi.fn(async () => {
      throw new DOMException("timeout", "TimeoutError");
    });
    expect(await searchPlaces(IN_ARGS, f as never)).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (tempo esgotado).",
    });
  });

  it("prazo vencido depois do 1º servidor: não tenta os outros", async () => {
    const f = vi.fn(async () => new Response("", { status: 504 }));
    const clock = vi.fn().mockReturnValueOnce(0).mockReturnValue(2000);
    expect(await searchPlaces(IN_ARGS, f as never, { deadline: 1000, now: clock })).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (504; tempo esgotado).",
    });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("prazo já vencido: nem chama o servidor", async () => {
    const f = vi.fn(async () => new Response("", { status: 504 }));
    const r = await searchPlaces(IN_ARGS, f as never, { deadline: 0, now: () => 1 });
    expect(r).toEqual({ ok: false, error: "OpenStreetMap indisponível (tempo esgotado)." });
    expect(f).not.toHaveBeenCalled();
  });

  it("servidor travado: a tentativa é cortada no prazo, não em 12 s", async () => {
    // fetch que só termina quando o sinal aborta
    const f = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
    );
    const t0 = Date.now();
    const r = await searchPlaces(IN_ARGS, f as never, { deadline: t0 + 120 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r).toEqual({ ok: false, error: "OpenStreetMap indisponível (tempo esgotado)." });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("erro de rede num servidor: tenta o próximo", async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
    expect((await searchPlaces(IN_ARGS, f as never)).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("400 não tenta outro servidor", async () => {
    const f = vi.fn(async () => new Response("", { status: 400 }));
    const r = await searchPlaces(IN_ARGS, f as never);
    expect(f).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ ok: false, error: "OpenStreetMap indisponível (400)." });
  });

  it("403 gira para o próximo servidor Overpass", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
    const r = await searchPlaces(IN_ARGS, f as never);
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("cada tentativa dura no máximo 12 s", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    try {
      await searchPlaces(IN_ARGS, json({ elements: [] }));
      expect(spy).toHaveBeenCalledWith(12000);
    } finally {
      spy.mockRestore();
    }
  });

  const overloaded = (remark = "runtime error: Query timed out in \"query\" at line 3 after 21 seconds.") =>
    new Response(JSON.stringify({ version: 0.6, elements: [], remark }), { status: 200 });

  it("200 com remark de tempo esgotado: tenta o próximo servidor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi
      .fn()
      .mockResolvedValueOnce(overloaded())
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
    const r = await searchPlaces(IN_ARGS, f as never);
    expect(r.ok && r.places.length).toBeGreaterThan(0);
    expect(f).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("200 com remark em todos os servidores: erro com o motivo", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const remarks = ["runtime error: Query timed out", "runtime error: Query run out of memory", "rate_limited"];
    const f = vi.fn(async () => overloaded(remarks.shift()));
    expect(await searchPlaces(IN_ARGS, f as never)).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (servidor excedeu o tempo da consulta).",
    });
    expect(f).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  it("200 com remark e com elementos: aproveita os elementos", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ elements, remark: "runtime error: Query timed out" })));
    const r = await searchPlaces(IN_ARGS, f as never);
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("200 com corpo que não é JSON: tenta o próximo servidor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("<html>Too busy</html>", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ elements })));
    expect((await searchPlaces(IN_ARGS, f as never)).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("junta os motivos distintos, na ordem", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(new Response("", { status: 429 }));
    expect(await searchPlaces(IN_ARGS, f as never)).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (429; tempo esgotado).",
    });
    const g = vi
      .fn()
      .mockResolvedValueOnce(new Response("<html>", { status: 200 }))
      .mockResolvedValueOnce(overloaded())
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await searchPlaces(IN_ARGS, g as never)).toEqual({
      ok: false,
      error: "OpenStreetMap indisponível (resposta inválida; servidor excedeu o tempo da consulta; falha de rede).",
    });
    warn.mockRestore();
  });

  it("manda User-Agent", async () => {
    const f = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ elements: [] })));
    await searchPlaces(IN_ARGS, f as never);
    const init = f.mock.calls[0][1] as unknown as RequestInit;
    const headers = new Headers(init.headers);
    expect(headers.get("user-agent")).toMatch(/^TravelAgent\//);
  });

  it("lê OVERPASS_URLS", () => {
    expect(overpassEndpoints(" a , b ")).toEqual(["a", "b"]);
    expect(overpassEndpoints(undefined)).toHaveLength(3);
    expect(overpassEndpoints("")[0]).toBe("https://overpass.openstreetmap.fr/api/interpreter");
  });

  it("servidor padrão em primeiro lugar é o francês", () => {
    expect(overpassEndpoints(undefined)[0]).toBe("https://overpass.openstreetmap.fr/api/interpreter");
  });

  describe("resfriamento", () => {
    const FR = "https://overpass.openstreetmap.fr/api/interpreter";
    const DE = "https://overpass-api.de/api/interpreter";
    const PC = "https://overpass.private.coffee/api/interpreter";
    const urlsOf = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => String((c as unknown[])[0]));
    const falhaFr = () =>
      vi.fn(async (u: unknown) => (String(u) === FR ? new Response("", { status: 429 }) : new Response(JSON.stringify({ elements: [] }))));

    it("pula o servidor que deu 429 na chamada seguinte e o traz de volta após 5 min", async () => {
      let t = 1_000_000;
      const now = () => t;
      const f1 = falhaFr();
      await searchPlaces(IN_ARGS, f1 as never, { now });
      expect(urlsOf(f1)).toEqual([FR, DE]);

      t += 60_000;
      const f2 = falhaFr();
      await searchPlaces(IN_ARGS, f2 as never, { now });
      expect(urlsOf(f2)).toEqual([DE]);

      t += COOLDOWN_MS;
      const f3 = falhaFr();
      await searchPlaces(IN_ARGS, f3 as never, { now });
      expect(urlsOf(f3)[0]).toBe(FR);
    });

    it("se todos estão resfriando, tenta todos mesmo assim", async () => {
      const now = () => 5_000_000;
      const f1 = vi.fn(async () => new Response("", { status: 503 }));
      await searchPlaces(IN_ARGS, f1 as never, { now });
      expect(f1).toHaveBeenCalledTimes(3);
      const f2 = vi.fn(async () => new Response("", { status: 503 }));
      await searchPlaces(IN_ARGS, f2 as never, { now });
      expect(f2).toHaveBeenCalledTimes(3);
    });

    it("corte pelo prazo do pedido não resfria o servidor", async () => {
      const travado = vi.fn(
        (_u: unknown, init?: RequestInit) =>
          new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
      );
      await searchPlaces(IN_ARGS, travado as never, { deadline: Date.now() + 30 });
      const f = vi.fn(async () => new Response(JSON.stringify({ elements: [] })));
      await searchPlaces(IN_ARGS, f as never);
      expect(String((f.mock.calls[0] as unknown[])[0])).toBe(FR);
    });

    it("resposta válida reabilita o servidor resfriado", async () => {
      const now = () => 7_000_000;
      await searchPlaces(IN_ARGS, vi.fn(async () => new Response("", { status: 503 })) as never, { now });
      // todos resfriando: tenta todos; só o alemão responde
      const f1 = vi.fn(async (u: unknown) =>
        String(u) === DE ? new Response(JSON.stringify({ elements: [] })) : new Response("", { status: 503 }),
      );
      await searchPlaces(IN_ARGS, f1 as never, { now });
      // só o alemão voltou a ser saudável: vem primeiro, os resfriados depois (sem a reabilitação, a ordem seria a original)
      const f2 = vi.fn(async () => new Response("", { status: 503 }));
      await searchPlaces(IN_ARGS, f2 as never, { now });
      expect(urlsOf(f2)).toEqual([DE, FR, PC]);
    });

    it("resfriado vai para o fim da lista e ainda é tentado por último", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const now = () => 11_000_000;
      await searchPlaces(IN_ARGS, falhaFr() as never, { now }); // o francês resfria
      const f = vi.fn(async (u: unknown) => {
        if (String(u) === DE) return new Response("", { status: 429 });
        if (String(u) === PC) return new Response("", { status: 503 });
        return new Response(JSON.stringify({ elements: [] }));
      });
      const r = await searchPlaces(IN_ARGS, f as never, { now });
      expect(urlsOf(f)).toEqual([DE, PC, FR]);
      expect(r.ok).toBe(true);
      warn.mockRestore();
    });

    it("erro 4xx da nossa consulta não resfria o servidor", async () => {
      const now = () => 9_000_000;
      await searchPlaces(IN_ARGS, vi.fn(async () => new Response("", { status: 400 })) as never, { now });
      const f = vi.fn(async () => new Response(JSON.stringify({ elements: [] })));
      await searchPlaces(IN_ARGS, f as never, { now });
      expect(String((f.mock.calls[0] as unknown[])[0])).toBe(FR);
    });
  });
});

describe("searchOverpass", () => {
  it("devolve os elementos crus e usa os filtros recebidos na consulta", async () => {
    const f = json({ elements: [{ type: "node", id: 9, lat: 1, lon: 2, tags: { name: "X", tourism: "hotel" } }] });
    const r = await searchOverpass(
      { ...CENTER, radiusM: 1000, filters: ['["tourism"="hotel"]'], limit: 50 },
      f,
    );
    expect(r).toEqual({ ok: true, elements: [{ type: "node", id: 9, lat: 1, lon: 2, tags: { name: "X", tourism: "hotel" } }] });
    const init = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit;
    const q = decodeURIComponent(String(init.body).slice(5));
    expect(q).toContain('nwr["tourism"="hotel"]["name"](around:1000,');
    expect(q).toContain("out center tags 50;");
  });

  it("gira para o próximo servidor e devolve erro quando todos falham", async () => {
    const f = vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const r = await searchOverpass({ ...CENTER, radiusM: 1000, filters: ['["tourism"="hotel"]'], limit: 10 }, f);
    expect(r.ok).toBe(false);
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(3);
  });
});
