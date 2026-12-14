import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AuthError, createAuthStore, type AuthStore } from "./db";
import { hashPassword, sha256Hex, verifyPassword } from "./password";

let dir: string;
let store: AuthStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "auth-db-test-"));
  store = createAuthStore(join(dir, "auth.sqlite"));
});

afterEach(() => {
  vi.useRealTimers();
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

const PASSWORD = "password-1234";
const DAY = 86_400_000;
const START = new Date("2026-12-10T12:00:00.000Z");

const at = (ms: number) => vi.setSystemTime(new Date(START.getTime() + ms));
const stopClock = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
};

const firstAdmin = () => store.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: PASSWORD });
const accept = (token: string, email = "maria@a.com") => store.acceptInvite({ token, email, name: "Maria", password: PASSWORD });

/** Lê o arquivo do banco por fora, em outra conexão. */
function rows(sql: string): Record<string, unknown>[] {
  const db = new DatabaseSync(join(dir, "auth.sqlite"));
  try {
    return db.prepare(sql).all().map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

/** Mensagem e código do erro esperado; falha se não houver erro. */
function failure(run: () => unknown): { message: string; status: number } {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(AuthError);
    return { message: (e as AuthError).message, status: (e as AuthError).status };
  }
  throw new Error("era para falhar");
}

describe("arquivo do banco", () => {
  it("cria a pasta, as tabelas e os índices, na ordem", () => {
    const nested = join(dir, "a", "b", "novo.sqlite");
    createAuthStore(nested).close();
    const db = new DatabaseSync(nested);
    const names = db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
    const columns = (table: string) => db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((r) => r.name);
    const mode = db.prepare("PRAGMA journal_mode").get();
    expect(names.map((r) => `${r.type} ${r.name}`)).toEqual([
      "table users",
      "table sessions",
      "index idx_sessions_token",
      "index idx_sessions_user",
      "table invites",
      "index idx_invites_token",
      "table token_usage",
      "index idx_token_usage_user_date",
    ]);
    expect(columns("users")).toEqual(["id", "email", "name", "role", "password_hash", "created_at"]);
    expect(columns("sessions")).toEqual(["id", "user_id", "token_hash", "user_agent", "created_at", "expires_at"]);
    expect(columns("invites")).toEqual(["id", "token_hash", "email", "role", "created_by", "created_at", "expires_at", "used_at", "used_by"]);
    expect(columns("token_usage")).toEqual([
      "id", "user_id", "model", "input_tokens", "output_tokens", "reasoning_tokens", "cached_tokens", "total_tokens", "created_at",
    ]);
    expect(mode).toEqual({ journal_mode: "wal" });
    db.close();
  });

  it("reabre o arquivo com contas, sessões e convites no lugar", () => {
    const admin = firstAdmin();
    const session = store.createSession(admin.id);
    const invite = store.createInvite({ createdBy: admin.id });
    store.close();

    store = createAuthStore(join(dir, "auth.sqlite"));
    expect(store.listUsers()).toEqual([admin]);
    expect(store.authenticate("admin@a.com", PASSWORD)).toEqual(admin);
    expect(store.getSessionUser(session.token)).toEqual(admin);
    expect(accept(invite.token).role).toBe("user");
  });

  it("guarda só o hash da senha, da sessão e do convite", () => {
    const admin = firstAdmin();
    const session = store.createSession(admin.id);
    const invite = store.createInvite({ createdBy: admin.id });
    expect([session.token, invite.token].map((t) => Buffer.from(t, "base64url").length)).toEqual([32, 24]);
    const [user] = rows("SELECT password_hash FROM users");
    expect(user.password_hash).not.toContain(PASSWORD);
    expect(verifyPassword(PASSWORD, user.password_hash as string)).toBe(true);
    expect(rows("SELECT token_hash FROM sessions")).toEqual([{ token_hash: sha256Hex(session.token) }]);
    expect(rows("SELECT token_hash FROM invites")).toEqual([{ token_hash: sha256Hex(invite.token) }]);
  });
});

describe("contas", () => {
  it("recusa a segunda configuração inicial e continua funcionando depois do erro", () => {
    const admin = firstAdmin();
    const again = () => store.createFirstAdmin({ email: "outro@a.com", name: "Outro", password: PASSWORD });
    expect(failure(again)).toEqual({ message: "A conta inicial já foi configurada.", status: 409 });
    expect(failure(again).status).toBe(409);
    expect(store.listUsers()).toEqual([admin]);
    expect(store.createUser({ email: "outro@a.com", name: "Outro", password: PASSWORD }).role).toBe("user");
  });

  it("confere e-mail, depois nome, depois senha, nos três jeitos de criar conta", () => {
    const admin = firstAdmin();
    const { token } = store.createInvite({ createdBy: admin.id });
    const ways = [
      (a: { email: string; name: string; password: string }) => store.createFirstAdmin(a),
      (a: { email: string; name: string; password: string }) => store.createUser(a),
      (a: { email: string; name: string; password: string }) => store.acceptInvite({ ...a, token }),
    ];
    const email = { message: "E-mail inválido.", status: 400 };
    const name = { message: "O nome precisa ter entre 2 e 80 caracteres.", status: 400 };
    const password = { message: "A senha precisa ter pelo menos 10 caracteres.", status: 400 };
    for (const create of ways) {
      expect(failure(() => create({ email: "sem-arroba", name: "x", password: "curta" }))).toEqual(email);
      expect(failure(() => create({ email: `${"a".repeat(155)}@a.com`, name: "Maria", password: PASSWORD }))).toEqual(email);
      expect(failure(() => create({ email: "maria@a.com", name: " x ", password: "curta" }))).toEqual(name);
      expect(failure(() => create({ email: "maria@a.com", name: "x".repeat(81), password: PASSWORD }))).toEqual(name);
      expect(failure(() => create({ email: "maria@a.com", name: "Maria", password: "123456789" }))).toEqual(password);
      expect(failure(() => create({ email: "maria@a.com", name: "Maria", password: "x".repeat(201) }))).toEqual(password);
    }
    expect(store.userCount()).toBe(1);
    expect(store.getInviteByToken(token)?.valid).toBe(true);
  });

  it("guarda e-mail em minúsculas e nome sem espaços nas pontas, e não repete e-mail", () => {
    firstAdmin();
    const user = store.createUser({ email: "  Maria@A.com ", name: "  Maria  ", password: "1234567890" });
    expect(user).toMatchObject({ email: "maria@a.com", name: "Maria", role: "user" });
    expect(store.getUserByEmail(" MARIA@a.com ")).toEqual(user);
    expect(store.getUserById(user.id)).toEqual(user);
    expect(failure(() => store.createUser({ email: "MARIA@A.COM", name: "Outra", password: PASSWORD }))).toEqual({
      message: "Já existe uma conta com este e-mail.",
      status: 409,
    });
    expect(store.getUserByEmail("ninguem@a.com")).toBeNull();
    expect(store.getUserById("ninguem")).toBeNull();
  });

  it("entra só com e-mail e senha certos e nunca devolve o hash", () => {
    const admin = firstAdmin();
    expect(store.authenticate("  ADMIN@a.com ", PASSWORD)).toEqual(admin);
    expect(Object.keys(store.authenticate("admin@a.com", PASSWORD)!)).toEqual(["id", "email", "name", "role", "createdAt"]);
    expect(store.authenticate("admin@a.com", `${PASSWORD} `)).toBeNull();
    expect(store.authenticate("ninguem@a.com", PASSWORD)).toBeNull();
    expect(store.authenticate("", PASSWORD)).toBeNull();
    expect(store.authenticate("admin@a.com", "")).toBeNull();
  });

  it("lista as contas da mais antiga para a mais nova", () => {
    stopClock();
    const admin = firstAdmin();
    at(2000);
    const late = store.createUser({ email: "b@a.com", name: "Depois", password: PASSWORD });
    at(1000);
    const early = store.createUser({ email: "c@a.com", name: "Antes", password: PASSWORD, role: "admin" });
    expect(store.listUsers()).toEqual([admin, early, late]);
    expect(store.listUsersWithUsage().map((u) => u.id)).toEqual([admin.id, early.id, late.id]);
    expect(early).toMatchObject({ role: "admin", createdAt: "2026-12-10T12:00:01.000Z" });
  });

  it("remove administrador só enquanto sobra outro", () => {
    const admin = firstAdmin();
    const second = store.createUser({ email: "b@a.com", name: "Segundo", password: PASSWORD, role: "admin" });
    expect(store.deleteUser(admin.id)).toBe(true);
    expect(failure(() => store.deleteUser(second.id))).toEqual({
      message: "Não é possível remover a última conta administradora.",
      status: 400,
    });
    expect(store.deleteUser(admin.id)).toBe(false);
  });

  it("remover a conta apaga as sessões, os convites e o consumo dela, mas não o convite que ela usou", () => {
    const admin = firstAdmin();
    const used = store.createInvite({ createdBy: admin.id });
    const maria = accept(used.token);
    const session = store.createSession(maria.id);
    const invite = store.createInvite({ createdBy: maria.id });
    store.recordTokenUsage({ userId: maria.id, model: "m", inputTokens: 1, outputTokens: 1 });

    expect(store.deleteUser(maria.id)).toBe(true);
    expect(store.getSessionUser(session.token)).toBeNull();
    expect(store.getInviteByToken(invite.token)).toBeNull();
    expect(rows("SELECT * FROM token_usage")).toEqual([]);
    expect(store.getInviteByToken(used.token)?.reasonCode).toBe("used");
    expect(rows("SELECT used_by FROM invites")).toEqual([{ used_by: null }]);
  });
});

describe("sessões", () => {
  it("vale 30 dias; no instante do vencimento deixa de valer e é apagada", () => {
    stopClock();
    const admin = firstAdmin();
    const session = store.createSession(admin.id);
    expect(session.expiresAt.toISOString()).toBe("2027-01-09T12:00:00.000Z");
    at(30 * DAY - 1);
    expect(store.getSessionUser(session.token)).toEqual(admin);
    at(30 * DAY);
    expect(rows("SELECT * FROM sessions")).toHaveLength(1);
    expect(store.getSessionUser(session.token)).toBeNull();
    expect(rows("SELECT * FROM sessions")).toEqual([]);
  });

  it("sair encerra só a sessão usada; encerrar todas vale só para aquela conta", () => {
    const admin = firstAdmin();
    const maria = store.createUser({ email: "maria@a.com", name: "Maria", password: PASSWORD });
    const [a1, a2, m] = [store.createSession(admin.id), store.createSession(admin.id), store.createSession(maria.id)];
    store.revokeSession("");
    store.revokeSession(a1.token);
    expect([a1, a2, m].map((s) => store.getSessionUser(s.token)?.id)).toEqual([undefined, admin.id, maria.id]);
    store.revokeUserSessions(admin.id);
    expect([a1, a2, m].map((s) => store.getSessionUser(s.token)?.id)).toEqual([undefined, undefined, maria.id]);
    expect(store.getSessionUser("")).toBeNull();
  });

  it("guarda o navegador em até 200 caracteres e não abre sessão para conta que não existe", () => {
    const admin = firstAdmin();
    store.createSession(admin.id, "x".repeat(300));
    store.createSession(admin.id, null);
    expect(rows("SELECT user_agent FROM sessions ORDER BY rowid")).toEqual([{ user_agent: "x".repeat(200) }, { user_agent: null }]);
    expect(() => store.createSession("ninguem")).toThrow(/FOREIGN KEY/);
  });
});

describe("convites", () => {
  it("vale 7 dias se ninguém disser, e sempre entre 1 e 30", () => {
    stopClock();
    const admin = firstAdmin();
    const days = (expiresInDays?: number) =>
      (Date.parse(store.createInvite({ createdBy: admin.id, expiresInDays }).expiresAt) - START.getTime()) / DAY;
    expect([undefined, 0, -3, 1, 2.6, 30, 99].map(days)).toEqual([7, 1, 1, 1, 3, 30, 30]);
  });

  it("convite usado não serve de novo", () => {
    const admin = firstAdmin();
    const { id, token } = store.createInvite({ createdBy: admin.id });
    const maria = accept(token);
    expect(store.getInviteByToken(token)).toMatchObject({ id, valid: false, reason: "Este convite já foi utilizado.", reasonCode: "used" });
    expect(failure(() => accept(token, "outra@a.com"))).toEqual({ message: "Este convite já foi utilizado.", status: 409 });
    expect(rows("SELECT used_at, used_by FROM invites")).toEqual([{ used_at: maria.createdAt, used_by: maria.id }]);
    expect(store.userCount()).toBe(2);
  });

  it("convite vencido não cria conta", () => {
    stopClock();
    const admin = firstAdmin();
    const { token } = store.createInvite({ createdBy: admin.id, expiresInDays: 1 });
    at(DAY - 1);
    expect(store.getInviteByToken(token)?.valid).toBe(true);
    at(DAY);
    expect(store.getInviteByToken(token)).toMatchObject({ valid: false, reason: "Este convite expirou.", reasonCode: "expired" });
    expect(failure(() => accept(token))).toEqual({ message: "Este convite expirou.", status: 410 });
    expect(store.userCount()).toBe(1);
  });

  it("convite cancelado some e não cria conta", () => {
    const admin = firstAdmin();
    const { id, token } = store.createInvite({ createdBy: admin.id });
    expect(store.revokeInvite(id)).toBe(true);
    expect(store.revokeInvite(id)).toBe(false);
    expect(store.getInviteByToken(token)).toBeNull();
    expect(store.getInviteByToken("")).toBeNull();
    expect(store.listInvites()).toEqual([]);
    expect(failure(() => accept(token))).toEqual({ message: "Convite inválido ou revogado.", status: 404 });
  });

  it("recusa outro e-mail ou e-mail já usado sem gastar o convite", () => {
    const admin = firstAdmin();
    const locked = store.createInvite({ createdBy: admin.id, email: " Maria@A.com " });
    const open = store.createInvite({ createdBy: admin.id, email: "  " });
    expect([locked.email, open.email]).toEqual(["maria@a.com", null]);
    expect(failure(() => accept(locked.token, "outra@a.com"))).toEqual({ message: "Este convite foi emitido para maria@a.com.", status: 400 });
    expect(failure(() => accept(open.token, "admin@a.com"))).toEqual({ message: "Já existe uma conta com este e-mail.", status: 409 });
    expect(failure(() => store.createInvite({ createdBy: admin.id, email: "torto" }))).toEqual({ message: "E-mail inválido.", status: 400 });
    expect(accept(locked.token, "MARIA@a.com").email).toBe("maria@a.com");
    expect(accept(open.token, "outra@a.com").email).toBe("outra@a.com");
  });

  it("a conta nasce com o papel do convite, e a lista vem do mais novo para o mais antigo", () => {
    stopClock();
    const admin = firstAdmin();
    const first = store.createInvite({ createdBy: admin.id, role: "admin", email: "maria@a.com" });
    at(1000);
    const second = store.createInvite({ createdBy: admin.id });
    expect(accept(first.token).role).toBe("admin");
    expect(store.getUserByEmail("maria@a.com")?.role).toBe("admin");
    expect(store.listInvites()).toEqual([
      { id: second.id, email: null, role: "user", createdAt: "2026-12-10T12:00:01.000Z", expiresAt: "2026-12-17T12:00:01.000Z", usedAt: null },
      {
        id: first.id,
        email: "maria@a.com",
        role: "admin",
        createdAt: "2026-12-10T12:00:00.000Z",
        expiresAt: "2026-12-17T12:00:00.000Z",
        usedAt: "2026-12-10T12:00:01.000Z",
      },
    ]);
  });

  it("com duas conexões, vale a primeira: um convite, uma conta; uma configuração inicial", () => {
    const other = createAuthStore(join(dir, "auth.sqlite"));
    try {
      const admin = firstAdmin();
      expect(failure(() => other.createFirstAdmin({ email: "b@a.com", name: "Outro", password: PASSWORD })).status).toBe(409);
      const { token } = store.createInvite({ createdBy: admin.id });
      other.acceptInvite({ token, email: "maria@a.com", name: "Maria", password: PASSWORD });
      expect(failure(() => accept(token, "outra@a.com")).status).toBe(409);
      expect(store.userCount()).toBe(2);
    } finally {
      other.close();
    }
  });
});

describe("consumo", () => {
  it("troca número inválido por zero, arredonda, soma entrada e saída e corta o nome do modelo", () => {
    stopClock();
    const admin = firstAdmin();
    store.recordTokenUsage({ userId: admin.id, model: "m".repeat(200), inputTokens: 10.6, outputTokens: -5, reasoningTokens: NaN, cachedTokens: Infinity });
    expect(rows("SELECT model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, total_tokens, created_at FROM token_usage")).toEqual([
      {
        model: "m".repeat(120),
        input_tokens: 11,
        output_tokens: 0,
        reasoning_tokens: 0,
        cached_tokens: 0,
        total_tokens: 11,
        created_at: START.toISOString(),
      },
    ]);
  });
});

describe("banco do app", () => {
  const boot = { DATA_DIR: "", ADMIN_EMAIL: "", ADMIN_PASSWORD: "", ADMIN_NAME: "" };
  const env = (values: Partial<typeof boot>) => Object.entries({ ...boot, ...values }).forEach(([k, v]) => vi.stubEnv(k, v));
  const login = { ADMIN_EMAIL: " Dono@A.com ", ADMIN_PASSWORD: ` ${PASSWORD} ` };

  let app: typeof import("./db");

  // módulo novo a cada teste, como num processo novo: a conexão do app fica guardada nele
  beforeEach(async () => {
    vi.resetModules();
    app = await import("./db");
  });
  afterEach(() => {
    app.defaultAuthStore().close();
    vi.unstubAllEnvs();
  });

  it("abre travelagent.sqlite na pasta de dados, uma vez só; se a pasta muda, fecha o anterior", () => {
    env({ DATA_DIR: join(dir, "um") });
    const first = app.defaultAuthStore();
    expect(app.defaultAuthStore()).toBe(first);
    first.createFirstAdmin({ email: "admin@a.com", name: "Admin", password: PASSWORD });

    env({ DATA_DIR: join(dir, "dois") });
    const second = app.defaultAuthStore();
    expect(second).not.toBe(first);
    expect(second.userCount()).toBe(0);
    expect(() => first.userCount()).toThrow();

    const file = new DatabaseSync(join(dir, "um", "travelagent.sqlite"));
    expect(file.prepare("SELECT email FROM users").all()).toEqual([expect.objectContaining({ email: "admin@a.com" })]);
    file.close();
  });

  it("cria o administrador das variáveis de ambiente só se ainda não houver conta", () => {
    env({ DATA_DIR: join(dir, "env"), ...login });
    expect(app.ensureAdminFromEnv()).toMatchObject({ email: "dono@a.com", name: "Administrador", role: "admin" });
    expect(app.defaultAuthStore().authenticate("dono@a.com", PASSWORD)?.role).toBe("admin");
    expect(app.ensureAdminFromEnv()).toBeNull();
    expect(app.defaultAuthStore().userCount()).toBe(1);
  });

  it("sem as variáveis, ou com valor inválido, não cria nada e não dá erro", () => {
    env({ DATA_DIR: join(dir, "vazio") });
    expect(app.ensureAdminFromEnv()).toBeNull();
    env({ DATA_DIR: join(dir, "vazio"), ADMIN_EMAIL: login.ADMIN_EMAIL });
    expect(app.ensureAdminFromEnv()).toBeNull();
    env({ DATA_DIR: join(dir, "vazio"), ...login, ADMIN_PASSWORD: "curta" });
    expect(app.ensureAdminFromEnv()).toBeNull();
    expect(app.defaultAuthStore().userCount()).toBe(0);
    env({ DATA_DIR: join(dir, "vazio"), ...login, ADMIN_NAME: " Enzo " });
    expect(app.ensureAdminFromEnv()?.name).toBe("Enzo");
  });
});
