import { requireApiUser } from "@/lib/auth/session";
import { getUsage } from "@/lib/sources/usage";

export const dynamic = "force-dynamic";

/** Uso mensal da SerpApi. 204 quando não há chave configurada. */
export async function GET(req?: Request) {
  const auth = await requireApiUser(req);
  if (!auth.ok) return auth.response;
  const usage = await getUsage();
  if (!usage) return new Response(null, { status: 204 });
  return Response.json(usage, { headers: { "cache-control": "no-store" } });
}
