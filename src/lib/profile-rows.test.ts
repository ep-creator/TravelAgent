import { describe, expect, it } from "vitest";
import { briefRows, frameSummary, placeLabel, profileRows } from "@/lib/profile-rows";
import { exampleFrame, exampleProfile } from "@/lib/frame/__fixtures__/frame";
import type { TravelerProfile } from "@/lib/profile";
import { currencyOf, formatItemPrice, formatRange } from "@/lib/trip/budget";

describe("placeLabel", () => {
  it("não repete nomes iguais, ignorando maiúsculas e acentos", () => {
    expect(placeLabel({ name: "Tóquio", admin1: "Tóquio", country: "Japão" })).toBe("Tóquio, Japão");
    expect(placeLabel({ name: "Sao Paulo", admin1: "SÃO PAULO", country: "Brasil" })).toBe("Sao Paulo, Brasil");
  });
  it("mantém nomes diferentes", () => {
    expect(placeLabel({ name: "Recife", admin1: "Pernambuco", country: "Brasil" })).toBe("Recife, Pernambuco, Brasil");
  });
});

describe("profileRows: destino", () => {
  it("só com ideia de destino, rotula como Ideia", () => {
    const rows = profileRows({ destinationIdea: "Japão em família" } as TravelerProfile);
    const r = rows.find((x) => x.key === "destination");
    expect(r?.label).toBe("Ideia");
    expect(r?.value).toBe("Japão em família");
  });
  it("com destino, rotula como Destino e sem repetição", () => {
    const rows = profileRows({
      destination: { name: "Tóquio", admin1: "Tóquio", country: "Japão" },
    } as unknown as TravelerProfile);
    const r = rows.find((x) => x.key === "destination");
    expect(r?.label).toBe("Destino");
    expect(r?.value).toBe("Tóquio, Japão");
  });
});

describe("profileRows: hospedagem e dirigir", () => {
  const row = (p: object, key: "lodging" | "driving") => profileRows(p as TravelerProfile).find((x) => x.key === key);
  it("Hospedagem junta tipo e café; sem café mostra só o tipo", () => {
    expect(row({ lodging: { type: "guesthouse", breakfast: "required" } }, "lodging")).toEqual({
      key: "lodging",
      label: "Hospedagem",
      value: "Pousada · café da manhã indispensável",
    });
    expect(row({ lodging: { type: "hotel" } }, "lodging")?.value).toBe("Hotel");
    expect(row({}, "lodging")?.value).toBeUndefined();
  });
  it("Dirigir mostra Sim, Não ou Se valer a pena", () => {
    expect(row({ driving: "yes" }, "driving")).toEqual({ key: "driving", label: "Dirigir", value: "Sim" });
    expect(row({ driving: "no" }, "driving")?.value).toBe("Não");
    expect(row({ driving: "if-worth" }, "driving")?.value).toBe("Se valer a pena");
    expect(row({}, "driving")?.value).toBeUndefined();
  });
  it("Quem mostra crianças e idades", () => {
    const r = profileRows({ party: { type: "family", size: 4, children: 2, childrenAges: [5, 7] } } as TravelerProfile).find((x) => x.key === "party");
    expect(r?.value).toBe("Família · 4 pessoas · 2 crianças (5, 7 anos)");
  });
});

describe("frameSummary", () => {
  it("bases com noites, hotel escolhido, total parcial e selo", () => {
    const s = frameSummary(exampleFrame(), exampleProfile);
    expect(s.status).toBe("rascunho");
    expect(s.bases).toEqual([
      { id: "lisboa", name: "Lisboa", nights: "3 noites", stay: "Hotel Baixa Sol" },
      { id: "porto", name: "Porto", nights: "2 noites", stay: "Pousada da Ribeira" },
    ]);
    // frameBudget do exemplo: voo 10.000 + trem 400–600 + hospedagem 2.260–3.140 + comida 1.020–1.530 + transporte 240–480
    expect(s.total).toBe("R$ 13.920–15.750");
  });

  it("aprovado, 1 noite, sem hotel escolhido → o bairro com o hotel a escolher", () => {
    const f = exampleFrame();
    const frame = { ...f, status: "approved" as const, bases: [{ ...f.bases[0], nights: 1, chosenStay: null }, f.bases[1]] };
    const s = frameSummary(frame, exampleProfile);
    expect(s.status).toBe("aprovado");
    expect(s.bases[0]).toEqual({ id: "lisboa", name: "Lisboa", nights: "1 noite", stay: "Baixa · hotel a escolher" });
  });

  it("base sem bairro → hospedagem a definir", () => {
    const f = exampleFrame();
    const frame = { ...f, bases: [{ ...f.bases[0], areas: [], chosenStay: null }] };
    expect(frameSummary(frame, exampleProfile).bases[0].stay).toBe("hospedagem a definir");
  });

  it("usa a moeda do frame", () => {
    expect(frameSummary({ ...exampleFrame(), currency: "USD" }, exampleProfile).total).toMatch(/^US\$ /);
  });
});

describe("profileRows e frameSummary em inglês", () => {
  it("rótulos e valores em inglês", () => {
    const rows = profileRows(
      { party: { type: "family", size: 4, children: 2, childrenAges: [5, 7] }, lodging: { type: "guesthouse", breakfast: "required" }, driving: "if-worth", when: { month: "May", days: 5 } } as TravelerProfile,
      "en",
    );
    const by = (k: string) => rows.find((x) => x.key === k);
    expect(by("party")).toEqual({ key: "party", label: "Who", value: "Family · 4 people · 2 children (ages 5, 7)" });
    expect(by("lodging")?.value).toBe("Guesthouse · breakfast is a must");
    expect(by("driving")?.value).toBe("If it's worth it");
    expect(by("when")?.value).toBe("May · 5 days");
    expect(by("destination")?.label).toBe("Idea");
  });

  it("frameSummary em inglês", () => {
    const f = exampleFrame();
    const s = frameSummary({ ...f, status: "approved" as const, bases: [{ ...f.bases[0], nights: 1, chosenStay: null }, f.bases[1]] }, exampleProfile, "en");
    expect(s.status).toBe("approved");
    expect(s.approved).toBe(true);
    expect(s.bases[0].nights).toBe("1 night");
    expect(s.bases[0].stay).toMatch(/hotel to be chosen$/);
  });

  it("formatRange em inglês", () => {
    expect(formatRange({ low: 1200, high: 1500 }, "USD", "en")).toBe("$1,200–1,500");
    expect(formatRange({ low: 0, high: 0 }, "USD", "en")).toBe("Free");
    expect(formatItemPrice({ low: 10, high: 20 }, "USD", "en")).toBe("≈ $10–20 per person (estimate)");
  });
});

describe("datas e dinheiro", () => {
  const p = (x: object) => ({ inferred: [], ...x }) as unknown as TravelerProfile;
  const value = (rows: ReturnType<typeof profileRows>, key: string) => rows.find((r) => r.key === key)?.value;
  const trip = p({ when: { month: "dezembro", days: 18, startDate: "2026-12-29", endDate: "2027-01-15" }, budget: { level: "moderate", amount: 9000, currency: "BRL" } });

  it("no caderno, como gente fala", () => {
    expect(value(profileRows(trip), "when")).toBe("dezembro · 18 dias · 29 dez a 15 jan");
    expect(value(profileRows(trip), "budget")).toBe("Moderado · R$ 9.000");
    expect(value(profileRows(trip, "en"), "when")).toBe("dezembro · 18 days · Dec 29 to Jan 15");
    expect(value(profileRows(trip, "en"), "budget")).toBe("Moderate · R$9,000");
  });

  it("sem moeda vale o real; US$ é dólar; a que a conta não entende continua legível", () => {
    expect(value(profileRows(p({ budget: { amount: 9000 } })), "budget")).toBe("R$ 9.000");
    expect(value(profileRows(p({ budget: { amount: 9000, currency: "US$" } })), "budget")).toBe("US$ 9.000");
    expect(value(profileRows(p({ budget: { amount: 9000, currency: "USD" } })), "budget")).toBe("US$ 9.000");
    expect(value(profileRows(p({ budget: { amount: 9000, currency: "kr." } })), "budget")).toBe("kr. 9.000");
  });

  it("sem datas, sem valor: nada inventado", () => {
    expect(value(profileRows(p({})), "when")).toBeUndefined();
    expect(value(profileRows(p({ budget: { level: "moderate" } })), "budget")).toBe("Moderado");
    expect(value(profileRows(p({ when: { startDate: "2026-12-29" } })), "when")).toBeUndefined();
  });

  it("para a IA, as datas exatas e o código da moeda", () => {
    expect(value(briefRows(trip), "when")).toBe("dezembro · 18 dias · 2026-12-29 → 2027-01-15");
    expect(value(briefRows(trip), "budget")).toBe("Moderado · BRL 9.000");
    expect(value(briefRows(trip, "en"), "budget")).toBe("Moderate · BRL 9,000");
  });
});

describe("orçamento na moeda da conta", () => {
  const withCurrency = (currency?: string) => ({ inferred: [], budget: { amount: 9000, ...(currency ? { currency } : {}) } }) as TravelerProfile;
  const budget = (rows: ReturnType<typeof profileRows>) => rows.find((r) => r.key === "budget")?.value;

  it.each([
    { name: "sem moeda", currency: undefined, locale: "pt", account: "BRL", screen: "R$ 9.000", brief: "BRL 9.000" },
    { name: "sem moeda", currency: undefined, locale: "en", account: "USD", screen: "$9,000", brief: "USD 9,000" },
    { name: "código válido", currency: "EUR", locale: "pt", account: "EUR", screen: "€ 9.000", brief: "EUR 9.000" },
    { name: "código válido", currency: "EUR", locale: "en", account: "EUR", screen: "€9,000", brief: "EUR 9,000" },
    { name: "código em minúsculas", currency: "eur", locale: "pt", account: "EUR", screen: "€ 9.000", brief: "EUR 9.000" },
    { name: "código em minúsculas", currency: "eur", locale: "en", account: "EUR", screen: "€9,000", brief: "EUR 9,000" },
    { name: "US$", currency: "US$", locale: "pt", account: "USD", screen: "US$ 9.000", brief: "USD 9.000" },
    { name: "US$", currency: "US$", locale: "en", account: "USD", screen: "$9,000", brief: "USD 9,000" },
  ] as const)("$name ($locale): caderno, IA e conta em $account", ({ currency, locale, account, screen, brief }) => {
    const profile = withCurrency(currency);
    expect(currencyOf(profile, locale)).toBe(account);
    expect(budget(profileRows(profile, locale))).toBe(screen);
    expect(budget(briefRows(profile, locale))).toBe(brief);
  });

  // "kr." é de mais de um país: a conta não adivinha e não compara; o caderno não troca o que a pessoa disse
  it.each([
    { locale: "pt", account: "BRL", written: "kr. 9.000" },
    { locale: "en", account: "USD", written: "kr. 9,000" },
  ] as const)("moeda que a conta não entende ($locale): fica como a pessoa disse; a conta usa $account", ({ locale, account, written }) => {
    const profile = withCurrency("kr.");
    expect(currencyOf(profile, locale)).toBe(account);
    expect(budget(profileRows(profile, locale))).toBe(written);
    expect(budget(briefRows(profile, locale))).toBe(written);
  });
});

describe("orçamento no caderno com plano: a moeda do plano vale quando a pessoa não disse nenhuma", () => {
  const budget = (locale: "pt" | "en", plan?: string, currency?: string) =>
    profileRows({ inferred: [], budget: { amount: 9000, currency } } as TravelerProfile, locale, plan).find((r) => r.key === "budget")?.value;

  it("viagem em português vista em inglês segue em reais; viagem em inglês vista em português, em dólar", () => {
    expect(budget("en", "BRL")).toBe("R$9,000");
    expect(budget("pt", "USD")).toBe("US$ 9.000");
  });

  it("a moeda que a pessoa disse vence a do plano", () => {
    expect(budget("pt", "BRL", "EUR")).toBe("€ 9.000");
    expect(budget("en", "BRL", "eur")).toBe("€9,000");
    expect(budget("pt", "BRL", "US$")).toBe("US$ 9.000");
  });

  it("sem plano, a moeda padrão do idioma", () => {
    expect(budget("pt")).toBe("R$ 9.000");
    expect(budget("en")).toBe("$9,000");
  });
});
