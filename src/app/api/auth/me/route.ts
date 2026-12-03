import { defaultAuthStore, ensureAdminFromEnv } from "@/lib/auth/db";
import { getCurrentUser, isAuthEnabled } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authEnabled = isAuthEnabled();
  if (!authEnabled) {
    return Response.json({ authEnabled: false, needsSetup: false, user: null }, { headers: { "cache-control": "no-store" } });
  }
  ensureAdminFromEnv();
  const needsSetup = defaultAuthStore().userCount() === 0;
  const user = await getCurrentUser(req);
  return Response.json({ authEnabled: true, needsSetup, user }, { headers: { "cache-control": "no-store" } });
}
