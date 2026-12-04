import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataPath } from "../data-dir";
import { hashPassword, randomToken, sha256Hex, verifyPassword } from "./password";

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export type Role = "admin" | "user";

export type PublicUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
};

export type InviteSummary = {
  id: string;
  email: string | null;
  role: Role;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
};

export type UserTokenUsage = {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  totalTokens: number;
  monthTotalTokens: number;
  monthRequests: number;
  lastUsedAt: string | null;
};

export type UserWithUsage = PublicUser & {
  usage: UserTokenUsage;
};

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
  created_at: string;
};

type SessionUserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  created_at: string;
  expires_at: string;
};

type InviteRow = {
  id: string;
  email: string | null;
  role: Role;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
};

const SESSION_DAYS = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(raw: string): string {
  const e = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 160) throw new AuthError("E-mail inválido.");
  return e;
}

function normalizeName(raw: string): string {
  const n = raw.trim();
  if (n.length < 2 || n.length > 80) throw new AuthError("O nome precisa ter entre 2 e 80 caracteres.");
  return n;
}

function validatePassword(raw: string): string {
  if (raw.length < 10 || raw.length > 200) throw new AuthError("A senha precisa ter pelo menos 10 caracteres.");
  return raw;
}

const toPublicUser = (r: Pick<UserRow, "id" | "email" | "name" | "role" | "created_at">): PublicUser => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  createdAt: r.created_at,
});

export function createAuthStore(dbPath: string) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      email TEXT COLLATE NOCASE,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      used_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_invites_token ON invites(token_hash);

    CREATE TABLE IF NOT EXISTS token_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      cached_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_token_usage_user_date ON token_usage(user_id, created_at);
  `);

  const countUsersStmt = db.prepare("SELECT COUNT(*) AS count FROM users");
  const getByEmailStmt = db.prepare("SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = ?");
  const getByIdStmt = db.prepare("SELECT id, email, name, role, created_at FROM users WHERE id = ?");
  const listUsersStmt = db.prepare("SELECT id, email, name, role, created_at FROM users ORDER BY created_at ASC");
  const insertUserStmt = db.prepare("INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const deleteUserStmt = db.prepare("DELETE FROM users WHERE id = ?");
  const countAdminsStmt = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");

  const insertSessionStmt = db.prepare("INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)");
  const getSessionStmt = db.prepare(
    "SELECT u.id, u.email, u.name, u.role, u.created_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
  );
  const deleteSessionByTokenStmt = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const deleteSessionsByUserStmt = db.prepare("DELETE FROM sessions WHERE user_id = ?");

  const insertInviteStmt = db.prepare(
    "INSERT INTO invites (id, token_hash, email, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const getInviteByHashStmt = db.prepare(
    "SELECT id, email, role, created_by, created_at, expires_at, used_at, used_by FROM invites WHERE token_hash = ?",
  );
  const listInvitesStmt = db.prepare("SELECT id, email, role, created_at, expires_at, used_at FROM invites ORDER BY created_at DESC");
  const markInviteUsedStmt = db.prepare("UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL");
  const deleteInviteStmt = db.prepare("DELETE FROM invites WHERE id = ?");

  const insertUsageStmt = db.prepare(
    "INSERT INTO token_usage (id, user_id, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, total_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const listUsersWithUsageStmt = db.prepare(`
    SELECT
      u.id, u.email, u.name, u.role, u.created_at,
      COUNT(t.id) AS requests,
      COALESCE(SUM(t.input_tokens), 0) AS input_tokens,
      COALESCE(SUM(t.output_tokens), 0) AS output_tokens,
      COALESCE(SUM(t.reasoning_tokens), 0) AS reasoning_tokens,
      COALESCE(SUM(t.cached_tokens), 0) AS cached_tokens,
      COALESCE(SUM(t.total_tokens), 0) AS total_tokens,
      COALESCE(SUM(CASE WHEN t.created_at LIKE ? THEN t.total_tokens ELSE 0 END), 0) AS month_total_tokens,
      COALESCE(SUM(CASE WHEN t.created_at LIKE ? THEN 1 ELSE 0 END), 0) AS month_requests,
      MAX(t.created_at) AS last_used_at
    FROM users u
    LEFT JOIN token_usage t ON t.user_id = u.id
    GROUP BY u.id
    ORDER BY u.created_at ASC
  `);

  const store = {
    userCount(): number {
      const row = countUsersStmt.get() as { count: number };
      return Number(row.count ?? 0);
    },

    getUserByEmail(email: string): PublicUser | null {
      const row = getByEmailStmt.get(email.trim().toLowerCase()) as UserRow | undefined;
      return row ? toPublicUser(row) : null;
    },

    getUserById(id: string): PublicUser | null {
      const row = getByIdStmt.get(id) as Omit<UserRow, "password_hash"> | undefined;
      return row ? toPublicUser(row) : null;
    },

    listUsers(): PublicUser[] {
      const rows = listUsersStmt.all() as Array<Omit<UserRow, "password_hash">>;
      return rows.map(toPublicUser);
    },

    deleteUser(id: string): boolean {
      const target = this.getUserById(id);
      if (!target) return false;
      if (target.role === "admin") {
        const admins = (countAdminsStmt.get() as { count: number }).count;
        if (admins <= 1) throw new AuthError("Não é possível remover a última conta administradora.", 400);
      }
      const res = deleteUserStmt.run(id);
      return Number(res.changes) > 0;
    },

    createFirstAdmin(input: { email: string; name: string; password: string }): PublicUser {
      const email = normalizeEmail(input.email);
      const name = normalizeName(input.name);
      const password = validatePassword(input.password);
      const id = randomToken(9);
      const createdAt = new Date().toISOString();
      const hash = hashPassword(password);

      db.exec("BEGIN IMMEDIATE");
      try {
        if (this.userCount() > 0) throw new AuthError("A conta inicial já foi configurada.", 409);
        insertUserStmt.run(id, email, name, "admin", hash, createdAt);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return { id, email, name, role: "admin", createdAt };
    },

    createUser(input: { email: string; name: string; password: string; role?: Role }): PublicUser {
      const email = normalizeEmail(input.email);
      const name = normalizeName(input.name);
      const password = validatePassword(input.password);
      const role: Role = input.role === "admin" ? "admin" : "user";
      if (getByEmailStmt.get(email)) throw new AuthError("Já existe uma conta com este e-mail.", 409);
      const id = randomToken(9);
      const createdAt = new Date().toISOString();
      insertUserStmt.run(id, email, name, role, hashPassword(password), createdAt);
      return { id, email, name, role, createdAt };
    },

    authenticate(emailRaw: string, password: string): PublicUser | null {
      const email = emailRaw.trim().toLowerCase();
      if (!email || !password) return null;
      const row = getByEmailStmt.get(email) as UserRow | undefined;
      if (!row || !verifyPassword(password, row.password_hash)) return null;
      return toPublicUser(row);
    },

    createSession(userId: string, userAgent?: string | null): { token: string; expiresAt: Date } {
      const token = randomToken(32);
      const now = new Date();
      const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
      insertSessionStmt.run(randomToken(9), userId, sha256Hex(token), userAgent?.slice(0, 200) ?? null, now.toISOString(), expiresAt.toISOString());
      return { token, expiresAt };
    },

    getSessionUser(token: string): PublicUser | null {
      if (!token) return null;
      const tokenHash = sha256Hex(token);
      const row = getSessionStmt.get(tokenHash) as SessionUserRow | undefined;
      if (!row) return null;
      if (row.expires_at <= new Date().toISOString()) {
        deleteSessionByTokenStmt.run(tokenHash);
        return null;
      }
      return toPublicUser(row);
    },

    revokeSession(token: string): void {
      if (!token) return;
      deleteSessionByTokenStmt.run(sha256Hex(token));
    },

    revokeUserSessions(userId: string): void {
      deleteSessionsByUserStmt.run(userId);
    },

    createInvite(input: { createdBy: string; email?: string; role?: Role; expiresInDays?: number }): {
      id: string;
      token: string;
      email: string | null;
      expiresAt: string;
    } {
      const id = randomToken(9);
      const token = randomToken(24);
      const email = input.email?.trim() ? normalizeEmail(input.email) : null;
      const role: Role = input.role === "admin" ? "admin" : "user";
      const days = Math.min(30, Math.max(1, Math.round(input.expiresInDays ?? 7)));
      const now = new Date();
      const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
      insertInviteStmt.run(id, sha256Hex(token), email, role, input.createdBy, now.toISOString(), expiresAt);
      return { id, token, email, expiresAt };
    },

    getInviteByToken(token: string): { id: string; email: string | null; expiresAt: string; valid: boolean; reason?: string; reasonCode?: "used" | "expired" } | null {
      if (!token) return null;
      const row = getInviteByHashStmt.get(sha256Hex(token)) as InviteRow | undefined;
      if (!row) return null;
      if (row.used_at) return { id: row.id, email: row.email, expiresAt: row.expires_at, valid: false, reason: "Este convite já foi utilizado.", reasonCode: "used" };
      if (row.expires_at <= new Date().toISOString()) {
        return { id: row.id, email: row.email, expiresAt: row.expires_at, valid: false, reason: "Este convite expirou.", reasonCode: "expired" };
      }
      return { id: row.id, email: row.email, expiresAt: row.expires_at, valid: true };
    },

    listInvites(): InviteSummary[] {
      const rows = listInvitesStmt.all() as Array<Omit<InviteRow, "created_by" | "used_by">>;
      return rows.map((r) => ({
        id: r.id,
        email: r.email,
        role: r.role,
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        usedAt: r.used_at,
      }));
    },

    revokeInvite(id: string): boolean {
      const res = deleteInviteStmt.run(id);
      return Number(res.changes) > 0;
    },

    acceptInvite(input: { token: string; email: string; name: string; password: string }): PublicUser {
      const email = normalizeEmail(input.email);
      const name = normalizeName(input.name);
      const password = validatePassword(input.password);
      const tokenHash = sha256Hex(input.token);
      const nowIso = new Date().toISOString();

      db.exec("BEGIN IMMEDIATE");
      try {
        const inv = getInviteByHashStmt.get(tokenHash) as InviteRow | undefined;
        if (!inv) throw new AuthError("Convite inválido ou revogado.", 404);
        if (inv.used_at) throw new AuthError("Este convite já foi utilizado.", 409);
        if (inv.expires_at <= nowIso) throw new AuthError("Este convite expirou.", 410);
        if (inv.email && inv.email.toLowerCase() !== email) {
          throw new AuthError(`Este convite foi emitido para ${inv.email}.`, 400);
        }
        if (getByEmailStmt.get(email)) throw new AuthError("Já existe uma conta com este e-mail.", 409);

        const userId = randomToken(9);
        insertUserStmt.run(userId, email, name, inv.role, hashPassword(password), nowIso);
        const upd = markInviteUsedStmt.run(nowIso, userId, inv.id);
        if (Number(upd.changes) !== 1) throw new AuthError("Este convite já foi utilizado.", 409);
        db.exec("COMMIT");
        return { id: userId, email, name, role: inv.role, createdAt: nowIso };
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },

    recordTokenUsage(input: {
      userId: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      reasoningTokens?: number;
      cachedTokens?: number;
      createdAt?: string;
    }): void {
      const cleanInt = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
      const inp = cleanInt(input.inputTokens);
      const out = cleanInt(input.outputTokens);
      const reason = cleanInt(input.reasoningTokens);
      const cached = cleanInt(input.cachedTokens);
      const total = inp + out;
      const createdAt = input.createdAt ?? new Date().toISOString();
      insertUsageStmt.run(randomToken(9), input.userId, input.model.slice(0, 120), inp, out, reason, cached, total, createdAt);
    },

    listUsersWithUsage(now: Date = new Date()): UserWithUsage[] {
      const monthLike = `${now.toISOString().slice(0, 7)}%`;
      const rows = listUsersWithUsageStmt.all(monthLike, monthLike) as Array<{
        id: string;
        email: string;
        name: string;
        role: Role;
        created_at: string;
        requests: number;
        input_tokens: number;
        output_tokens: number;
        reasoning_tokens: number;
        cached_tokens: number;
        total_tokens: number;
        month_total_tokens: number;
        month_requests: number;
        last_used_at: string | null;
      }>;
      return rows.map((r) => ({
        ...toPublicUser(r),
        usage: {
          requests: Number(r.requests ?? 0),
          inputTokens: Number(r.input_tokens ?? 0),
          outputTokens: Number(r.output_tokens ?? 0),
          reasoningTokens: Number(r.reasoning_tokens ?? 0),
          cachedTokens: Number(r.cached_tokens ?? 0),
          totalTokens: Number(r.total_tokens ?? 0),
          monthTotalTokens: Number(r.month_total_tokens ?? 0),
          monthRequests: Number(r.month_requests ?? 0),
          lastUsedAt: r.last_used_at ?? null,
        },
      }));
    },

    ping(): boolean {
      const row = db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
      return row?.ok === 1;
    },

    close(): void {
      db.close();
    },
  };

  return store;
}

export type AuthStore = ReturnType<typeof createAuthStore>;

let cachedStore: { path: string; store: AuthStore } | null = null;

export function defaultAuthStore(): AuthStore {
  const path = dataPath("travelagent.sqlite");
  if (!cachedStore || cachedStore.path !== path) {
    cachedStore?.store.close();
    cachedStore = { path, store: createAuthStore(path) };
  }
  return cachedStore.store;
}

/** Cria o administrador inicial a partir de ADMIN_EMAIL / ADMIN_PASSWORD se não houver usuários ainda. */
export function ensureAdminFromEnv(): PublicUser | null {
  const email = process.env.ADMIN_EMAIL?.trim();
  const password = process.env.ADMIN_PASSWORD?.trim();
  const name = process.env.ADMIN_NAME?.trim() || "Administrador";
  if (!email || !password) return null;
  const store = defaultAuthStore();
  if (store.userCount() > 0) return null;
  try {
    return store.createFirstAdmin({ email, name, password });
  } catch {
    return null;
  }
}
