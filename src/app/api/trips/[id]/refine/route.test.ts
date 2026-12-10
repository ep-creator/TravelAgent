import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";

vi.mock("@/lib/agent/model", () => ({ plannerModel: () => ({}) }));

import { POST } from "./route";

const ID = "AbCdEf1234";
// viagem já editada uma vez (version 1): quem ainda vê a versão 0 está numa aba velha
const tripFixture: Trip = {
  id: ID,
  createdAt: "2026-10-05T12:00:00.000Z",
  version: 1,
  profile: { destination: { name: "Suíça", latitude: 47.37, longitude: 8.54, kind: "country" }, inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, type: "normal", title: "Dia", summary: "", items: [{ slot: "morning", placeId: null, title: "Passeio", note: "", walkMinFromPrev: null, role: "anchor" }] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-refine-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "test-key");
  await defaultTripStore().save(tripFixture);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ id: ID }) };
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/trips/${ID}/refine`, { method: "POST", headers: { "x-forwarded-for": `10.6.0.${++ip}`, ...headers }, body: JSON.stringify(body) });

describe("/api/trips/[id]/refine", () => {
  it("baseVersion velha (outra aba): 409 com a versão atual e a viagem fica como estava", async () => {
    const before = await defaultTripStore().get(ID);
    const res = await POST(req({ scope: "day", day: 1, instruction: "mais calmo", baseVersion: 0 }), ctx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "A viagem mudou em outra aba. Carreguei a versão mais recente.", version: 1 });
    expect(await defaultTripStore().get(ID)).toEqual(before);
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
  });

  it("conflito num pedido em inglês: mensagem em inglês", async () => {
    const res = await POST(req({ scope: "trip", instruction: "slower", baseVersion: 0 }, { cookie: "ta_lang=en" }), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("The trip changed in another tab. I loaded the latest version.");
  });

  it("o ajuste corre com um prazo de 85 s somado ao signal do pedido (M-c)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(ctrl.signal);
    const res = await POST(req({ scope: "day", day: 1, instruction: "mais calmo", baseVersion: 1 }), ctx);
    expect(timeout).toHaveBeenCalledWith(85_000);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Operação cancelada.");
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
  });

  it("baseVersion inválida: 400", async () => {
    const res = await POST(req({ scope: "trip", instruction: "slower", baseVersion: -1 }), ctx);
    expect(res.status).toBe(400);
  });
});
