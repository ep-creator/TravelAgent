import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { defaultAuthStore, ensureAdminFromEnv, type PublicUser } from "./db";
import { apiText } from "@/lib/i18n/api";
import type { Locale } from "@/lib/i18n/locale";
import { localeFromRequest } from "@/lib/i18n/request";

export const SESSION_COOKIE = "ta_session";

export function isAuthEnabled(): boolean {
  if (process.env.AUTH_ENABLED === "true") return true;
  if (process.env.AUTH_ENABLED === "false") return false;
  return process.env.NODE_ENV !== "test";
}

export function sessionCookieOptions(expires: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.COOKIE_SECURE === "false" ? false : process.env.NODE_ENV === "production",
    expires,
  };
}

export async function extractCookieToken(req?: Request): Promise<string | null> {
  if (req) {
    const raw = req.headers.get("cookie");
    if (!raw) return null;
    for (const part of raw.split(";")) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === SESSION_COOKIE) {
        return decodeURIComponent(part.slice(eq + 1).trim());
      }
    }
    return null;
  }
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

export async function getCurrentUser(req?: Request): Promise<PublicUser | null> {
  if (!isAuthEnabled()) return null;
  const token = await extractCookieToken(req);
  if (!token) return null;
  return defaultAuthStore().getSessionUser(token);
}

/** Idioma das mensagens: o informado, senão o do pedido, senão português. */
const localeOf = (req?: Request, locale?: Locale): Locale => locale ?? (req ? localeFromRequest(req) : "pt");

export async function requireApiUser(
  req?: Request,
  locale?: Locale,
): Promise<{ ok: true; user: PublicUser | null } | { ok: false; response: Response }> {
  if (!isAuthEnabled()) return { ok: true, user: null };
  const user = await getCurrentUser(req);
  if (!user) {
    return { ok: false, response: Response.json({ error: apiText(localeOf(req, locale)).loginRequired }, { status: 401 }) };
  }
  return { ok: true, user };
}

export async function requireApiAdmin(
  req?: Request,
  locale?: Locale,
): Promise<{ ok: true; user: PublicUser | null } | { ok: false; response: Response }> {
  const auth = await requireApiUser(req, locale);
  if (!auth.ok) return auth;
  if (isAuthEnabled() && auth.user?.role !== "admin") {
    return { ok: false, response: Response.json({ error: apiText(localeOf(req, locale)).adminOnly }, { status: 403 }) };
  }
  return auth;
}

export async function requirePageUser(nextPath?: string): Promise<PublicUser | null> {
  if (!isAuthEnabled()) return null;
  ensureAdminFromEnv();
  if (defaultAuthStore().userCount() === 0) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login");
  return user;
}

/** Evita CSRF básico conferindo cabeçalho Origin contra Host / X-Forwarded-Host quando presente. */
export function verifySameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const hostHeader = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim().toLowerCase();
  return !hostHeader || originHost === hostHeader;
}
