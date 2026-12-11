import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PublicUser } from "../auth/db";
import { canEditTrip, canReadTrip, hasValidShareToken, readerView } from "./access";
import type { Trip } from "./schema";
import { createTripStore } from "./store";

const admin: PublicUser = { id: "u-admin", email: "admin@a.com", name: "Admin", role: "admin", createdAt: "2026-01-01T00:00:00.000Z" };
const alice: PublicUser = { id: "u-alice", email: "alice@a.com", name: "Alice", role: "user", createdAt: "2026-01-01T00:00:00.000Z" };
const bob: PublicUser = { id: "u-bob", email: "bob@a.com", name: "Bob", role: "user", createdAt: "2026-01-01T00:00:00.000Z" };

const makeTrip = (over: Partial<Trip> = {}): Trip => ({
  id: "AbCdEf1234",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: {
    destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14, kind: "city" },
    inferred: [],
  },
  climate: null,
  places: [],
  days: [{ n: 1, type: "travel", title: "Chegada", summary: "", items: [] }],
  overview: { why: "", neighborhoods: [], checklist: [] },
  ...over,
});

describe("trip ownership & share tokens (AUTH_ENABLED=true)", () => {
  let savedAuth: string | undefined;

  beforeEach(() => {
    savedAuth = process.env.AUTH_ENABLED;
    process.env.AUTH_ENABLED = "true";
  });

  afterEach(() => {
    if (savedAuth === undefined) delete process.env.AUTH_ENABLED;
    else process.env.AUTH_ENABLED = savedAuth;
  });

  it("isola leitura e edição ao dono, permitindo leitura apenas com shareToken válido", () => {
    const t = makeTrip({ ownerId: alice.id, shareToken: "ShareTokenValido_123456" });

    expect(canEditTrip(t, alice)).toBe(true);
    expect(canEditTrip(t, bob)).toBe(false);
    expect(canEditTrip(t, admin)).toBe(false);
    expect(canEditTrip(t, null)).toBe(false);

    expect(canReadTrip(t, bob, null)).toBe(false);
    expect(canReadTrip(t, null, "token-errado")).toBe(false);
    expect(hasValidShareToken(t, "ShareTokenValido_123456")).toBe(true);
    expect(canReadTrip(t, null, "ShareTokenValido_123456")).toBe(true);
    expect(canReadTrip(t, bob, "ShareTokenValido_123456")).toBe(true);
  });

  it("viagens legadas sem ownerId só podem ser editadas por administrador", () => {
    const legacy = makeTrip();
    expect(canEditTrip(legacy, admin)).toBe(true);
    expect(canEditTrip(legacy, alice)).toBe(false);
    expect(canReadTrip(legacy, null)).toBe(false);
  });
});

describe("store ownership helpers", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "store-access-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("claimUnowned associa viagens antigas ao dono e duplicate zera o shareToken", async () => {
    const store = createTripStore(dir);
    await store.save(makeTrip({ id: "LegacyTr01" }));
    await store.save(makeTrip({ id: "AliceTr001", ownerId: alice.id, shareToken: "ShareTokenValido_123456" }));

    expect(await store.list(10, { ownerId: bob.id })).toHaveLength(0);
    expect(await store.list(10, { ownerId: alice.id })).toHaveLength(1);

    const claimed = await store.claimUnowned(admin.id);
    expect(claimed).toBe(1);
    expect((await store.get("LegacyTr01"))?.ownerId).toBe(admin.id);

    const copy = await store.duplicate("AliceTr001", bob.id);
    expect(copy?.ownerId).toBe(bob.id);
    expect(copy?.shareToken).toBeNull();
  });
});

describe("readerView (link compartilhado)", () => {
  it("tira o token, a revisão e os fatos do viajante; o resto fica", () => {
    const t = makeTrip({
      shareToken: "tok",
      profile: { ...makeTrip().profile, notes: ["n"], facts: [{ id: "f1", text: "Passaporte italiano", at: "" }] },
    });
    const v = readerView(t);
    expect(v.shareToken).toBeUndefined();
    expect(v.profile.facts).toBeUndefined();
    expect(v.profile.notes).toEqual(["n"]);
    expect(t.profile.facts).toHaveLength(1);
    expect(readerView(makeTrip()).profile).toEqual(makeTrip().profile);
  });
});
