import type { DatabaseSync } from "node:sqlite";
import { inviteEmailLimiter } from "../ratelimit";
import { AuthError, normalizeEmail, normalizeName, validatePassword, type PublicUser, type Role } from "./db-account";
import type { UserStatements } from "./db-users";
import { hashPassword, randomToken, sha256Hex } from "./password";

export type InviteSummary = {
  id: string;
  email: string | null;
  role: Role;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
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

export function inviteMethods(db: DatabaseSync, { getByEmailStmt, insertUserStmt }: Pick<UserStatements, "getByEmailStmt" | "insertUserStmt">) {
  const insertInviteStmt = db.prepare(
    "INSERT INTO invites (id, token_hash, email, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const getInviteByHashStmt = db.prepare(
    "SELECT id, email, role, created_by, created_at, expires_at, used_at, used_by FROM invites WHERE token_hash = ?",
  );
  const listInvitesStmt = db.prepare("SELECT id, email, role, created_at, expires_at, used_at FROM invites ORDER BY created_at DESC");
  const markInviteUsedStmt = db.prepare("UPDATE invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL");
  const deleteInviteStmt = db.prepare("DELETE FROM invites WHERE id = ?");

  return {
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
        // Conta antes de consultar o e-mail: em pausa, a resposta é a mesma com ou sem conta. E-mail livre gasta o
        // convite, então só se repetem os que já têm conta. Convite com e-mail fixo só fala daquele e-mail.
        if (!inv.email && !inviteEmailLimiter.check(inv.id).ok) {
          throw new AuthError("Muitas tentativas com este convite. Tente de novo daqui a uma hora.", 429);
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
  };
}
