import { afterEach, describe, expect, it, vi } from "vitest";
import { getClimate } from "./climate";

const json = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

/** Gera dias de um intervalo com valores fixos por mês. */
function series(start: string, end: string, pick: (d: Date) => [number, number, number]) {
  const time: string[] = [];
  const max: number[] = [];
  const min: number[] = [];
  const rain: number[] = [];
  for (let d = new Date(start + "T00:00:00Z"); d <= new Date(end + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) {
    const [a, b, c] = pick(d);
    time.push(d.toISOString().slice(0, 10));
    max.push(a);
    min.push(b);
    rain.push(c);
  }
  return { daily: { time, temperature_2m_max: max, temperature_2m_min: min, precipitation_sum: rain } };
}

const NOW = new Date("2026-10-05T12:00:00Z");

describe("getClimate", () => {
  it("consulta os 3 últimos anos completos daquele mês", async () => {
    const f = json(series("2023-11-01", "2025-11-30", () => [30, 23, 0]));
    await getClimate({ latitude: -8.05, longitude: -34.88, month: 11 }, f, NOW);
    const url = new URL(String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(url.origin + url.pathname).toBe("https://archive-api.open-meteo.com/v1/archive");
    expect(url.searchParams.get("start_date")).toBe("2023-11-01");
    expect(url.searchParams.get("end_date")).toBe("2025-11-30");
    expect(url.searchParams.get("daily")).toBe("temperature_2m_max,temperature_2m_min,precipitation_sum");
    expect(url.searchParams.get("latitude")).toBe("-8.05");
  });

  it("usa o ano passado quando o mês deste ano ainda não terminou", async () => {
    const f = json(series("2023-10-01", "2025-10-31", () => [30, 23, 0]));
    await getClimate({ latitude: 0, longitude: 0, month: 10 }, f, NOW);
    const url = new URL(String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]));
    expect(url.searchParams.get("end_date")).toBe("2025-10-31");
  });

  it("agrega só os dias do mês pedido", async () => {
    // novembro: máx 30, mín 22, chove 2 mm nos dias pares; outros meses: valores absurdos
    const data = series("2023-11-01", "2025-11-30", (d) =>
      d.getUTCMonth() === 10 ? [30, 22, d.getUTCDate() % 2 === 0 ? 2 : 0] : [99, -99, 50],
    );
    const r = await getClimate({ latitude: 0, longitude: 0, month: 11 }, json(data), NOW);
    expect(r).toMatchObject({
      ok: true,
      month: 11,
      avgHighC: 30,
      avgLowC: 22,
      rainyDayShare: 0.5,
      avgMonthlyRainMm: 30, // 15 dias × 2 mm por ano
      years: [2023, 2024, 2025],
    });
  });

  it("devolve erro legível quando o serviço falha ou responde fora do formato", async () => {
    expect(await getClimate({ latitude: 0, longitude: 0, month: 1 }, json({}, 500), NOW)).toEqual({
      ok: false,
      error: "Serviço de clima respondeu 500.",
    });
    expect((await getClimate({ latitude: 0, longitude: 0, month: 1 }, json({ daily: { time: "x" } }), NOW)).ok).toBe(false);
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

describe("getClimate e o Parar", () => {
  const STOPPED = { ok: false, error: "Busca interrompida." };
  afterEach(() => vi.restoreAllMocks());

  it("Parar durante o pedido chega ao fetch e não vira falha do serviço", async () => {
    const ac = new AbortController();
    const { fetchImpl, calls, started } = pendingFetch();
    const out = getClimate({ latitude: 0, longitude: 0, month: 1 }, fetchImpl, NOW, ac.signal);
    await started;
    ac.abort();
    expect(calls[0][1]?.signal?.aborted).toBe(true);
    expect(await out).toEqual(STOPPED);
  });

  it("Parar antes nem começa o pedido", async () => {
    const f = json({});
    expect(await getClimate({ latitude: 0, longitude: 0, month: 1 }, f, NOW, AbortSignal.abort())).toEqual(STOPPED);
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
    expect(await getClimate({ latitude: 0, longitude: 0, month: 1 }, f, NOW, ac.signal)).toEqual(STOPPED);
  });

  it.each([
    ["com", () => new AbortController().signal],
    ["sem", () => undefined],
  ])("%s sinal, o limite de tempo continua valendo com a mesma mensagem", async (_, signal) => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    const { fetchImpl, started } = pendingFetch();
    const out = getClimate({ latitude: 0, longitude: 0, month: 1 }, fetchImpl, NOW, signal());
    await started;
    limit.abort(new DOMException("tempo esgotado", "TimeoutError"));
    expect(await out).toEqual({ ok: false, error: "Não consegui consultar o serviço de clima agora." });
    expect(timeout).toHaveBeenCalledWith(12000);
  });
});
