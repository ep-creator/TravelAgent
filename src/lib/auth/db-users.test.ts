import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { scryptSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthStore } from "./db";

// O cálculo continua o de verdade; aqui ele só passa a ser contado.
vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  return { ...real, scryptSync: vi.fn(real.scryptSync) };
});

const scrypt = vi.mocked(scryptSync);
const PASSWORD = "segredo-super-forte";

/** Tudo o que pesa no tempo do cálculo: tamanho da senha, do sal e do resultado, e os parâmetros. */
const workDone = () => scrypt.mock.calls.map(([password, salt, length, params]) => [String(password).length, String(salt).length, length, params]);

let dir: string;
let store: AuthStore;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "auth-users-test-"));
  vi.resetModules();
  scrypt.mockClear();
  const { createAuthStore } = await import("./db");
  store = createAuthStore(join(dir, "auth.sqlite"));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("entrar não revela quem tem conta", () => {
  it("com e-mail sem conta, faz o mesmo cálculo de senha de quando a senha está errada", () => {
    store.createFirstAdmin({ email: "ana@exemplo.com", name: "Ana", password: PASSWORD });

    scrypt.mockClear();
    expect(store.authenticate("ana@exemplo.com", "senha-errada-1")).toBeNull();
    const withAccount = workDone();

    scrypt.mockClear();
    expect(store.authenticate("ninguem@exemplo.com", "senha-errada-1")).toBeNull();
    expect(withAccount).toHaveLength(1);
    expect(workDone()).toEqual(withAccount);
  });

  it("já na primeira tentativa depois de abrir o app, calcula uma vez só", () => {
    expect(scrypt).not.toHaveBeenCalled();
    expect(store.authenticate("ninguem@exemplo.com", PASSWORD)).toBeNull();
    expect(scrypt).toHaveBeenCalledTimes(1);
  });

  it("e-mail ou senha vazios nem chegam ao cálculo", () => {
    expect(store.authenticate("  ", PASSWORD)).toBeNull();
    expect(store.authenticate("ninguem@exemplo.com", "")).toBeNull();
    expect(scrypt).not.toHaveBeenCalled();
  });

  it("entra com maiúsculas e espaços no e-mail", () => {
    const ana = store.createFirstAdmin({ email: "ana@exemplo.com", name: "Ana", password: PASSWORD });
    expect(store.authenticate("  ANA@Exemplo.com ", PASSWORD)).toEqual(ana);
  });
});
