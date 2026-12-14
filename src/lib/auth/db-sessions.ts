import type { DatabaseSync } from "node:sqlite";
import { toPublicUser, type PublicUser, type Role } from "./db-account";
import { randomToken, sha256Hex } from "./password";

type SessionUserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  created_at: string;
  expires_at: string;
};

const SESSION_DAYS = 30;

export function sessionMethods(db: DatabaseSync) {
  const insertSessionStmt = db.prepare("INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)");
  const getSessionStmt = db.prepare(
    "SELECT u.id, u.email, u.name, u.role, u.created_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
  );
  const deleteSessionByTokenStmt = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const deleteSessionsByUserStmt = db.prepare("DELETE FROM sessions WHERE user_id = ?");

  return {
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
  };
}
