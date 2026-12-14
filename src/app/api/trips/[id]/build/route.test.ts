import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UIMessage } from "ai";
import { defaultChatStore } from "@/lib/chat/store";
import { defaultTripStore } from "@/lib/trip/store";
import { tripStage, tripVersion, type ProgressEvent, type Trip } from "@/lib/trip/schema";
import { emptyProfile } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import { draftTrip } from "@/lib/agent/__fixtures__/trip";
import { tripLimiter } from "@/lib/ratelimit";

// a montagem é simulada: a rota só precisa do que ela devolve (dias, lugares, visão geral, clima)
const built = vi.hoisted(() => ({
  calls: [] as Array<{ profile: unknown; frame: unknown; userTexts?: string[] }>,
  before: undefined as undefined | (() => Promise<void>),
}));
vi.mock("@/lib/trip/build/build", async (orig) => {
  const real = await orig<typeof import("@/lib/trip/build/build")>();
  return {
    ...real,
    buildTrip: async (opts: { profile: Trip["profile"]; frame?: TripFrame; userTexts?: string[]; onProgress: (e: ProgressEvent) => void }) => {
      built.calls.push({ profile: opts.profile, frame: opts.frame, userTexts: opts.userTexts });
      if (opts.frame?.status !== "approved") throw new real.TripInputError("Aprove o esqueleto primeiro.");
      opts.onProgress({ step: "areas", status: "done" });
      await built.before?.();
      const trip: Trip = {
        id: "OutraId001",
        createdAt: "2026-12-10T12:00:00.000Z",
        profile: opts.profile,
        climate: null,
        places: [],
        days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
        overview: { why: "Uma cidade.", neighborhoods: [], checklist: [] },
        title: "Lisboa sem pressa",
        frame: opts.frame,
        ...(opts.frame?.lang === "en" ? { lang: "en" as const } : {}),
      };
      return trip;
    },
  };
});
vi.mock("@/lib/agent/model", () => ({ plannerModel: () => ({}) }));

// "intruso": login ligado e um usuário que não é o dono da viagem
const authState = vi.hoisted(() => ({ intruder: false }));
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  return {
    ...real,
    isAuthEnabled: () => authState.intruder || real.isAuthEnabled(),
    requireApiUser: async (req: Request) =>
      authState.intruder ? { ok: true as const, user: { id: "intruso", role: "member" as const } } : real.requireApiUser(req),
  };
});

import { POST } from "./route";

const ID = "BuildTrip1";
const profile = mergeProfile(emptyProfile(), {
  destination: { name: "Lisboa", country: "Portugal", latitude: 38.72, longitude: -9.14, kind: "city" },
  when: { days: 5, month: "novembro" },
  party: { type: "couple", size: 2 },
  pacing: "slow",
  origin: "Recife",
  budget: { level: "moderate" },
  interests: ["museus"],
  lodging: { type: "hotel", breakfast: "nice" },
  driving: "no",
});
const approved = (): TripFrame => ({ ...exampleFrame(), status: "approved" });
const userMsg = (text: string, id: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });

let cwd: string;
let ip = 0;
let savedKey: string | undefined;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-build-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  vi.spyOn(console, "error").mockImplementation(() => {});
  savedKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "teste";
  built.calls = [];
  built.before = undefined;
  authState.intruder = false;
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (savedKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  else process.env.GOOGLE_GENERATIVE_AI_API_KEY = savedKey;
  await rm(cwd, { recursive: true, force: true });
});

const post = (id = ID, headers: Record<string, string> = {}) =>
  POST(
    new Request(`http://localhost/api/trips/${id}/build`, { method: "POST", headers: { "x-forwarded-for": `10.7.0.${++ip}`, ...headers }, body: "{}" }),
    { params: Promise.resolve({ id }) },
  );
const events = async (res: Response) =>
  (await res.text())
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as { type: string; id?: string; trip?: Trip; message?: string; step?: string });
const save = (frame?: TripFrame) => defaultTripStore().save({ ...draftTrip(profile, frame), id: ID });

describe("POST /api/trips/[id]/build", () => {
  it("rascunho sem esqueleto: 400 traduzido, nada montado", async () => {
    await save();
    const res = await post();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Aprove o esqueleto primeiro." });
    const en = await post(ID, { cookie: "ta_lang=en" });
    expect(await en.json()).toEqual({ error: "Approve the trip outline first." });
    expect(built.calls).toHaveLength(0);
  });

  it("esqueleto em rascunho (não aprovado): 400", async () => {
    await save(exampleFrame());
    const res = await post();
    expect(res.status).toBe(400);
    expect(built.calls).toHaveLength(0);
  });

  it("viagem já pronta: 400, não monta de novo", async () => {
    await defaultTripStore().save({
      ...draftTrip(profile, approved()),
      id: ID,
      stage: "ready",
      days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
    });
    expect((await post()).status).toBe(400);
    expect(built.calls).toHaveLength(0);
  });

  it("o idioma da viagem montada vale o do conteúdo (o do esqueleto), nos dois sentidos (M2)", async () => {
    await defaultTripStore().save({ ...draftTrip(profile, { ...approved(), lang: "en" }), id: ID });
    await events(await post());
    expect((await defaultTripStore().get(ID))?.lang).toBe("en");

    await defaultTripStore().remove(ID);
    await defaultTripStore().save({ ...draftTrip(profile, approved()), id: ID, lang: "en" });
    const evs = await events(await post());
    expect(evs.at(-1)?.type).toBe("done");
    expect((await defaultTripStore().get(ID))?.lang).toBeUndefined();
  });

  it("esqueleto aprovado: monta com perfil, esqueleto e falas guardadas e grava na mesma viagem (versão +1, histórico 1)", async () => {
    const frame = approved();
    await save(frame);
    await defaultChatStore().append(ID, [
      userMsg("quero museus", "u1"),
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Anotei." }] },
      userMsg("nada de trilhas", "u2"),
    ]);
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const evs = await events(res);
    expect(evs.some((e) => e.type === "progress" && e.step === "areas")).toBe(true);
    const done = evs.at(-1)!;
    expect(done).toMatchObject({ type: "done", id: ID });
    expect(done.trip).toMatchObject({ id: ID, stage: "ready", version: 1, title: "Lisboa sem pressa" });

    expect(built.calls).toEqual([{ profile, frame, userTexts: ["quero museus", "nada de trilhas"] }]);
    const store = defaultTripStore();
    const saved = (await store.get(ID))!;
    expect(saved.id).toBe(ID);
    expect(tripStage(saved)).toBe("ready");
    expect(tripVersion(saved)).toBe(1);
    expect(saved.days.map((d) => d.title)).toEqual(["Chegada"]);
    expect(saved.frame).toEqual(frame);
    expect(await store.versionCount(ID)).toBe(1);
  });

  it("a viagem mudou durante a montagem: erro, nada sobrescrito", async () => {
    await save(approved());
    built.before = async () => {
      // outra aba (ou a conversa) mudou o perfil enquanto o roteiro era montado
      const t = (await defaultTripStore().get(ID))!;
      await defaultTripStore().save({ ...t, profile: { ...t.profile, interests: ["praia"] }, version: 1 });
    };
    const evs = await events(await post());
    expect(evs.at(-1)).toMatchObject({ type: "error", message: "A viagem mudou durante a montagem. Tente de novo." });
    const saved = (await defaultTripStore().get(ID))!;
    expect(tripStage(saved)).toBe("frame");
    expect(saved.days).toEqual([]);
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
  });

  it("outra montagem terminou antes: done com a viagem pronta", async () => {
    await save(approved());
    built.before = async () => {
      const t = (await defaultTripStore().get(ID))!;
      await defaultTripStore().save({ ...t, stage: "ready", days: [{ n: 1, type: "travel", title: "Antes", summary: "", items: [] }], version: 1 });
    };
    const evs = await events(await post());
    expect(evs.at(-1)).toMatchObject({ type: "done", id: ID, trip: { stage: "ready", version: 1 } });
    expect((await defaultTripStore().get(ID))!.days[0].title).toBe("Antes");
  });

  it("a montagem falha (modelo, buscas): evento de erro, a viagem continua no esqueleto, sem versão nova nem histórico", async () => {
    await save(approved());
    built.before = async () => {
      throw new Error("modelo caiu");
    };
    const res = await post();
    expect(res.status).toBe(200);
    const evs = await events(res);
    expect(evs.at(-1)).toMatchObject({ type: "error", message: expect.any(String) });
    expect(evs.some((e) => e.type === "done")).toBe(false);
    const saved = (await defaultTripStore().get(ID))!;
    expect(tripStage(saved)).toBe("frame");
    expect(tripVersion(saved)).toBe(0);
    expect(saved.days).toEqual([]);
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
    // terminou (com erro): pode tentar de novo
    built.before = undefined;
    expect((await events(await post())).at(-1)).toMatchObject({ type: "done", id: ID });
  });

  it("uma montagem por viagem: a segunda, ao mesmo tempo, recebe 409 traduzido sem gastar o limite", async () => {
    await save(approved());
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const started = new Promise<void>((r) => (entered = r));
    built.before = async () => {
      entered();
      await gate;
    };
    const first = await post();
    await started;
    const check = vi.spyOn(tripLimiter, "check");
    const second = await post();
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "Esta viagem já está sendo montada." });
    const en = await post(ID, { cookie: "ta_lang=en" });
    expect(await en.json()).toEqual({ error: "This trip is already being built." });
    expect(check).not.toHaveBeenCalled();
    release();
    expect((await events(first)).at(-1)).toMatchObject({ type: "done", id: ID });
    expect(built.calls).toHaveLength(1);
    // terminada, a viagem está pronta: um novo pedido é recusado pelo estágio, não pela trava
    expect((await post()).status).toBe(400);
  });

  it("viagem inexistente ou de outra pessoa: 404", async () => {
    expect((await post("Inexiste01")).status).toBe(404);
    await save(approved());
    authState.intruder = true;
    expect((await post()).status).toBe(404);
    expect(built.calls).toHaveLength(0);
  });
});
