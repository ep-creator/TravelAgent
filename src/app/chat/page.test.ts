import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultChatStore } from "@/lib/chat/store";
import { defaultTripStore } from "@/lib/trip/store";

// a página roda fora do Next: cabeçalhos, idioma e usuário vêm daqui
const env = vi.hoisted(() => ({ ip: "10.5.0.1", user: null as null | { id: string; role: "member" } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": env.ip }) }));
vi.mock("@/lib/i18n/server", () => ({ getLocale: async () => "pt" }));
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  requirePageUser: async () => env.user,
}));

import ChatPage from "./page";

let cwd: string;
let n = 0;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "chat-page-"));
  vi.spyOn(process, "cwd").mockReturnValue(cwd);
  env.ip = `10.5.0.${++n}`;
  env.user = null;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(cwd, { recursive: true, force: true });
});

/** Abre /chat e devolve para onde a página redirecionou (o `redirect` do Next lança um erro com o destino). */
async function visit(q?: string): Promise<string> {
  try {
    await ChatPage({ searchParams: Promise.resolve(q ? { q } : {}), params: Promise.resolve({}) } as PageProps<"/chat">);
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw e;
  }
  throw new Error("a página não redirecionou");
}

describe("/chat", () => {
  it("segunda visita volta ao mesmo rascunho intocado; a pergunta vai junto", async () => {
    const first = await visit();
    expect(first).toMatch(/^\/chat\/[A-Za-z0-9_-]{10}$/);
    expect(await visit()).toBe(first);
    expect(await visit("Lisboa em março")).toBe(`${first}?q=${encodeURIComponent("Lisboa em março")}`);
    expect(await defaultTripStore().list(50)).toHaveLength(1);
  });

  it("rascunho com conversa não é reaproveitado", async () => {
    const first = await visit();
    await defaultChatStore().append(first.split("/").at(-1)!, [{ id: "u1", role: "user", parts: [{ type: "text", text: "oi" }] }]);
    expect(await visit()).not.toBe(first);
  });

  it("o rascunho de outra pessoa nunca é reaproveitado", async () => {
    env.user = { id: "ana", role: "member" };
    const ana = await visit();
    env.user = { id: "bia", role: "member" };
    const bia = await visit();
    expect(bia).not.toBe(ana);
    const trip = await defaultTripStore().get(bia.split("/").at(-1)!);
    expect(trip?.ownerId).toBe("bia");
  });
});
