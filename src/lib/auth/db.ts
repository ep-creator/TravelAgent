import { dataPath } from "../data-dir";
import type { PublicUser } from "./db-account";
import { inviteMethods } from "./db-invites";
import { openAuthDb } from "./db-open";
import { sessionMethods } from "./db-sessions";
import { usageMethods } from "./db-usage";
import { prepareUserStatements, userMethods } from "./db-users";

/** Entrada única do banco de contas: o resto do app importa daqui, não das partes `db-*`. */
export { AuthError, type PublicUser, type Role } from "./db-account";
export type { InviteSummary } from "./db-invites";
export type { UserTokenUsage, UserWithUsage } from "./db-usage";

export function createAuthStore(dbPath: string) {
  const db = openAuthDb(dbPath);
  const userStmts = prepareUserStatements(db);

  return {
    ...userMethods(db, userStmts),
    ...sessionMethods(db),
    ...inviteMethods(db, userStmts),
    ...usageMethods(db),

    ping(): boolean {
      const row = db.prepare("SELECT 1 AS ok").get() as { ok: number } | undefined;
      return row?.ok === 1;
    },

    close(): void {
      db.close();
    },
  };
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
