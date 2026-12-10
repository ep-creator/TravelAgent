import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChatStore, type ChatStore } from "@/lib/chat/store";
import { findOrCreateDraft } from "./draft";
import { createTripStore, type TripStore } from "./store";

let dir: string;
let store: TripStore;
let chats: ChatStore;
let created: number;
const allow = () => {
  created++;
  return { ok: true as const };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "trip-draft-"));
  store = createTripStore(join(dir, "trips"));
  chats = createChatStore(join(dir, "trips", "chats"));
  created = 0;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const draft = (ownerId?: string) => findOrCreateDraft({ store, chatStore: chats, ownerId, locale: "pt", limit: allow });

describe("findOrCreateDraft", () => {
  it("segunda visita: o mesmo rascunho intocado, sem gastar o limite", async () => {
    const a = await draft("ana");
    const b = await draft("ana");
    expect(a).toMatchObject({ ok: true, reused: false });
    expect(b).toMatchObject({ ok: true, reused: true });
    if (!a.ok || !b.ok) throw new Error("esperava rascunho");
    expect(b.trip.id).toBe(a.trip.id);
    expect(created).toBe(1);
  });

  it("rascunho que já tem conversa não é reaproveitado", async () => {
    const a = await draft("ana");
    if (!a.ok) throw new Error("esperava rascunho");
    await chats.append(a.trip.id, [{ id: "u1", role: "user", parts: [{ type: "text", text: "Lisboa" }] }]);
    const b = await draft("ana");
    if (!b.ok) throw new Error("esperava rascunho");
    expect(b.reused).toBe(false);
    expect(b.trip.id).not.toBe(a.trip.id);
  });

  it("rascunho que já mudou (versão > 0) ou passou da entrevista não é reaproveitado", async () => {
    const a = await draft("ana");
    if (!a.ok) throw new Error("esperava rascunho");
    await store.save({ ...a.trip, profile: { inferred: [], pacing: "slow" }, version: 1 });
    const b = await draft("ana");
    if (!b.ok) throw new Error("esperava rascunho");
    expect(b.trip.id).not.toBe(a.trip.id);
  });

  it("o rascunho de outra pessoa nunca é reaproveitado; sem login, só os sem dono", async () => {
    const ana = await draft("ana");
    const bia = await draft("bia");
    const nobody = await draft(undefined);
    if (!ana.ok || !bia.ok || !nobody.ok) throw new Error("esperava rascunho");
    expect(new Set([ana.trip.id, bia.trip.id, nobody.trip.id]).size).toBe(3);
    expect(bia.trip.ownerId).toBe("bia");
    expect(nobody.trip.ownerId).toBeUndefined();
    const again = await draft(undefined);
    expect(again).toMatchObject({ ok: true, reused: true, trip: { id: nobody.trip.id } });
  });

  it("o mais recente dos intocados", async () => {
    const old = await draft("ana");
    if (!old.ok) throw new Error("esperava rascunho");
    await store.save({ ...old.trip, createdAt: "2026-01-01T00:00:00.000Z" });
    const fresh = await store.get(old.trip.id);
    await store.save({ ...fresh!, id: "Recente001", createdAt: "2026-12-01T00:00:00.000Z" });
    const b = await draft("ana");
    expect(b).toMatchObject({ ok: true, reused: true, trip: { id: "Recente001" } });
  });

  it("criar acima do limite: recusa com o tempo de espera, nada gravado", async () => {
    const r = await findOrCreateDraft({ store, chatStore: chats, ownerId: "ana", locale: "pt", limit: () => ({ ok: false, retryAfterS: 42 }) });
    expect(r).toEqual({ ok: false, retryAfterS: 42 });
    expect(await store.list(50)).toEqual([]);
  });

  it("guarda o idioma quando é inglês; rascunho de outro idioma não é reaproveitado", async () => {
    const pt = await findOrCreateDraft({ store, chatStore: chats, locale: "pt", limit: allow });
    const en = await findOrCreateDraft({ store, chatStore: chats, locale: "en", limit: allow });
    expect(en).toMatchObject({ ok: true, reused: false, trip: { lang: "en", stage: "interview", version: 0 } });
    if (!pt.ok || !en.ok) throw new Error("esperava rascunho");
    expect(en.trip.id).not.toBe(pt.trip.id);
    expect(await findOrCreateDraft({ store, chatStore: chats, locale: "en", limit: allow })).toMatchObject({ reused: true, trip: { id: en.trip.id } });
  });
});
