import type { DatabaseSync } from "node:sqlite";
import { AuthError, normalizeEmail, normalizeName, toPublicUser, validatePassword, type PublicUser, type Role, type UserRow } from "./db-account";
import { hashPassword, NO_ACCOUNT_HASH, randomToken, verifyPassword } from "./password";

/** Comandos da tabela de contas. O convite usa dois deles para criar a conta dentro da própria transação. */
export function prepareUserStatements(db: DatabaseSync) {
  const countUsersStmt = db.prepare("SELECT COUNT(*) AS count FROM users");
  const getByEmailStmt = db.prepare("SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = ?");
  const getByIdStmt = db.prepare("SELECT id, email, name, role, created_at FROM users WHERE id = ?");
  const listUsersStmt = db.prepare("SELECT id, email, name, role, created_at FROM users ORDER BY created_at ASC");
  const insertUserStmt = db.prepare("INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  const deleteUserStmt = db.prepare("DELETE FROM users WHERE id = ?");
  const countAdminsStmt = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");

  return { countUsersStmt, getByEmailStmt, getByIdStmt, listUsersStmt, insertUserStmt, deleteUserStmt, countAdminsStmt };
}

export type UserStatements = ReturnType<typeof prepareUserStatements>;

export function userMethods(db: DatabaseSync, stmts: UserStatements) {
  const { countUsersStmt, getByEmailStmt, getByIdStmt, listUsersStmt, insertUserStmt, deleteUserStmt, countAdminsStmt } = stmts;

  return {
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
      // Calcula mesmo sem conta: sair antes deixaria a resposta mais rápida e revelaria quais e-mails existem.
      const matches = verifyPassword(password, row?.password_hash ?? NO_ACCOUNT_HASH);
      return row && matches ? toPublicUser(row) : null;
    },
  };
}
