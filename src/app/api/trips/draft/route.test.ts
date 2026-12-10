import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { tripStage } from "@/lib/trip/schema";
import { defaultChatStore } from "@/lib/chat/store";
import { tripLimiter } from "@/lib/ratelimit";
import { POST } from "./route";

let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-draft-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(cwd, { recursive: true, force: true });
});

const post = (headers: Record<string, string> = {}) =>
  POST(new Request("http://localhost/api/trips/draft", { method: "POST", headers: { "x-forwarded-for": `10.9.0.${++ip}`, ...headers }, body: "{}" }));

describe("POST /api/trips/draft", () => {
  it("cria um rascunho em entrevista e devolve o id", async () => {
    const res = await post();
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const trip = await defaultTripStore().get(id);
    expect(trip).not.toBeNull();
    expect(tripStage(trip!)).toBe("interview");
    expect(trip!.days).toEqual([]);
    expect(trip!.version).toBe(0);
    expect(trip!.profile).toEqual({ inferred: [] });
    expect(trip!.lang).toBeUndefined();
  });

  it("guarda o idioma da tela quando é inglês", async () => {
    const res = await post({ cookie: "ta_lang=en" });
    const { id } = (await res.json()) as { id: string };
    expect((await defaultTripStore().get(id))!.lang).toBe("en");
  });

  it("reaproveita o rascunho intocado (mesmo dono e idioma, sem conversa) como o /chat; com conversa, cria outro (M3)", async () => {
    const first = (await (await post()).json()) as { id: string };
    const again = await post();
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(first.id);
    const en = (await (await post({ cookie: "ta_lang=en" })).json()) as { id: string };
    expect(en.id).not.toBe(first.id);
    await defaultChatStore().append(first.id, [{ id: "u1", role: "user", parts: [{ type: "text", text: "oi" }] }]);
    const fresh = await post();
    expect(fresh.status).toBe(201);
    expect(((await fresh.json()) as { id: string }).id).not.toBe(first.id);
  });

  it("reaproveitar não conta no limite de criação; criar no limite: 429", async () => {
    const headers = { "x-forwarded-for": "10.9.9.9" };
    const first = (await (await post(headers)).json()) as { id: string };
    for (let i = 0; i < 10; i++) tripLimiter.check("10.9.9.9");
    const reused = await post(headers);
    expect(reused.status).toBe(200);
    expect(((await reused.json()) as { id: string }).id).toBe(first.id);
    await defaultChatStore().append(first.id, [{ id: "u1", role: "user", parts: [{ type: "text", text: "oi" }] }]);
    expect((await post(headers)).status).toBe(429);
  });

  it("com login ligado e sem sessão: 401", async () => {
    vi.stubEnv("AUTH_ENABLED", "true");
    const res = await post();
    expect(res.status).toBe(401);
  });
});
