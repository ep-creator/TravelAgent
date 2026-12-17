import { afterEach, describe, expect, it, vi } from "vitest";
import { geocode, kindFromFeatureCode } from "./geocode";

const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("geocode", () => {
  it("monta a URL e devolve candidatos ordenados por população", async () => {
    const fetchMock = json({
      results: [
        { id: 2, name: "Recife", latitude: -8.05, longitude: -34.88, country: "Brasil", country_code: "BR", admin1: "Pernambuco", population: 1500000 },
        { id: 1, name: "Recife", latitude: 10, longitude: 10, country: "Outro", population: 300 },
      ],
    });
    const r = await geocode({ query: "Recife", countryCode: "br" }, fetchMock);

    const url = new URL(String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(url.searchParams.get("name")).toBe("Recife");
    expect(url.searchParams.get("language")).toBe("pt");
    expect(url.searchParams.get("countryCode")).toBe("BR");

    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates[0]).toMatchObject({ name: "Recife", admin1: "Pernambuco", countryCode: "BR", latitude: -8.05 });
    expect(r.candidates).toHaveLength(2);
  });

  it("lida com nenhum resultado", async () => {
    const r = await geocode({ query: "Xyzzyx" }, json({}));
    expect(r).toEqual({ ok: true, candidates: [] });
  });

  it("devolve erro legível quando o serviço falha", async () => {
    expect(await geocode({ query: "Recife" }, json({}, 503))).toEqual({ ok: false, error: "Serviço de mapas respondeu 503." });
    const boom = vi.fn(async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect((await geocode({ query: "Recife" }, boom)).ok).toBe(false);
  });

  it("rejeita resposta com formato inesperado", async () => {
    const r = await geocode({ query: "Recife" }, json({ results: [{ id: "x" }] }));
    expect(r.ok).toBe(false);
  });
});

describe("kindFromFeatureCode", () => {
  it("separa país, região e cidade pelos códigos do GeoNames", () => {
    expect(kindFromFeatureCode("PCLI")).toBe("country");
    expect(kindFromFeatureCode("PCLD")).toBe("country");
    expect(kindFromFeatureCode("ADM1")).toBe("region");
    expect(kindFromFeatureCode("ISLS")).toBe("region");
    expect(kindFromFeatureCode("MTS")).toBe("region");
    expect(kindFromFeatureCode("PPLC")).toBe("city");
    expect(kindFromFeatureCode(undefined)).toBe("city");
  });

  it("o candidato do geocode traz o tipo", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ results: [{ id: 1, name: "Japão", latitude: 35.68, longitude: 139.75, country: "Japão", feature_code: "PCLI" }] }))) as unknown as typeof fetch;
    const r = await geocode({ query: "Japão" }, fetchMock);
    expect(r.ok && r.candidates[0].kind).toBe("country");
  });

  it("quando Open-Meteo devolve apenas vilas pequenas para uma região (ex.: Califórnia), consulta Nominatim e prioriza o estado", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("open-meteo.com")) {
        return new Response(
          JSON.stringify({
            results: [{ id: 1, name: "California", latitude: 38.3, longitude: -76.5, admin1: "Maryland", country: "EUA", country_code: "US", population: 11857, feature_code: "PPL" }],
          }),
        );
      }
      return new Response(
        JSON.stringify([
          { place_id: 99, name: "Califórnia", lat: "36.701", lon: "-118.756", addresstype: "state", address: { country: "Estados Unidos da América", country_code: "us" } },
        ]),
      );
    }) as unknown as typeof fetch;

    const r = await geocode({ query: "Califórnia" }, fetchMock);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.candidates[0]).toMatchObject({ name: "Califórnia", kind: "region", countryCode: "US" });
  });

  it("classifica mountain_range (em addresstype ou type) do Nominatim como region", async () => {
    const byAddresstype = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("open-meteo.com")) return new Response(JSON.stringify({}));
      return new Response(
        JSON.stringify([
          { place_id: 10, name: "Alpes Suíços", lat: "46.66", lon: "8.74", addresstype: "mountain_range", address: { country: "Suíça", country_code: "ch" } },
        ]),
      );
    }) as unknown as typeof fetch;
    const r1 = await geocode({ query: "Alpes Suíços" }, byAddresstype);
    expect(r1.ok && r1.candidates[0].kind).toBe("region");

    const byType = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("open-meteo.com")) return new Response(JSON.stringify({}));
      return new Response(
        JSON.stringify([
          { place_id: 11, name: "Alpes Suíços", lat: "46.66", lon: "8.74", type: "mountain_range", address: { country: "Suíça", country_code: "ch" } },
        ]),
      );
    }) as unknown as typeof fetch;
    const r2 = await geocode({ query: "Alpes Suíços" }, byType);
    expect(r2.ok && r2.candidates[0].kind).toBe("region");
  });
});

/** Um `fetch` que só termina quando o sinal do pedido aborta; `started` resolve quando ele é chamado. */
function pendingFetch() {
  let onStart!: () => void;
  const started = new Promise<void>((resolve) => (onStart = resolve));
  const fetchImpl = vi.fn((_url: unknown, init?: RequestInit) => {
    onStart();
    return new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true }));
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls: fetchImpl.mock.calls, started };
}

describe("geocode e o Parar", () => {
  const STOPPED = { ok: false, error: "Busca interrompida." };
  afterEach(() => vi.restoreAllMocks());

  it("Parar durante o pedido chega ao fetch e não vira falha do serviço", async () => {
    const ac = new AbortController();
    const { fetchImpl, calls, started } = pendingFetch();
    const out = geocode({ query: "Recife" }, fetchImpl, "pt", ac.signal);
    await started;
    ac.abort();
    expect(calls[0][1]?.signal?.aborted).toBe(true);
    expect(await out).toEqual(STOPPED);
  });

  it("Parar antes nem começa o pedido", async () => {
    const f = json({});
    expect(await geocode({ query: "Recife" }, f, "pt", AbortSignal.abort())).toEqual(STOPPED);
    expect(f).not.toHaveBeenCalled();
  });

  it("Parar enquanto a resposta é lida também não vira falha", async () => {
    const ac = new AbortController();
    const f = vi.fn(async () => {
      const res = new Response("{}");
      vi.spyOn(res, "json").mockImplementation(async () => {
        ac.abort();
        throw ac.signal.reason;
      });
      return res;
    }) as unknown as typeof fetch;
    expect(await geocode({ query: "Recife" }, f, "pt", ac.signal)).toEqual(STOPPED);
  });

  it.each([
    ["com", () => new AbortController().signal],
    ["sem", () => undefined],
  ])("%s sinal, o limite de tempo continua valendo com a mesma mensagem", async (_, signal) => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    const { fetchImpl, started } = pendingFetch();
    const out = geocode({ query: "Recife" }, fetchImpl, "pt", signal());
    await started;
    limit.abort(new DOMException("tempo esgotado", "TimeoutError"));
    expect(await out).toEqual({ ok: false, error: "Não consegui consultar o serviço de mapas agora." });
    expect(timeout).toHaveBeenCalledWith(8000);
  });

  it("Parar na segunda consulta (Nominatim) interrompe em vez de dizer que não achou", async () => {
    const ac = new AbortController();
    let second: AbortSignal | null | undefined;
    const f = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).includes("open-meteo.com")) return new Response("{}");
      second = init?.signal;
      ac.abort();
      throw ac.signal.reason;
    }) as unknown as typeof fetch;
    expect(await geocode({ query: "Recife" }, f, "pt", ac.signal)).toEqual(STOPPED);
    expect(second?.aborted).toBe(true);
  });

  it("Parar entre as duas consultas não começa a segunda", async () => {
    const ac = new AbortController();
    const f = vi.fn(async () => {
      ac.abort();
      return new Response("{}");
    });
    expect(await geocode({ query: "Recife" }, f as unknown as typeof fetch, "pt", ac.signal)).toEqual(STOPPED);
    expect(f).toHaveBeenCalledOnce();
  });
});
