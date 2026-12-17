import { describe, expect, it } from "vitest";
import { emptyProfile, TravelerProfileSchema } from "@/lib/profile";
import { mergeProfile } from "@/lib/profile/merge";
import { currencyOf, estimateBudget, formatItemPrice, formatRange, peopleOf } from "./budget";
import type { Item, Trip } from "./schema";
import type { Place } from "@/lib/tools/places";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { frameBudget, frameDays } from "@/lib/frame/budget";

const item = (price: Item["price"], placeId: string | null = "osm:node/1"): Item => ({
  slot: "morning",
  placeId,
  title: "Lugar",
  note: "",
  walkMinFromPrev: null,
  price,
});

// casal, 3 dias (2 noites), voo 1500–2500/pessoa, diária 300–500, comida 120–200/dia/pessoa,
// transporte 20–40/dia/pessoa, atividades: 2 itens 50–80 e 0–0 por pessoa
const trip: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: mergeProfile(emptyProfile(), {
    destination: { name: "Recife", latitude: -8.05, longitude: -34.88 },
    party: { type: "couple" },
    when: { month: "novembro", days: 3 },
    pacing: "slow",
    origin: "São Paulo",
  }),
  climate: null,
  places: [],
  days: [
    { n: 1, title: "A", summary: "", items: [item({ low: 50, high: 80 }), item(null, null)] },
    { n: 2, title: "B", summary: "", items: [item({ low: 0, high: 0 })] },
    { n: 3, title: "C", summary: "", items: [] },
  ],
  overview: { why: "", neighborhoods: [], checklist: [] },
  costs: {
    flightPerPerson: { low: 1500, high: 2500 },
    lodgingPerNight: { low: 300, high: 500 },
    foodPerDayPerPerson: { low: 120, high: 200 },
    localTransportPerDayPerPerson: { low: 20, high: 40 },
  },
};

describe("estimateBudget", () => {
  it("o código soma: voos × pessoas, noites × diária, dias × pessoas × comida e transporte, atividades × pessoas", () => {
    const b = estimateBudget(trip)!;
    expect(b.total).toEqual({
      low: 2 * 1500 + 2 * 300 + 3 * 2 * 120 + 3 * 2 * 20 + 2 * 50,
      high: 2 * 2500 + 2 * 500 + 3 * 2 * 200 + 3 * 2 * 40 + 2 * 80,
    });
    expect(b).toMatchObject({ currency: "BRL", people: 2, peopleAssumed: true, nights: 2 });
    expect(b.lines.map((l) => [l.key, l.range])).toEqual([
      ["flights", { low: 3000, high: 5000 }],
      ["lodging", { low: 600, high: 1000 }],
      ["food", { low: 720, high: 1200 }],
      ["transport", { low: 120, high: 240 }],
      ["activities", { low: 100, high: 160 }],
    ]);
  });

  it("usa o tamanho do grupo quando informado; senão, o padrão do tipo", () => {
    const sized = estimateBudget({ ...trip, profile: { ...trip.profile, party: { type: "couple", size: 4 } } })!;
    expect(sized).toMatchObject({ people: 4, peopleAssumed: false });
    const family = estimateBudget({ ...trip, profile: { ...trip.profile, party: { type: "family" } } })!;
    expect(family.peopleAssumed).toBe(true);
    expect(family.people).toBe(3);
  });

  it("moeda do perfil e ao menos 1 noite", () => {
    const oneDay = estimateBudget({
      ...trip,
      profile: { ...trip.profile, budget: { currency: "EUR" } },
      days: [trip.days[0]],
    })!;
    expect(oneDay.currency).toBe("EUR");
    expect(oneDay.nights).toBe(1);
  });

  it("faixa invertida é corrigida", () => {
    const b = estimateBudget({ ...trip, costs: { ...trip.costs!, lodgingPerNight: { low: 500, high: 300 } } })!;
    expect(b.lines.find((l) => l.key === "lodging")!.range).toEqual({ low: 600, high: 1000 });
  });

  it("nenhum item com preço: a linha de atividades fica fora e o total não a soma", () => {
    const noPrices = { ...trip, days: trip.days.map((d) => ({ ...d, items: d.items.map((it) => ({ ...it, price: undefined })) })) };
    const b = estimateBudget(noPrices)!;
    expect(b.lines.map((l) => l.key)).toEqual(["flights", "lodging", "food", "transport"]);
    expect(b.total).toEqual({ low: 3000 + 600 + 720 + 120, high: 5000 + 1000 + 1200 + 240 });
  });

  it("refeições não entram nas atividades: a comida já está na linha diária", () => {
    const lugar = (id: string, kind: Place["kind"]): Place => ({ id, name: id, kind, latitude: 0, longitude: 0, distanceM: 0 });
    const comRestaurante: Trip = {
      ...trip,
      places: [lugar("osm:node/10", "food"), lugar("osm:node/11", "museum"), lugar("osm:node/12", "cafe")],
      days: [
        {
          n: 1,
          title: "A",
          summary: "",
          items: [
            { ...item({ low: 80, high: 150 }, "osm:node/10"), slot: "lunch" },
            item({ low: 30, high: 40 }, "osm:node/11"),
            item({ low: 20, high: 30 }, "osm:node/12"),
          ],
        },
      ],
    };
    const b = estimateBudget(comRestaurante)!;
    const act = b.lines.find((l) => l.key === "activities")!;
    expect(act.label).toBe("Atrações e passeios");
    expect(act.range).toEqual({ low: 2 * 30, high: 2 * 40 });
    // só restaurantes com preço: a linha não entra
    const soComida = { ...comRestaurante, days: [{ ...comRestaurante.days[0], items: [comRestaurante.days[0].items[0]] }] };
    expect(estimateBudget(soComida)!.lines.map((l) => l.key)).not.toContain("activities");
  });

  it("moeda inválida no perfil cai para BRL", () => {
    const b = estimateBudget({ ...trip, profile: { ...trip.profile, budget: { currency: "US$" } } })!;
    expect(b.currency).toBe("BRL");
    expect(() => formatRange(b.total, b.currency)).not.toThrow();
  });

  it("viagem antiga, sem custos: sem orçamento", () => {
    expect(estimateBudget({ ...trip, costs: undefined })).toBeNull();
  });
});

describe("formatRange", () => {
  it("símbolo uma vez e travessão; grátis quando o máximo é 0", () => {
    expect(formatRange({ low: 80, high: 150 }, "BRL")).toBe("R$ 80–150");
    expect(formatRange({ low: 1500, high: 2500 }, "BRL")).toBe("R$ 1.500–2.500");
    expect(formatRange({ low: 0, high: 0 }, "BRL")).toBe("Grátis");
    expect(formatRange({ low: 60, high: 60 }, "BRL")).toBe("R$ 60");
  });

  it("moeda que o Intl recusa não derruba a tela: número pt-BR com o código na frente", () => {
    expect(formatRange({ low: 1500, high: 2500 }, "US$")).toBe("US$ 1.500–2.500");
  });
});

describe("formatItemPrice", () => {
  it("preço do item rotulado como estimativa", () => {
    expect(formatItemPrice({ low: 80, high: 150 }, "BRL")).toBe("≈ R$ 80–150 por pessoa (estimativa)");
    expect(formatItemPrice({ low: 0, high: 0 }, "BRL")).toBe("Grátis (estimativa)");
  });
});

describe("currencyOf", () => {
  it("código em caixa alta; sem moeda, a padrão do idioma", () => {
    expect(currencyOf({ inferred: [], budget: { currency: "usd" } })).toBe("USD");
    expect(currencyOf({ inferred: [] })).toBe("BRL");
  });

  it.each([
    ["US$", "USD"], ["us$", "USD"], ["U$S", "USD"], ["U$D", "USD"], ["R$ ", "BRL"], ["AU$", "AUD"], ["CA$", "CAD"], ["NZ$", "NZD"],
    ["HK$", "HKD"], ["NT$", "TWD"], ["MX$", "MXN"], ["CN¥", "CNY"], ["JP¥", "JPY"],
  ])("a escrita %s, que o perfil aceita gravar, vale %s nos dois idiomas", (currency, code) => {
    const profile = TravelerProfileSchema.parse({ budget: { amount: 9000, currency } });
    expect(currencyOf(profile, "pt")).toBe(code);
    expect(currencyOf(profile, "en")).toBe(code);
  });

  it.each(["$", "$$$", "kr."])("a escrita ambígua %s não é adivinhada: vale a padrão do idioma", (currency) => {
    expect(currencyOf({ inferred: [], budget: { currency } }, "pt")).toBe("BRL");
    expect(currencyOf({ inferred: [], budget: { currency } }, "en")).toBe("USD");
  });
});

describe("peopleOf", () => {
  it("tamanho informado ou padrão do tipo", () => {
    expect(peopleOf({ inferred: [], party: { type: "friends", size: 5 } })).toEqual({ people: 5, assumed: false });
    expect(peopleOf({ inferred: [], party: { type: "family" } })).toEqual({ people: 3, assumed: true });
    expect(peopleOf({ inferred: [], party: { type: "solo" } })).toEqual({ people: 1, assumed: true });
  });
});

describe("estimateBudget com esqueleto", () => {
  const frame = exampleFrame();
  const withFrame: Trip = {
    ...trip,
    frame,
    days: [
      {
        n: 1,
        title: "A",
        summary: "",
        items: [
          { ...item({ low: 30, high: 40 }, "osm:node/1"), role: "anchor" },
          { ...item({ low: 80, high: 150 }, "osm:node/2"), slot: "lunch", role: "meal" },
          { ...item({ low: 10, high: 20 }, "osm:node/3"), role: "secondary" },
        ],
      },
    ],
  };

  it("as linhas vêm do frame, com origem; o voo é do Google", () => {
    const b = estimateBudget(withFrame)!;
    const fb = frameBudget(frame, withFrame.profile);
    expect(b.lines.slice(0, fb.lines.length)).toEqual(fb.lines);
    expect(b.lines.find((l) => l.key === "flights")).toMatchObject({ source: "google", range: { low: 10000, high: 10000 } });
    expect(b.lines.every((l) => l.source)).toBe(true);
    expect(b).toMatchObject({ people: 2, peopleAssumed: false, nights: frameDays(frame) - 1 });
  });

  it("atividades: ingressos dos itens que não são refeição × pessoas", () => {
    const b = estimateBudget(withFrame)!;
    expect(b.lines.at(-1)).toEqual({ key: "activities", label: "Atrações e passeios", range: { low: 2 * 40, high: 2 * 60 }, source: "estimate" });
    const sum = b.lines.reduce((s, l) => ({ low: s.low + l.range.low, high: s.high + l.range.high }), { low: 0, high: 0 });
    expect(b.total).toEqual(sum);
  });

  it("com frame, os custos do modelo são ignorados", () => {
    expect(estimateBudget({ ...withFrame, costs: undefined })).toEqual(estimateBudget(withFrame));
  });

  it("viagem antiga, sem esqueleto: os custos foram estimados em real quando \"US$\" não era entendido, e continuam em real", () => {
    const old = (currency: string): Trip => ({ ...trip, profile: { ...trip.profile, budget: { amount: 9000, currency } } });
    expect(estimateBudget(old("US$"))?.currency).toBe("BRL");
    expect(estimateBudget(old("USD"))?.currency).toBe("USD");
  });

  it("viagem em inglês sem moeda explícita usa USD (com e sem frame)", () => {
    expect(estimateBudget({ ...trip, lang: "en" })?.currency).toBe("USD");
    expect(estimateBudget(trip)?.currency).toBe("BRL");
    const enFrame = { ...frame, currency: "USD" };
    expect(estimateBudget({ ...withFrame, lang: "en", frame: enFrame })?.currency).toBe("USD");
  });
});
