import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore, withTripLock } from "@/lib/trip/store";
import type { Trip } from "@/lib/trip/schema";
import * as route from "./route";
import { DELETE, GET, POST } from "./route";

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
  it("PATCH saiu (405): só GET, POST (duplicar) e DELETE; a edição passa por /ops", () => {
    expect("PATCH" in route).toBe(false);
    expect("PUT" in route).toBe(false);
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
});
