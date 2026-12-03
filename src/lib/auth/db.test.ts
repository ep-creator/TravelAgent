import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthError, createAuthStore, type AuthStore } from "./db";
import { hashPassword, verifyPassword } from "./password";

let dir: string;
let store: AuthStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-db-test-"));
  store = createAuthStore(join(dir, "auth.sqlite"));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("password hashing", () => {
  it("gera hash scrypt com sal aleatório e valida corretamente", () => {
    const h1 = hashPassword("minhasenha123");
    const h2 = hashPassword("minhasenha123");
    expect(h1).not.toBe(h2);
    expect(verifyPassword("minhasenha123", h1)).toBe(true);
    expect(verifyPassword("outrasenha123", h1)).toBe(false);
    expect(verifyPassword("minhasenha123", "invalid-format")).toBe(false);
  });
});

describe("auth SQLite store", () => {
  it("cria apenas o primeiro administrador, autentica e impede segunda configuração inicial", () => {
    expect(store.userCount()).toBe(0);
    expect(store.ping()).toBe(true);

    const admin = store.createFirstAdmin({
      email: "Admin@Exemplo.com",
      name: "Enzo",
      password: "segredo-super-forte",
    });
    expect(admin.role).toBe("admin");
    expect(admin.email).toBe("admin@exemplo.com");
    expect(store.userCount()).toBe(1);

    expect(() =>
      store.createFirstAdmin({ email: "outro@exemplo.com", name: "Outro", password: "segredo-super-forte" }),
    ).toThrow(AuthError);

    expect(store.authenticate("ADMIN@exemplo.com", "segredo-super-forte")?.id).toBe(admin.id);
    expect(store.authenticate("admin@exemplo.com", "senha-errada")).toBeNull();
  });

  it("cria sessões com validade e revoga corretamente", () => {
    const admin = store.createFirstAdmin({ email: "a@a.com", name: "Enzo", password: "password-1234" });
    const session = store.createSession(admin.id, "vitest");
    expect(store.getSessionUser(session.token)?.id).toBe(admin.id);
    expect(store.getSessionUser("token-falso")).toBeNull();

    store.revokeSession(session.token);
    expect(store.getSessionUser(session.token)).toBeNull();
  });

  it("emite convite com trava de e-mail, resgata em transação única e bloqueia reutilização", () => {
    const admin = store.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: "password-1234" });
    const inv = store.createInvite({ createdBy: admin.id, email: "Maria@A.com" });
    expect(store.getInviteByToken(inv.token)?.valid).toBe(true);

    expect(() =>
      store.acceptInvite({ token: inv.token, email: "intruso@a.com", name: "Intruso", password: "password-1234" }),
    ).toThrow(AuthError);

    const guest = store.acceptInvite({
      token: inv.token,
      email: "maria@a.com",
      name: "Maria",
      password: "maria-password-123",
    });
    expect(guest.role).toBe("user");
    expect(store.getInviteByToken(inv.token)?.valid).toBe(false);

    expect(() =>
      store.acceptInvite({ token: inv.token, email: "maria2@a.com", name: "Maria 2", password: "maria-password-123" }),
    ).toThrow(AuthError);
  });

  it("impede apagar o último administrador mas permite remover convidados", () => {
    const admin = store.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: "password-1234" });
    const guest = store.createUser({ email: "guest@a.com", name: "Guest", password: "password-1234" });

    expect(() => store.deleteUser(admin.id)).toThrow(AuthError);
    expect(store.deleteUser(guest.id)).toBe(true);
    expect(store.listUsers()).toHaveLength(1);
  });

  it("registra e agrega uso de tokens por usuário no mês atual e no acumulado", () => {
    const admin = store.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: "password-1234" });
    const guest = store.createUser({ email: "guest@a.com", name: "Guest", password: "password-1234" });

    store.recordTokenUsage({
      userId: admin.id,
      model: "gemini-4-carbon",
      inputTokens: 1200,
      outputTokens: 450,
      reasoningTokens: 200,
      cachedTokens: 300,
      createdAt: "2026-12-03T10:00:00.000Z",
    });
    store.recordTokenUsage({
      userId: admin.id,
      model: "gemini-4-neon",
      inputTokens: 500,
      outputTokens: 150,
      createdAt: "2026-11-28T10:00:00.000Z",
    });

    const listed = store.listUsersWithUsage(new Date("2026-12-10T00:00:00.000Z"));
    expect(listed).toHaveLength(2);

    const a = listed.find((u) => u.id === admin.id)!;
    expect(a.usage).toEqual({
      requests: 2,
      inputTokens: 1700,
      outputTokens: 600,
      reasoningTokens: 200,
      cachedTokens: 300,
      totalTokens: 2300,
      monthTotalTokens: 1650,
      monthRequests: 1,
      lastUsedAt: "2026-12-03T10:00:00.000Z",
    });

    const g = listed.find((u) => u.id === guest.id)!;
    expect(g.usage).toEqual({
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      monthTotalTokens: 0,
      monthRequests: 0,
      lastUsedAt: null,
    });
  });
});
