/** Idiomas do app. Português é o padrão; o inglês é a alternativa. */
export const LOCALES = ["pt", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pt";

/** Cookie com a escolha do botão PT/EN (lido no servidor e escrito no cliente). */
export const LOCALE_COOKIE = "ta_lang";
export const LOCALE_COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60;

export const isLocale = (v: unknown): v is Locale => v === "pt" || v === "en";

/** Idioma gravado numa viagem/esqueleto: ausente (dados antigos) ou inválido = português. */
export const localeOrDefault = (v: unknown): Locale => (isLocale(v) ? v : DEFAULT_LOCALE);

/** Tag para Intl, <html lang> e o manifesto. */
export const intlTag = (l: Locale): "pt-BR" | "en-US" => (l === "en" ? "en-US" : "pt-BR");

/** O valor do idioma numa tabela { pt, en }. */
export const pick = <T>(table: Record<Locale, T>, l: Locale): T => table[l];

/** O primeiro de pt/en mais bem cotado no Accept-Language (ex.: "en-US,en;q=0.9,pt;q=0.8"). */
function fromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  let best: { locale: Locale; q: number } | null = null;
  for (const part of header.split(",")) {
    const [tag, ...params] = part.trim().split(";");
    const primary = tag.trim().toLowerCase().split("-")[0];
    if (!isLocale(primary)) continue;
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (!Number.isFinite(q) || q <= 0) continue;
    if (!best || q > best.q) best = { locale: primary, q };
  }
  return best?.locale ?? null;
}

/** Cookie válido manda; sem ele, o navegador decide; sem nada, português. */
export function pickLocale(cookie: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  if (isLocale(cookie)) return cookie;
  return fromAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE;
}
