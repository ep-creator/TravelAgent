import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getDict } from "@/lib/i18n/dict";
import { SharePanel, type useTripShare } from "./SharePanel";

const tx = getDict("pt").trip;
const buttons = (shared: boolean, shareBusy = false) => {
  const link: ReturnType<typeof useTripShare> = { shareUrl: shared ? "http://localhost/trip/abc?share=ficha" : null, shareBusy, share: async () => {}, toggleShare: async () => {} };
  const html = renderToStaticMarkup(<SharePanel link={link} shared={shared} onClose={() => {}} />);
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, label]) => ({ label, attrs }));
};
const filled = (shared: boolean) => buttons(shared).filter((b) => b.attrs.includes(" bg-ink")).map((b) => b.label);

describe("SharePanel", () => {
  it("um botão principal por vez: ativar enquanto está desligado, copiar depois de ligado", () => {
    expect(filled(false)).toEqual([tx.enableLink]);
    expect(filled(true)).toEqual([tx.copyLink]);
  });

  it("enquanto liga ou desliga, o botão continua com o foco, sem `disabled`", () => {
    const [toggle] = buttons(true, true);
    expect(toggle.label).toBe(tx.disableLink);
    expect(toggle.attrs).toContain('aria-busy="true"');
    expect(toggle.attrs).not.toMatch(/ disabled=/);
  });
});
