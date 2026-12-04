import { z } from "zod";
import { AuthError, defaultAuthStore } from "@/lib/auth/db";
import { requireApiAdmin, verifySameOrigin } from "@/lib/auth/session";
import { localizeError, msg } from "@/lib/i18n/api";
import { localeFromRequest } from "@/lib/i18n/request";

const CreateInviteSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("invite"),
    email: z.string().trim().email().optional().or(z.literal("")),
    expiresInDays: z.number().int().min(1).max(30).optional(),
  }),
  z.object({
    mode: z.literal("user"),
    email: z.string().trim().email(),
    name: z.string().trim().min(2).max(80),
    password: z.string().min(10).max(200),
  }),
]);

export async function GET(req: Request) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;

  const store = defaultAuthStore();
  return Response.json(
    { users: store.listUsersWithUsage(), invites: store.listInvites() },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const auth = await requireApiAdmin(req);
  if (!auth.ok) return auth.response;
  if (!verifySameOrigin(req)) return Response.json({ error: msg(req).badOrigin }, { status: 403 });
  if (!auth.user) return Response.json({ error: msg(req).authDisabled }, { status: 400 });

  const parsed = CreateInviteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: msg(req).invalidAccountData }, { status: 400 });
  }

  const store = defaultAuthStore();
  try {
    if (parsed.data.mode === "user") {
      const user = store.createUser(parsed.data);
      return Response.json({ user }, { status: 201 });
    }
    const invite = store.createInvite({
      createdBy: auth.user.id,
      email: parsed.data.email || undefined,
      expiresInDays: parsed.data.expiresInDays,
    });
    return Response.json(
      {
        invite: { id: invite.id, email: invite.email, expiresAt: invite.expiresAt },
        token: invite.token,
        url: `/invite/${invite.token}`,
      },
      { status: 201 },
    );
  } catch (e) {
    if (e instanceof AuthError) return Response.json({ error: localizeError(e.message, localeFromRequest(req)) }, { status: e.status });
    throw e;
  }
}
