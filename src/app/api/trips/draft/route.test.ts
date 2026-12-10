import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { tripStage } from "@/lib/trip/schema";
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

  it("com login ligado e sem sessão: 401", async () => {
    vi.stubEnv("AUTH_ENABLED", "true");
    const res = await post();
    expect(res.status).toBe(401);
  });
});
