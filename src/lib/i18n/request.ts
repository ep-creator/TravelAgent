import { LOCALE_COOKIE, pickLocale, type Locale } from "./locale";

/** Valor de um cookie no cabeçalho bruto, sem depender das APIs do Next. */
export function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Idioma de um pedido às rotas de API: cookie ta_lang, senão Accept-Language. */
export function localeFromRequest(req: Request): Locale {
  return pickLocale(cookieValue(req.headers.get("cookie"), LOCALE_COOKIE), req.headers.get("accept-language"));
}
