/** Na administração, só o botão da ação em andamento fica ocupado (e com o foco); os outros esperam, desativados. */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InviteSummary, UserWithUsage } from "@/lib/auth/db";
import { getDict } from "@/lib/i18n/dict";
import { createHost, propsOf } from "../trip/__fixtures__/react-host";

const t = getDict("pt").admin;
const usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cachedTokens: 0, totalTokens: 0, requests: 0, monthTotalTokens: 0, monthRequests: 0, lastUsedAt: null };
const guest = { id: "u2", name: "Convidado", email: "convidado@example.com", role: "guest", usage } as unknown as UserWithUsage;
const invite = { id: "i1", email: null, expiresAt: "2999-01-01T00:00:00.000Z", usedAt: null } as unknown as InviteSummary;

vi.setConfig({ testTimeout: 20_000 });
let host: Awaited<ReturnType<typeof createHost>>;
beforeEach(async () => {
  host = await createHost(vi.stubGlobal);
});
afterEach(async () => {
  await host.unmount();
  vi.unstubAllGlobals();
});

const state = () =>
  Object.fromEntries(
    host.container.findAll((n) => n.nodeName === "BUTTON").map((b) => {
      const p = propsOf(b);
      return [b.textContent, p.disabled ? "desativado" : p["aria-busy"] ? "ocupado" : "livre"];
    }),
  );
const click = (label: string) => act(async () => void (propsOf(host.container.findAll((n) => n.nodeName === "BUTTON" && n.textContent === label)[0]).onClick as () => void)());

it("revogar um convite ocupa só o botão dele, e tudo volta quando a resposta chega", async () => {
  let answer: (r: Response) => void = () => {};
  vi.stubGlobal("fetch", () => new Promise<Response>((ok) => (answer = ok)));
  const { AdminPanel } = await import("./AdminPanel");
  await host.render(<AdminPanel currentUserId="u1" initialUsers={[guest]} initialInvites={[invite]} />);
  await click(t.revoke);
  expect(state()).toEqual({ [t.generate]: "desativado", [t.revoke]: "ocupado", [t.refresh]: "desativado", [t.remove]: "desativado", [t.createDirect]: "desativado" });
  await act(async () => answer(new Response("{}", { status: 500 })));
  expect(new Set(Object.values(state()))).toEqual(new Set(["livre"]));
});
