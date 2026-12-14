/** O que conta, sessão e convite têm em comum: erro, tipos, limites dos dados e a conta sem o hash da senha. */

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

export type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
  created_at: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string {
  const e = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 160) throw new AuthError("E-mail inválido.");
  return e;
}

export function normalizeName(raw: string): string {
  const n = raw.trim();
  if (n.length < 2 || n.length > 80) throw new AuthError("O nome precisa ter entre 2 e 80 caracteres.");
  return n;
}

export function validatePassword(raw: string): string {
  if (raw.length < 10 || raw.length > 200) throw new AuthError("A senha precisa ter pelo menos 10 caracteres.");
  return raw;
}

export const toPublicUser = (r: Pick<UserRow, "id" | "email" | "name" | "role" | "created_at">): PublicUser => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  createdAt: r.created_at,
});
