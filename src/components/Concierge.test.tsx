/** Na conversa, um botão principal por vez: com uma decisão à espera, "Enviar" cede a vez a ela. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AgentUIMessage } from "@/lib/frame/client";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import { getDict } from "@/lib/i18n/dict";
import type { TravelerProfile } from "@/lib/profile";
import { Concierge } from "./Concierge";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/" }));
vi.mock("@/lib/map/view", () => ({ useMapMode() {} }));
vi.mock("./SiteHeader", () => ({ SiteHeader: () => null }));

const t = getDict("pt");
const READY = {
  inferred: [], destination: { name: "Lisboa", country: "Portugal", latitude: 38.7, longitude: -9.1, kind: "city" }, origin: "Recife", when: { startDate: "2026-11-10", endDate: "2026-11-15" },
  party: { type: "couple", size: 2 }, pacing: "balanced", budget: { level: "moderate" }, interests: ["história"], lodging: { type: "hotel", breakfast: "required" }, driving: "no",
} as unknown as TravelerProfile;
const frame = (status: TripFrame["status"]): TripFrame => ({ ...exampleFrame(), status });
const tool = (name: string, f: TripFrame) => ({ type: `tool-${name}`, toolCallId: name, state: "output-available", input: {}, output: { ok: true, frame: f } });
/** A conversa com o cartão na tela; aprovado, traz também a resposta da aprovação. */
const card = (f: TripFrame) =>
  [{ id: "a1", role: "assistant", parts: [tool("proposeFrame", frame("draft")), ...(f.status === "approved" ? [tool("approveFrame", f)] : [])] }] as unknown as AgentUIMessage[];

/** Os nomes dos botões cheios, na ordem da tela. */
const filled = (messages: AgentUIMessage[], f: TripFrame | null, profile = READY) => {
  const html = renderToStaticMarkup(<Concierge tripId="abcdefghij" initialMessages={messages} initialQuery="" initialProfile={profile} initialFrame={f} />);
  return [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>(.*?)<\/button>/g)].filter(([, cls]) => cls.split(" ").includes("bg-ink") && cls.includes("min-h-11")).map(([, , label]) => label);
};

describe("Concierge: o botão principal", () => {
  it("sem decisão à espera, é Enviar", () => {
    expect(filled([], null)).toEqual([t.chat.send]);
  });
  it("com o cartão em rascunho na tela, é Aprovar", () => {
    expect(filled(card(frame("draft")), frame("draft"))).toEqual([t.frame.approve]);
  });
  it("com o cartão aprovado, é Montar roteiro", () => {
    expect(filled(card(frame("approved")), frame("approved"))).toEqual([t.chat.build]);
  });
  it("rascunho sem cartão na conversa não tem botão de aprovar: continua Enviar", () => {
    expect(filled([], frame("draft"))).toEqual([t.chat.send]);
  });
  it("aprovado, mas ainda falta saber algo: continua Enviar", () => {
    expect(filled(card(frame("approved")), frame("approved"), { ...READY, origin: undefined })).toEqual([t.chat.send]);
  });
});
