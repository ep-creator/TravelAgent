import { apiText } from "@/lib/i18n/api";
import type { Locale } from "@/lib/i18n/locale";
/**
 * Limite simples por chave (janela fixa, em memória). Protege a cota do Gemini e os serviços
 * gratuitos (Overpass, Open-Meteo) de uso acidental em excesso. Num servidor com várias
 * instâncias, trocar por um armazenamento compartilhado.
 */

export function createRateLimiter(o: { limit: number; windowMs: number; now?: () => number }) {
  const now = o.now ?? (() => Date.now());
  const buckets = new Map<string, { start: number; count: number }>();

  return {
    check(key: string): { ok: true } | { ok: false; retryAfterS: number } {
      const t = now();
      let b = buckets.get(key);
      if (!b || t - b.start > o.windowMs) {
        b = { start: t, count: 0 };
        buckets.set(key, b);
        if (buckets.size > 10_000) {
          for (const [k, v] of buckets) if (t - v.start > o.windowMs) buckets.delete(k);
        }
      }
      if (b.count >= o.limit) return { ok: false, retryAfterS: Math.ceil((b.start + o.windowMs - t) / 1000) };
      b.count++;
      return { ok: true };
    },
  };
}

export function clientKey(req: Request, userId?: string) {
  return clientKeyOf(req.headers, userId);
}

/** A mesma chave a partir dos cabeçalhos (páginas do servidor, que não têm o `Request`). */
export function clientKeyOf(headers: Pick<Headers, "get">, userId?: string) {
  if (userId) return `user:${userId}`;
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}

export function tooManyRequests(retryAfterS: number, locale: Locale = "pt") {
  return Response.json(
    { error: apiText(locale).tooMany(retryAfterS) },
    { status: 429, headers: { "retry-after": String(retryAfterS) } },
  );
}

// limites do app (por usuário autenticado ou IP)
export const chatLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });
export const tripLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });
export const swapLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60_000 });
// operações estruturais do esqueleto (noites, bases, datas): podem gerar dias com IA, mas são um controle direto da tela
export const structuralLimiter = createRateLimiter({ limit: 15, windowMs: 10 * 60_000 });
export const authLimiter = createRateLimiter({ limit: 12, windowMs: 15 * 60_000 });
// por convite, não por endereço: quantas vezes um convite aberto pode consultar se um e-mail já tem conta
export const inviteEmailLimiter = createRateLimiter({ limit: 3, windowMs: 60 * 60_000 });
