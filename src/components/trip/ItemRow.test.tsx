/** A linha de uma parada: a duração sugerida aparece uma vez só, com ou sem horário marcado. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/i18n/client";
import type { Day, Item } from "@/lib/trip/schema";
import { createHost } from "./__fixtures__/react-host";

// a primeira montagem carrega o React inteiro: com a máquina ocupada, passa dos 5 s de praxe
vi.setConfig({ testTimeout: 20_000 });
let host: Awaited<ReturnType<typeof createHost>>;

const item = (over: Partial<Item>): Item => ({ slot: "morning", placeId: null, title: "Castelo", note: "", walkMinFromPrev: null, role: "anchor", ...over });
/** O texto da linha, com "|" entre as partes. */
const row = async (over: Partial<Item>) => {
  const { ItemRow } = await import("./ItemRow");
  const day = { n: 1, type: "normal", title: "Dia", summary: "", items: [item(over)] } as Day;
  await host.render(
    <LocaleProvider locale="pt">
      <ItemRow day={day} index={0} num={null} currency="BRL" />
    </LocaleProvider>,
  );
  return host.container
    .findAll((n) => n.nodeName === "SPAN" && n.childNodes.every((c) => c.nodeName === "#text"))
    .map((n) => n.textContent.trim());
};

beforeEach(async () => {
  host = await createHost((name, value) => vi.stubGlobal(name, value));
});
afterEach(async () => {
  await host.unmount();
  vi.unstubAllGlobals();
});

describe("duração da parada", () => {
  it.each(["anchor", "secondary"] as const)("%s sem horário: só na coluna do horário", async (role) => {
    expect(await row({ role, durationMin: 90 })).toEqual(["~1 h 30", "Castelo"]);
  });

  it("sem horário, o preço continua embaixo do título", async () => {
    expect(await row({ durationMin: 90, price: { low: 60, high: 90 } })).toEqual(["~1 h 30", "Castelo", "Ingresso ≈ R$ 60–90 por pessoa (estimativa)"]);
  });

  it("com horário, a coluna é do horário e a duração fica embaixo do título", async () => {
    expect(await row({ time: "09:30", durationMin: 120 })).toEqual(["09:30", "Castelo", "~2 h"]);
  });

  it("refeição sem horário: a coluna diz o que é, a duração fica embaixo", async () => {
    expect(await row({ role: "meal", slot: "lunch", durationMin: 60 })).toEqual(["Almoço", "Castelo", "~1 h"]);
  });

  it("sem horário nem duração: sugestão", async () => {
    expect(await row({})).toEqual(["Sugestão", "Castelo"]);
  });
});
