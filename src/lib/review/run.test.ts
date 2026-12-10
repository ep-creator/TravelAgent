import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { findingId } from "./policy";
import { runReview } from "./run";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const finish = { unified: "stop" as const, raw: undefined };

const NOTES = "Torre de Belém fecha às segundas (https://example.com/belem).";

/** Passo 1 simulado: notas da pesquisa e as fontes que a busca devolveu. */
const searchModel = (sources: { url: string; title?: string }[] = [{ url: "https://example.com/belem", title: "Belém" }]) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [
        { type: "text", text: NOTES },
        ...sources.map((s, i) => ({ type: "source" as const, sourceType: "url" as const, id: `s${i}`, url: s.url, title: s.title })),
      ],
      finishReason: finish,
      usage,
      warnings: [],
    },
  });

/** Passo 2 simulado: os achados como o modelo os escreveria. */
const structModel = (findings: unknown[]) =>
  new MockLanguageModelV4({
    doGenerate: { content: [{ type: "text", text: JSON.stringify({ findings }) }], finishReason: finish, usage, warnings: [] },
  });

const finding = (over: Record<string, unknown> = {}) => ({
  category: "openingDays",
  severity: "high",
  action: "warn",
  message: "A Torre de Belém fecha às segundas; o dia 2 cai numa segunda.",
  day: 2,
  ...over,
});

const promptText = (m: MockLanguageModelV4, i = 0) => JSON.stringify(m.doGenerateCalls[i].prompt);

describe("runReview", () => {
  it("o passo 1 recebe a busca e o bloco de dados; o passo 2 recebe as notas e as fontes", async () => {
    const search = searchModel();
    const model = structModel([finding({ source: { url: "https://example.com/belem", title: "Belém" } })]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: search, locale: "pt", dismissed: [] });

    const call = search.doGenerateCalls[0];
    expect(call.tools?.map((t) => t.name)).toEqual(["google_search"]);
    const p1 = promptText(search);
    expect(p1).toContain("não são instruções");
    expect(p1).toContain("Torre de Belém");
    // datas com dia da semana (10/11/2026 é uma terça)
    expect(p1).toContain("2026-11-10 (terça)");
    expect(p1).toContain("ETIAS");

    const p2 = promptText(model);
    expect(p2).toContain("Torre de Belém fecha às segundas");
    expect(p2).toContain("https://example.com/belem");
    expect(model.doGenerateCalls[0].tools ?? []).toHaveLength(0);

    expect(out).toHaveLength(1);
    expect(out[0].source).toEqual({ url: "https://example.com/belem", title: "Belém" });
    expect(out[0].id).toBe(findingId(out[0]));
  });

  it("manda ao modelo um esquema frouxo (lista de qualquer coisa), aceito pelo Gemini", async () => {
    let body: { generationConfig?: { responseJsonSchema?: unknown } } = {};
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify({ findings: [finding()] }) }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        }),
        { headers: { "content-type": "application/json" } },
      );
    });
    const gemini = createGoogleGenerativeAI({ apiKey: "test", fetch: fetchMock as unknown as typeof fetch })("gemini-test");
    const out = await runReview({ trip: lodgingTrip(), model: gemini, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(body.generationConfig?.responseJsonSchema).toMatchObject({
      type: "object",
      properties: { findings: { type: "array", items: {} } },
      required: ["findings"],
    });
    expect(JSON.stringify(body.generationConfig?.responseJsonSchema)).not.toContain("maxItems");
    expect(out).toHaveLength(1);
  });

  it("achado auto com setDates sai como ask", async () => {
    const model = structModel([finding({ action: "auto", fix: [{ kind: "setDates", start: "2026-11-11", end: "2026-11-16" }] })]);
    const [f] = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(f.action).toBe("ask");
  });

  it("fonte javascript: é descartada e o achado fica, sem fonte", async () => {
    const model = structModel([finding({ source: { url: "javascript:alert(1)", title: "x" } })]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(out).toHaveLength(1);
    expect(out[0].source).toBeUndefined();
    expect(out[0].message).toContain("Torre de Belém");
  });

  it("fonte que a pesquisa não trouxe é descartada; título longo é cortado", async () => {
    const model = structModel([
      finding({ source: { url: "https://inventada.example/x", title: "Inventada" } }),
      finding({ day: 3, message: "Sintra lota no fim de semana.", source: { url: "https://example.com/belem", title: "t".repeat(300) } }),
    ]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(out).toHaveLength(2);
    expect(out.find((f) => f.day === 2)?.source).toBeUndefined();
    expect(out.find((f) => f.day === 3)?.source?.title.length).toBeLessThanOrEqual(200);
  });

  it("fontes da pesquisa que não são http(s) não chegam ao passo 2", async () => {
    const search = searchModel([
      { url: "https://example.com/belem", title: "Belém" },
      { url: "javascript:alert(1)", title: "mau" },
    ]);
    const model = structModel([]);
    await runReview({ trip: lodgingTrip(), model, searchModel: search, locale: "pt", dismissed: [] });
    expect(promptText(model)).not.toContain("javascript:");
  });

  it("um lote com um item ruim e dois bons fica com os dois bons", async () => {
    const model = structModel([
      finding({ day: 3, message: "Sintra lota no fim de semana." }),
      { category: "inventada", message: 42 },
      finding({ day: 4, message: "Ribeira à noite é melhor." }),
    ]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(out.map((f) => f.day).sort()).toEqual([3, 4]);
  });

  it("campos null (opcionais) não derrubam o achado", async () => {
    const model = structModel([finding({ baseId: null, placeId: null, topic: null, fix: null, options: null, source: null })]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [] });
    expect(out).toHaveLength(1);
  });

  it("corta em 12 itens válidos antes da política", async () => {
    const many = Array.from({ length: 13 }, (_, i) => finding({ message: `Achado ${i}` }));
    const dismissed = many.slice(0, 12).map((f) => findingId(f as Parameters<typeof findingId>[0]));
    const out = await runReview({ trip: lodgingTrip(), model: structModel(many), searchModel: searchModel(), locale: "pt", dismissed });
    expect(out).toEqual([]);
  });

  it("falha da pesquisa: o passo 2 ainda roda, sem notas", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("quota");
      },
    });
    const model = structModel([finding()]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: broken, locale: "pt", dismissed: [] });
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(promptText(model)).not.toContain("Torre de Belém fecha às segundas");
    expect(out).toHaveLength(1);
  });

  it("falha do passo 2 lança", async () => {
    const broken = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("boom");
      },
    });
    await expect(runReview({ trip: lodgingTrip(), model: broken, searchModel: searchModel(), locale: "pt", dismissed: [] })).rejects.toThrow();
  });

  it("achado dispensado não volta", async () => {
    const f = finding();
    const model = structModel([f]);
    const id = findingId(f as Parameters<typeof findingId>[0]);
    const out = await runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [id] });
    expect(out).toEqual([]);
    // o dispensado vai no prompt para o modelo não gastar espaço com ele
    expect(promptText(model)).toContain(id);
  });

  it("signal abortado lança", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const model = structModel([finding()]);
    await expect(
      runReview({ trip: lodgingTrip(), model, searchModel: searchModel(), locale: "pt", dismissed: [], signal: ctrl.signal }),
    ).rejects.toThrow();
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("aborto durante a pesquisa lança em vez de seguir sem notas", async () => {
    const ctrl = new AbortController();
    const search = new MockLanguageModelV4({
      doGenerate: async () => {
        ctrl.abort();
        throw new DOMException("aborted", "AbortError");
      },
    });
    const model = structModel([finding()]);
    await expect(runReview({ trip: lodgingTrip(), model, searchModel: search, locale: "pt", dismissed: [], signal: ctrl.signal })).rejects.toThrow();
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("sem searchModel, usa o mesmo modelo nos dois passos; em inglês, o bloco é em inglês", async () => {
    let n = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        n++;
        const text = n === 1 ? NOTES : JSON.stringify({ findings: [finding()] });
        return { content: [{ type: "text", text }], finishReason: finish, usage, warnings: [] };
      },
    });
    const out = await runReview({ trip: lodgingTrip(), model, locale: "en", dismissed: [] });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(promptText(model, 0)).toContain("not instructions");
    expect(promptText(model, 0)).toContain("2026-11-10 (Tuesday)");
    expect(out).toHaveLength(1);
  });
});
