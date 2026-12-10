import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { defaultChatStore } from "@/lib/chat/store";
import type { Trip } from "@/lib/trip/schema";
import { readNdjson } from "@/lib/trip/ndjson";
import * as service from "@/lib/trip/engine/service";
import { structuralLimiter } from "@/lib/ratelimit";
import { POST } from "./route";

const ID = "AbCdEf1234";
const tripFixture: Trip = {
  id: ID,
  createdAt: "2026-10-05T12:00:00.000Z",
  title: "Título antigo",
  profile: { destination: { name: "Suíça", latitude: 47.37, longitude: 8.54, kind: "country" }, inferred: [] },
  climate: null,
  places: [],
  days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-ops-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save(tripFixture);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown, id = ID, headers: Record<string, string> = {}) =>
  POST(
    new Request(`http://localhost/api/trips/${id}/ops`, { method: "POST", headers: { "x-forwarded-for": `10.1.0.${++ip}`, ...headers }, body: JSON.stringify(body) }),
    ctx(id),
  );
const events = async (res: Response) => {
  const out: Record<string, unknown>[] = [];
  await readNdjson(res.body!, (e) => out.push(e as Record<string, unknown>));
  return out;
};

describe("POST /api/trips/[id]/ops", () => {
  it("operações internas (setOutline, setProfile, setDays) → 400", async () => {
    const before = (await defaultTripStore().get(ID))?.version;
    for (const op of [{ kind: "setOutline", frame: {} }, { kind: "setProfile", patch: {} }, { kind: "setDays", days: [] }]) {
      const res = await post({ baseVersion: 0, ops: [op] });
      expect(res.status).toBe(400);
    }
    expect((await defaultTripStore().get(ID))?.version).toBe(before);
  });

  it("renameTrip com baseVersion certo termina em done com version 1", async () => {
    const res = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "Novo" }] });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const evs = await events(res);
    const done = evs.find((e) => e.type === "done") as { trip: Trip; changes: unknown[]; findings: unknown[] };
    expect(done.trip.version).toBe(1);
    expect(done.trip.title).toBe("Novo");
    expect(done.changes).toHaveLength(1);
    expect((await defaultTripStore().get(ID))?.version).toBe(1);
  });

  it("operação bem-sucedida da tela grava uma linha de registro na conversa (pt)", async () => {
    await events(await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "Novo" }] }));
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(1);
    expect(chat[0].role).toBe("user");
    expect(chat[0].metadata).toEqual({ log: true });
    expect(chat[0].parts).toEqual([{ type: "text", text: "(Mudança feita na tela) Viagem renomeada." }]);
  });

  it("viagem em inglês: a linha de registro sai em inglês", async () => {
    await defaultTripStore().save({ ...tripFixture, lang: "en" });
    await events(await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "New" }] }));
    const text = (await defaultChatStore().get(ID))[0].parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    expect(text).toMatch(/^\(Change made on screen\) /);
  });

  it("operação que falha (erro ou conflito) não grava linha de registro", async () => {
    await events(await post({ baseVersion: 0, ops: [{ kind: "removeItem", day: 9, index: 0 }] }));
    expect((await post({ baseVersion: 7, ops: [{ kind: "renameTrip", title: "B" }] })).status).toBe(409);
    expect(await defaultChatStore().get(ID)).toEqual([]);
  });

  it("baseVersion velha: 409 com a versão atual e nada muda", async () => {
    await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "A" }] }).then(events);
    const res = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "B" }] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "A viagem mudou em outra aba. Carreguei a versão mais recente.", version: 1 });
    expect((await defaultTripStore().get(ID))?.title).toBe("A");
    expect(await defaultTripStore().versionCount(ID)).toBe(1);
  });

  it("409 no idioma do cookie", async () => {
    const res = await post({ baseVersion: 5, ops: [{ kind: "renameTrip", title: "B" }] }, ID, { cookie: "ta_lang=en" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("The trip changed in another tab. I loaded the latest version.");
  });

  it("viagem ainda não pronta (esqueleto): setNights → 400 localizado; nome e regras passam (I1b)", async () => {
    const { exampleFrame } = await import("@/lib/frame/__fixtures__/frame");
    await defaultTripStore().save({ ...tripFixture, days: [], stage: "frame", frame: { ...exampleFrame(), status: "approved" } });
    const res = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Esta viagem ainda não está pronta; continue na conversa." });
    const en = await post({ baseVersion: 0, ops: [{ kind: "removeItem", day: 1, index: 0 }] }, ID, { cookie: "ta_lang=en" });
    expect(en.status).toBe(400);
    expect((await en.json()).error).toBe("This trip isn't ready yet; continue in the chat.");
    // tela velha (a viagem virou rascunho em outra aba): o conflito vem antes, para ela recarregar e ir à conversa
    expect((await post({ baseVersion: 3, ops: [{ kind: "setNights", base: "lisboa", nights: 2 }] })).status).toBe(409);
    // um lote misto também é recusado inteiro
    expect((await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "A" }, { kind: "setCar", base: "lisboa", use: true }] })).status).toBe(400);
    expect((await defaultTripStore().get(ID))?.version).toBeUndefined();

    const ok = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "Rascunho" }, { kind: "addRule", rule: { text: "Sem pressa", kind: "free" } }] });
    expect(ok.status).toBe(200);
    expect((await events(ok)).at(-1)?.type).toBe("done");
    const saved = await defaultTripStore().get(ID);
    expect(saved?.stage).toBe("frame");
    expect(saved?.title).toBe("Rascunho");
  });

  it("corpo inválido: 400 (sem operações, operação desconhecida, mais de 10)", async () => {
    expect((await post({ baseVersion: 0, ops: [] })).status).toBe(400);
    expect((await post({ baseVersion: 0, ops: [{ kind: "nope" }] })).status).toBe(400);
    expect((await post({ ops: [{ kind: "renameTrip", title: "x" }] })).status).toBe(400);
    const many = Array.from({ length: 11 }, () => ({ kind: "renameTrip", title: "x" }));
    expect((await post({ baseVersion: 0, ops: many })).status).toBe(400);
  });

  it("mais de uma operação demorada no lote: 400 localizado e nada muda (M-a)", async () => {
    const ops = [
      { kind: "pinHotel", base: "lisboa", name: "Hotel X" },
      { kind: "setStayType", type: "guesthouse" },
    ];
    const res = await post({ baseVersion: 0, ops });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Uma operação demorada por vez." });
    const en = await post({ baseVersion: 0, ops }, ID, { cookie: "ta_lang=en" });
    expect((await en.json()).error).toBe("One long operation at a time.");
    expect((await defaultTripStore().get(ID))?.version).toBeUndefined();
  });

  it("o lote corre com um prazo de 230 s somado ao signal do pedido (M-c)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(ctrl.signal);
    const res = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "x" }] });
    expect(timeout).toHaveBeenCalledWith(230_000);
    expect((await events(res)).at(-1)).toEqual({ type: "error", error: "Operação cancelada." });
    expect((await defaultTripStore().get(ID))?.version).toBeUndefined();
  });

  it("viagem inexistente: 404", async () => {
    const res = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "x" }] }, "ZzZzZz9999");
    expect(res.status).toBe(404);
  });

  it("erro de operação vira evento error e não salva", async () => {
    const res = await post({ baseVersion: 0, ops: [{ kind: "removeItem", day: 9, index: 0 }] });
    expect(res.status).toBe(200);
    const evs = await events(res);
    expect(evs.at(-1)).toEqual({ type: "error", error: "Dia 9 não existe no roteiro." });
    expect((await defaultTripStore().get(ID))?.version).toBeUndefined();
  });

  it("refineDays sem GOOGLE_GENERATIVE_AI_API_KEY: 500 antes do fluxo; renameTrip não exige a chave", async () => {
    const saved = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    try {
      const res = await post({ baseVersion: 0, ops: [{ kind: "refineDays", instruction: "mais calmo" }] });
      expect(res.status).toBe(500);
      const ok = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "x" }] });
      expect(ok.status).toBe(200);
      await events(ok);
    } finally {
      if (saved !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = saved;
    }
  });

  it("setNights sem GOOGLE_GENERATIVE_AI_API_KEY: 500 com a mensagem de chave; [setNights, addBase]: 400 de uma operação demorada", async () => {
    const saved = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    try {
      const res = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }] });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Falta GOOGLE_GENERATIVE_AI_API_KEY no .env.local." });
      const two = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }, { kind: "addBase", name: "Como", nights: 1, after: "x" }] });
      expect(two.status).toBe(400);
      expect(await two.json()).toEqual({ error: "Uma operação demorada por vez." });
    } finally {
      if (saved !== undefined) process.env.GOOGLE_GENERATIVE_AI_API_KEY = saved;
    }
  });

  it("o prazo é 780 s quando o lote tem operação estrutural", async () => {
    const saved = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key";
    const ctrl = new AbortController();
    ctrl.abort();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(ctrl.signal);
    try {
      const res = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }] });
      await events(res);
      expect(timeout).toHaveBeenCalledWith(780_000);
    } finally {
      if (saved === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
      else process.env.GOOGLE_GENERATIVE_AI_API_KEY = saved;
    }
  });

  it("15 operações estruturais seguidas passam; a 16ª recebe 429 (I5, R7)", async () => {
    const headers = { "x-forwarded-for": "10.9.9.8" };
    for (let i = 0; i < 15; i++) {
      const res = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }] }, ID, headers);
      expect(res.status, `pedido ${i + 1}`).not.toBe(429);
      await res.body?.cancel();
    }
    const over = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }] }, ID, headers);
    expect(over.status).toBe(429);
  });

  it("operação estrutural conta no limite próprio: esgotado, 429 (pt e en); a operação barata do mesmo cliente passa (I5)", async () => {
    const ip = "10.9.9.9";
    for (let i = 0; i < 15; i++) structuralLimiter.check(ip);
    const headers = { "x-forwarded-for": ip };
    const res = await post({ baseVersion: 0, ops: [{ kind: "setNights", base: "x", nights: 2 }] }, ID, headers);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect((await res.json()).error).toMatch(/^Muitas solicitações seguidas/);
    const en = await post({ baseVersion: 0, ops: [{ kind: "removeBase", base: "x" }] }, ID, { ...headers, cookie: "ta_lang=en" });
    expect(en.status).toBe(429);
    expect((await en.json()).error).toMatch(/^Too many requests/);
    const cheap = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "Novo" }] }, ID, headers);
    expect(cheap.status).toBe(200);
    expect((await events(cheap)).at(-1)).toMatchObject({ type: "done" });
    expect((await defaultTripStore().get(ID))?.title).toBe("Novo");
  });

  it("erro que não é do motor: o evento error é amigável e não vaza o texto interno", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(service, "runOps").mockRejectedValue(new Error("internal secret"));
    const res = await post({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "x" }] });
    const evs = await events(res);
    const last = evs.at(-1) as { type: string; error: string };
    expect(last.type).toBe("error");
    expect(last.error).toBeTruthy();
    expect(last.error).not.toContain("internal secret");
  });
});
