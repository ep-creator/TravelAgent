import { requireApiUser } from "@/lib/auth/session";
import { localeFromRequest } from "@/lib/i18n/request";
import { defaultTripStore } from "@/lib/trip/store";

/**
 * Lista resumos das viagens do usuário autenticado, da mais recente para a mais antiga.
 * Criar viagem não passa por aqui: `/api/trips/draft` abre o rascunho e `/api/trips/[id]/build` monta o roteiro.
 */
export async function GET(req?: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const trips = await defaultTripStore().list(
    50,
    { ...(auth.user ? { ownerId: auth.user.id, includeUnowned: auth.user.role === "admin" } : {}), ...(req ? { locale: localeFromRequest(req) } : {}) },
  );
  return Response.json({ trips }, { headers: { "cache-control": "no-store" } });
}
