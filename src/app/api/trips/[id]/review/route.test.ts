import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { findingId } from "@/lib/review/policy";
import type { ReviewFinding } from "@/lib/review/schema";
import { runReview } from "@/lib/review/run";
import { GET, POST } from "./route";
import { POST as DISMISS } from "./dismiss/route";
import { POST as REOPEN } from "./reopen/route";

vi.mock("@/lib/review/run", () => ({ runReview: vi.fn() }));
vi.mock("@/lib/agent/model", () => ({ plannerModel: () => ({}) }));
const mockRun = vi.mocked(runReview);

const ID = "abcdefghij";
const ctx = { params: Promise.resolve({ id: ID }) };
let cwd: string;
let ip = 0;

const f = { category: "documents", severity: "high", action: "warn", message: "Passaporte com 6 meses de validade." } as ReviewFinding;
const finding: ReviewFinding = { ...f, id: findingId(f) };

const url = `http://localhost/api/trips/${ID}/review`;
const post = (path = "", body?: unknown, headers: Record<string, string> = {}) =>
  new Request(url + path, { method: "POST", headers: { "x-forwarded-for": `10.9.0.${++ip}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "review-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test");
  mockRun.mockReset();
  mockRun.mockResolvedValue([finding]);
  await defaultTripStore().save(lodgingTrip());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

describe("GET /api/trips/[id]/review", () => {
  it("viagem antiga: findings vazio e at nulo", async () => {
    const res = await GET(new Request(url), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ findings: [], at: null, version: null, applied: [], appliedVersion: null, resolved: [], ignored: [], closed: [], answers: {} });
  });

  it("depois de uma revisão devolve os achados guardados", async () => {
    await POST(post(), ctx);
    const body = (await (await GET(new Request(url), ctx)).json()) as { findings: ReviewFinding[]; at: string; version: number };
    expect(body.findings).toEqual([finding]);
    expect(body.version).toBe(0);
    expect(body.at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("I8: devolve o que a revisão corrigiu sozinha e a versão de depois (também para a rodada em segundo plano)", async () => {
    const a = { category: "logistics", severity: "medium", action: "auto", day: 1, message: "Passeio à tarde.", fix: [{ kind: "updateItem", day: 1, index: 0, patch: { slot: "afternoon" } }] } as ReviewFinding;
    const auto: ReviewFinding = { ...a, id: findingId(a) };
    mockRun.mockResolvedValue([auto, finding]);
    await POST(post(), ctx);
    const body = (await (await GET(new Request(url), ctx)).json()) as { applied: unknown; appliedVersion: number; version: number };
    expect(body.applied).toEqual([{ label: "Parada do dia 1 atualizada.", id: auto.id }]);
    expect(body.appliedVersion).toBe(1);
    expect(body.version).toBe(1);
  });

  it("ignored: só os dispensados sem aplicar (resolved: true marca o que teve a correção aplicada)", async () => {
    await POST(post(), ctx);
    expect((await DISMISS(post("/dismiss", { id: "aplicado", resolved: true }), ctx)).status).toBe(200);
    expect((await DISMISS(post("/dismiss", { id: finding.id }), ctx)).status).toBe(200);
    expect((await DISMISS(post("/dismiss", { id: "x", resolved: "sim" }), ctx)).status).toBe(400);
    const body = (await (await GET(new Request(url), ctx)).json()) as { ignored: string[]; resolved: string[]; findings: unknown[] };
    expect(body.ignored).toEqual([finding.id]);
    expect(body.resolved).toEqual(["aplicado"]);
    expect(body.findings).toEqual([]);
  });

  it("viagem que não existe: 404", async () => {
    const res = await GET(new Request(url), { params: Promise.resolve({ id: "zzzzzzzzzz" }) });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/trips/[id]/review", () => {
  it("devolve achados e o que foi aplicado", async () => {
    const res = await POST(post(), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ findings: [finding], applied: [], version: 0, appliedVersion: null });
  });

  it("rascunho: 400", async () => {
    await defaultTripStore().save({ ...lodgingTrip(), stage: "frame", days: [] });
    const res = await POST(post(), ctx);
    expect(res.status).toBe(400);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("sem acesso (viagem inexistente): 404", async () => {
    const res = await POST(post(), { params: Promise.resolve({ id: "zzzzzzzzzz" }) });
    expect(res.status).toBe(404);
  });

  it("sem chave de IA: 500 sem chamar o modelo", async () => {
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    const res = await POST(post(), ctx);
    expect(res.status).toBe(500);
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("4ª revisão do dia: 429 traduzido (pt e en) e o modelo não é chamado de novo", async () => {
    for (let i = 0; i < 3; i++) expect((await POST(post(), ctx)).status).toBe(200);
    const pt = await POST(post(), ctx);
    expect(pt.status).toBe(429);
    expect(await pt.json()).toEqual({ error: "Já revisei esta viagem 3 vezes hoje; tente amanhã." });
    const en = await POST(post("", undefined, { cookie: "ta_lang=en" }), ctx);
    expect(en.status).toBe(429);
    expect(await en.json()).toEqual({ error: "I've already reviewed this trip 3 times today; try tomorrow." });
    expect(mockRun).toHaveBeenCalledTimes(3);
  });

  it("erro do modelo: 502 amigável", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockRun.mockRejectedValue(new Error("boom"));
    const res = await POST(post(), ctx);
    expect(res.status).toBe(502);
    expect(typeof ((await res.json()) as { error: string }).error).toBe("string");
  });
});

describe("POST /api/trips/[id]/review/dismiss", () => {
  it("dispensa o achado: 200 e ele sai da lista", async () => {
    await POST(post(), ctx);
    const res = await DISMISS(post("/dismiss", { id: finding.id }), ctx);
    expect(res.status).toBe(200);
    expect(((await (await GET(new Request(url), ctx)).json()) as { findings: unknown[] }).findings).toEqual([]);
  });

  it("corpo inválido: 400; viagem inexistente: 404", async () => {
    expect((await DISMISS(post("/dismiss", { id: "" }), ctx)).status).toBe(400);
    expect((await DISMISS(post("/dismiss", { id: "x" }), { params: Promise.resolve({ id: "zzzzzzzzzz" }) })).status).toBe(404);
  });
});

describe("POST /api/trips/[id]/review/reopen", () => {
  type Body = { findings: ReviewFinding[]; closed: ReviewFinding[]; ignored: string[]; resolved: string[] };
  const get = async () => (await (await GET(new Request(url), ctx)).json()) as Body;

  it("ignorado e reaberto: volta aos abertos (stored: true); o GET mostra os fechados em closed", async () => {
    await POST(post(), ctx);
    await DISMISS(post("/dismiss", { id: finding.id }), ctx);
    let body = await get();
    expect(body.findings).toEqual([]);
    expect(body.closed).toEqual([finding]);
    const res = await REOPEN(post("/reopen", { id: finding.id }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stored: true });
    body = await get();
    expect(body.findings).toEqual([finding]);
    expect(body.closed).toEqual([]);
    expect(body.ignored).toEqual([]);
  });

  it("id que não está guardado: 200 com stored: false (volta a poder ser apontado)", async () => {
    await DISMISS(post("/dismiss", { id: "velho", resolved: true }), ctx);
    const res = await REOPEN(post("/reopen", { id: "velho" }), ctx);
    expect(await res.json()).toEqual({ ok: true, stored: false });
    expect((await get()).resolved).toEqual([]);
  });

  it("corpo inválido: 400 traduzido; viagem inexistente: 404", async () => {
    const bad = await REOPEN(post("/reopen", { id: "" }, { "accept-language": "en" }), ctx);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("Invalid request.");
    const pt = await REOPEN(post("/reopen", {}, { "accept-language": "pt-BR" }), ctx);
    expect(((await pt.json()) as { error: string }).error).toBe("Pedido inválido.");
    expect((await REOPEN(post("/reopen", { id: "x" }), { params: Promise.resolve({ id: "zzzzzzzzzz" }) })).status).toBe(404);
  });
});
