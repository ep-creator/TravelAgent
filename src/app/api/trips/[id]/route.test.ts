import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore, withTripLock } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";
import { DELETE, GET, PATCH, POST } from "./route";

const tripFixture: Trip = {
  id: "AbCdEf1234",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    destination: { name: "Suíça", latitude: 47.37, longitude: 8.54, kind: "country" },
    inferred: [],
  },
  climate: null,
  places: [],
  days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-id-route-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save(tripFixture);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("/api/trips/[id]", () => {
  it("PATCH renameTrip atualiza o título e GET devolve a viagem renomeada", async () => {
    const patchRes = await PATCH(
      new Request("http://localhost/api/trips/AbCdEf1234", {
        method: "PATCH",
        headers: { "x-forwarded-for": "10.0.0.1" },
        body: JSON.stringify({ kind: "renameTrip", title: "Suíça de Inverno" }),
      }),
      ctx("AbCdEf1234"),
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as Trip;
    expect(updated.title).toBe("Suíça de Inverno");

    const getRes = await GET(new Request("http://localhost/api/trips/AbCdEf1234"), ctx("AbCdEf1234"));
    expect(((await getRes.json()) as Trip).title).toBe("Suíça de Inverno");
  });

  it("PATCH sem baseVersion incrementa version e cria histórico; baseVersion velha dá 409", async () => {
    const patch = (body: unknown) =>
      PATCH(
        new Request("http://localhost/api/trips/AbCdEf1234", { method: "PATCH", headers: { "x-forwarded-for": "10.0.0.5" }, body: JSON.stringify(body) }),
        ctx("AbCdEf1234"),
      );
    const res = await patch({ kind: "renameTrip", title: "A" });
    expect(((await res.json()) as Trip).version).toBe(1);
    expect(await defaultTripStore().versionCount("AbCdEf1234")).toBe(1);

    const stale = await patch({ kind: "renameTrip", title: "B", baseVersion: 0 });
    expect(stale.status).toBe(409);
    expect((await stale.json()).version).toBe(1);
    const ok = await patch({ kind: "renameTrip", title: "C", baseVersion: 1 });
    expect(((await ok.json()) as Trip).version).toBe(2);
    expect((await defaultTripStore().get("AbCdEf1234"))?.title).toBe("C");
  });

  it("PATCH addRule salva a regra; lodgingParking sem text dá 400", async () => {
    const patch = (body: unknown) =>
      PATCH(
        new Request("http://localhost/api/trips/AbCdEf1234", { method: "PATCH", headers: { "x-forwarded-for": "10.0.0.3" }, body: JSON.stringify(body) }),
        ctx("AbCdEf1234"),
      );
    const ok = await patch({ kind: "addRule", rule: { text: "mínimo 2 noites", kind: "minNightsPerBase", value: 2 } });
    expect(ok.status).toBe(200);
    const saved = await defaultTripStore().get("AbCdEf1234");
    expect(saved?.profile.rules).toHaveLength(1);
    expect(saved?.profile.rules?.[0]).toMatchObject({ source: "ui", kind: "minNightsPerBase" });

    const bad = await patch({ kind: "addRule", rule: { kind: "lodgingParking" } });
    expect(bad.status).toBe(400);
  });

  it("PATCH da 31a regra devolve 400", async () => {
    const rules = Array.from({ length: 30 }, (_, i) => ({ id: `r${i + 1}`, text: "x", kind: "free" as const, source: "ui" as const }));
    await defaultTripStore().save({ ...tripFixture, profile: { ...tripFixture.profile, rules } });
    const res = await PATCH(
      new Request("http://localhost/api/trips/AbCdEf1234", { method: "PATCH", headers: { "x-forwarded-for": "10.0.0.4" }, body: JSON.stringify({ kind: "addRule", rule: { text: "y", kind: "free" } }) }),
      ctx("AbCdEf1234"),
    );
    expect(res.status).toBe(400);
  });

  it("POST duplicate cria uma nova viagem com 201 e DELETE exclui", async () => {
    const postRes = await POST(
      new Request("http://localhost/api/trips/AbCdEf1234", {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.2" },
        body: JSON.stringify({ action: "duplicate" }),
      }),
      ctx("AbCdEf1234"),
    );
    expect(postRes.status).toBe(201);
    const copy = (await postRes.json()) as Trip;
    expect(copy.id).not.toBe("AbCdEf1234");
    expect(copy.title).toBe("Suíça (cópia)");

    const delRes = await DELETE(new Request("http://localhost/api/trips/AbCdEf1234", { method: "DELETE" }), ctx("AbCdEf1234"));
    expect(delRes.status).toBe(200);

    const missingRes = await GET(new Request("http://localhost/api/trips/AbCdEf1234"), ctx("AbCdEf1234"));
    expect(missingRes.status).toBe(404);
  });
});

describe("DELETE e a trava da viagem (M-b)", () => {
  it("DELETE espera a operação que segura a trava: a viagem não ressuscita", async () => {
    const store = defaultTripStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let read!: () => void;
    const readDone = new Promise<void>((r) => (read = r));
    // como o runOps: lê a viagem sob a trava, trabalha e salva a versão nova
    const holder = withTripLock("AbCdEf1234", async () => {
      const t = (await store.get("AbCdEf1234"))!;
      read();
      await gate;
      await store.save({ ...t, title: "Editada" });
    });
    await readDone;
    const del = DELETE(new Request("http://localhost/api/trips/AbCdEf1234", { method: "DELETE" }), ctx("AbCdEf1234"));
    setTimeout(release, 50);
    await holder;
    expect((await del).status).toBe(200);
    expect(await store.get("AbCdEf1234")).toBeNull();
  });
});

describe("/api/trips/[id] em inglês", () => {
  it("404 com a mensagem no idioma do cookie", async () => {
    const res = await GET(new Request("http://localhost/api/trips/ZzZzZz9999", { headers: { cookie: "ta_lang=en" } }), ctx("ZzZzZz9999"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Trip not found." });
  });
  it("sem cookie continua em português", async () => {
    const res = await GET(new Request("http://localhost/api/trips/ZzZzZz9999"), ctx("ZzZzZz9999"));
    expect(await res.json()).toEqual({ error: "Viagem não encontrada." });
  });
  it("erro de edição traduzido", async () => {
    const res = await PATCH(
      new Request("http://localhost/api/trips/AbCdEf1234", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie: "ta_lang=en" },
        body: JSON.stringify({ kind: "removeItem", day: 9, index: 0 }),
      }),
      ctx("AbCdEf1234"),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Day 9 isn't in the itinerary." });
  });
});
