import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { defaultChatStore } from "@/lib/chat/store";
import type { Trip } from "@/lib/trip/schema";
import { readNdjson } from "@/lib/trip/ndjson";
import { POST as OPS } from "../ops/route";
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
  cwd = await mkdtemp(join(tmpdir(), "trip-undo-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save(tripFixture);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ id: ID }) };
const req = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/trips/${ID}/${path}`, { method: "POST", headers: { "x-forwarded-for": `10.2.0.${++ip}`, ...headers }, body: JSON.stringify(body) });

describe("POST /api/trips/[id]/undo", () => {
  it("depois de um /ops devolve o título antigo e o label", async () => {
    const ops = await OPS(req("ops", { baseVersion: 0, ops: [{ kind: "renameTrip", title: "Novo" }] }), ctx);
    await readNdjson(ops.body!, () => {});
    const res = await POST(req("undo", { baseVersion: 1 }), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { trip: Trip; label: string };
    expect(body.trip.title).toBe("Título antigo");
    expect(body.trip.version).toBe(2);
    expect(body.label).toBe("Viagem renomeada.");
    expect((await defaultTripStore().get(ID))?.title).toBe("Título antigo");
  });

  it("desfazer pela tela grava 'desfeito: <rótulo>' na conversa; desfazer que falha não grava", async () => {
    const none = await POST(req("undo", { baseVersion: 0 }), ctx);
    expect(none.status).toBe(400);
    expect(await defaultChatStore().get(ID)).toEqual([]);
    await readNdjson((await OPS(req("ops", { baseVersion: 0, ops: [{ kind: "renameTrip", title: "Novo" }] }), ctx)).body!, () => {});
    await POST(req("undo", { baseVersion: 1 }), ctx);
    const chat = await defaultChatStore().get(ID);
    expect(chat).toHaveLength(2);
    expect(chat[1].metadata).toEqual({ log: true });
    expect(chat[1].parts).toEqual([{ type: "text", text: "(Mudança feita na tela) desfeito: Viagem renomeada." }]);
  });

  it("sem histórico: 400 com a mensagem no idioma do pedido", async () => {
    const pt = await POST(req("undo", { baseVersion: 0 }), ctx);
    expect(pt.status).toBe(400);
    expect(await pt.json()).toEqual({ error: "Não há o que desfazer." });
    const en = await POST(req("undo", { baseVersion: 0 }, { cookie: "ta_lang=en" }), ctx);
    expect(await en.json()).toEqual({ error: "Nothing to undo." });
  });

  it("baseVersion velha: 409 com a versão atual", async () => {
    const res = await POST(req("undo", { baseVersion: 7 }), ctx);
    expect(res.status).toBe(409);
    expect((await res.json()).version).toBe(0);
  });

  it("corpo inválido: 400; viagem inexistente: 404", async () => {
    expect((await POST(req("undo", {}), ctx)).status).toBe(400);
    const missing = await POST(req("undo", { baseVersion: 0 }), { params: Promise.resolve({ id: "ZzZzZz9999" }) });
    expect(missing.status).toBe(404);
  });
});
