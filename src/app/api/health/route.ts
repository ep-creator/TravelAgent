import { defaultAuthStore } from "@/lib/auth/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const ok = defaultAuthStore().ping();
    return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[api/health]", e);
    return Response.json({ ok: false }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
