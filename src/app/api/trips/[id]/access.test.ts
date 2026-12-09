import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTripStore } from "@/lib/trip/store";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";

// usuário logado que NÃO é o dono da viagem
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  isAuthEnabled: () => true,
  requireApiUser: async () => ({ ok: true, user: { id: "intruso", role: "member" } }),
}));

import { POST as OPS } from "./ops/route";
import { POST as UNDO } from "./undo/route";
import { GET as HOTELS } from "./hotels/route";

const ID = "abcdefghij";
let cwd: string;
let ip = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "trip-access-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  await defaultTripStore().save({ ...lodgingTrip(), ownerId: "dono" });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

const ctx = { params: Promise.resolve({ id: ID }) };
const file = () => readFile(join(cwd, ".data", "trips", `${ID}.json`), "utf8").catch(() => null);
const r = (path: string, init: RequestInit = {}) =>
  new Request(`http://localhost/api/trips/${ID}/${path}`, { ...init, headers: { "x-forwarded-for": `10.5.0.${++ip}` } });

describe("sem acesso de edição: 404 e nada muda", () => {
  it("/ops, /undo e /hotels", async () => {
    const before = await defaultTripStore().get(ID);
    expect(before?.ownerId).toBe("dono");
    const fileBefore = await file();
    expect(fileBefore).not.toBeNull();
    const ops = await OPS(r("ops", { method: "POST", body: JSON.stringify({ baseVersion: 0, ops: [{ kind: "renameTrip", title: "x" }] }) }), ctx);
    const undo = await UNDO(r("undo", { method: "POST", body: JSON.stringify({ baseVersion: 0 }) }), ctx);
    const hotels = await HOTELS(r("hotels?base=lisboa"), ctx);
    expect([ops.status, undo.status, hotels.status]).toEqual([404, 404, 404]);
    expect(await defaultTripStore().get(ID)).toEqual(before);
    expect(await file()).toBe(fileBefore);
    expect(await defaultTripStore().versionCount(ID)).toBe(0);
  });
});
