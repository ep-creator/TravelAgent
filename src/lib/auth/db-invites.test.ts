import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { scryptSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthError, createAuthStore, type AuthStore } from "./db";

// O cálculo continua o de verdade; aqui ele só passa a ser contado.
vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  return { ...real, scryptSync: vi.fn(real.scryptSync) };
});

const PASSWORD = "segredo-super-forte";
const HOUR = 3_600_000;
const START = new Date("2026-12-10T12:00:00.000Z");
const TAKEN = { message: "Já existe uma conta com este e-mail.", status: 409 };
const PAUSED = { message: "Muitas tentativas com este convite. Tente de novo daqui a uma hora.", status: 429 };

let dir: string;
let store: AuthStore;
let adminId: string;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  dir = mkdtempSync(join(tmpdir(), "auth-invites-test-"));
  store = createAuthStore(join(dir, "auth.sqlite"));
  adminId = store.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: PASSWORD }).id;
});

afterEach(() => {
  vi.useRealTimers();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const invite = (email?: string) => store.createInvite({ createdBy: adminId, email });
const accept = (token: string, email: string) => store.acceptInvite({ token, email, name: "Maria", password: PASSWORD });
const refusal = (token: string, email: string) => {
  try {
    accept(token, email);
  } catch (e) {
    if (e instanceof AuthError) return { message: e.message, status: e.status };
    throw e;
  }
  return null;
};
const guessThreeTimes = (token: string) => [1, 2, 3].map(() => refusal(token, "admin@a.com"));

describe("um convite não serve para descobrir quem tem conta", () => {
  it("avisa três vezes que o e-mail já tem conta; depois responde igual com ou sem conta", () => {
    const { token } = invite();
    expect(guessThreeTimes(token)).toEqual([TAKEN, TAKEN, TAKEN]);

    vi.mocked(scryptSync).mockClear();
    expect(refusal(token, "admin@a.com")).toEqual(PAUSED);
    expect(refusal(token, "livre@a.com")).toEqual(PAUSED);
    // o cálculo da senha é o que pesa no tempo: em pausa, nenhum dos dois casos chega nele
    expect(scryptSync).not.toHaveBeenCalled();
    expect(store.getInviteByToken(token)?.valid).toBe(true);
    expect(store.userCount()).toBe(1);
  });

  it("quem se enganou duas vezes ainda cria a conta com outro e-mail", () => {
    const { token } = invite();
    refusal(token, "admin@a.com");
    refusal(token, "admin@a.com");
    expect(accept(token, "maria@a.com").email).toBe("maria@a.com");
  });

  it("passada uma hora, o convite volta a funcionar", () => {
    const { token } = invite();
    guessThreeTimes(token);
    vi.setSystemTime(START.getTime() + HOUR);
    expect(refusal(token, "maria@a.com")).toEqual(PAUSED);
    vi.setSystemTime(START.getTime() + HOUR + 1);
    expect(accept(token, "maria@a.com").email).toBe("maria@a.com");
  });

  it("a pausa de um convite não atinge os outros", () => {
    guessThreeTimes(invite().token);
    expect(accept(invite().token, "maria@a.com").email).toBe("maria@a.com");
  });

  it("em pausa, convite cancelado ou vencido continua dizendo o que houve", () => {
    const revoked = invite();
    const expired = store.createInvite({ createdBy: adminId, expiresInDays: 1 });
    guessThreeTimes(revoked.token);
    store.revokeInvite(revoked.id);
    expect(refusal(revoked.token, "maria@a.com")?.status).toBe(404);

    vi.setSystemTime(START.getTime() + 24 * HOUR - 1);
    guessThreeTimes(expired.token);
    vi.setSystemTime(START.getTime() + 24 * HOUR);
    expect(refusal(expired.token, "maria@a.com")?.status).toBe(410);
  });

  it("convite com e-mail fixo não entra em pausa: ele só fala daquele e-mail", () => {
    const { token } = invite("admin@a.com");
    expect([...guessThreeTimes(token), refusal(token, "admin@a.com")]).toEqual([TAKEN, TAKEN, TAKEN, TAKEN]);
    expect(refusal(token, "maria@a.com")).toEqual({ message: "Este convite foi emitido para admin@a.com.", status: 400 });
  });
});
