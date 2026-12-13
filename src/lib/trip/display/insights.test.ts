import { describe, expect, it } from "vitest";
import { analyzeDay } from "./insights";
import type { Day, Trip } from "../schema";

const tripBase: Trip = {
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { pacing: "balanced", inferred: [] },
  climate: { ok: true, avgHighC: 22, avgLowC: 14, avgMonthlyRainMm: 80, rainyDayShare: 0.2, month: 5, years: [2020, 2024], source: "Open-Meteo" },
  places: [
    { id: "p1", name: "Parque", kind: "park", latitude: 38.71, longitude: -9.14, distanceM: 0 },
    { id: "p2", name: "Miradouro", kind: "viewpoint", latitude: 38.72, longitude: -9.13, distanceM: 0 },
    { id: "p3", name: "Museu", kind: "museum", latitude: 38.73, longitude: -9.15, distanceM: 0 },
    { id: "m1", name: "Tasca", kind: "food", latitude: 38.72, longitude: -9.13, distanceM: 0 },
  ],
  days: [],
  overview: { why: "", neighborhoods: [], checklist: [] },
};

describe("analyzeDay", () => {
  it("aponta deslocamento longo (>30 min) e exclui dias de deslocamento", () => {
    const day: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 44, role: "anchor" },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    const res = analyzeDay(tripBase, day);
    expect(res.map((r) => r.id)).toEqual(["long-hop"]);
    expect(res[0].detail).toContain("~44 min");

    expect(analyzeDay(tripBase, { ...day, type: "travel" })).toEqual([]);
  });

  it("aponta dia intenso quando soma > 7h ou ritmo slow tem >=4 passeios", () => {
    const heavy: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor", durationMin: 240 },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 10, role: "anchor", durationMin: 200 },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    expect(analyzeDay(tripBase, heavy).map((r) => r.id)).toEqual(["heavy-day"]);

    const slowTrip: Trip = { ...tripBase, profile: { pacing: "slow", inferred: [] } };
    const busySlow: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "A", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "morning", placeId: "p2", title: "B", note: "", walkMinFromPrev: 10, role: "secondary" },
        { slot: "afternoon", placeId: "p3", title: "C", note: "", walkMinFromPrev: 10, role: "anchor" },
        { slot: "sunset", placeId: "p1", title: "D", note: "", walkMinFromPrev: 10, role: "secondary" },
        { slot: "evening", placeId: "m1", title: "Tasca", note: "", walkMinFromPrev: 5, role: "meal" },
      ],
    };
    expect(analyzeDay(slowTrip, busySlow).map((r) => r.id)).toEqual(["heavy-day"]);
  });

  it("aponta risco de chuva, ausência de jantar e limita a no máximo 2 insights", () => {
    const rainyTrip: Trip = {
      ...tripBase,
      climate: { ...tripBase.climate!, rainyDayShare: 0.5 },
    };
    const day: Day = {
      n: 2,
      type: "normal",
      title: "Dia",
      summary: "",
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 45, role: "anchor" },
      ],
    };
    const res = analyzeDay(rainyTrip, day);
    expect(res).toHaveLength(2);
    expect(res.map((r) => r.id)).toEqual(["long-hop", "rain-risk"]);

    const calmRainyDay: Day = {
      ...day,
      items: [
        { slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" },
        { slot: "afternoon", placeId: "p2", title: "Miradouro", note: "", walkMinFromPrev: 12, role: "anchor" },
      ],
    };
    expect(analyzeDay(rainyTrip, calmRainyDay).map((r) => r.id)).toEqual(["rain-risk", "no-dinner"]);
  });

  it("aponta dia pouco detalhado quando não há paradas no mapa ou só 1 parada sem dica, exceto em dias de deslocamento", () => {
    const emptyDay: Day = {
      n: 3,
      type: "free",
      title: "Dia livre em SF",
      summary: "",
      items: [{ slot: "morning", placeId: null, title: "Manhã livre", note: "", walkMinFromPrev: null, role: "secondary" }],
    };
    const resEmpty = analyzeDay(tripBase, emptyDay);
    expect(resEmpty.map((r) => r.id)).toEqual(["thin-day"]);
    expect(resEmpty[0]).toMatchObject({ title: "Dia pouco detalhado", actionLabel: "Detalhar com IA" });

    const singleNoTip: Day = {
      n: 4,
      type: "normal",
      title: "Passeio curto",
      summary: "",
      items: [{ slot: "morning", placeId: "p1", title: "Parque", note: "", walkMinFromPrev: null, role: "anchor" }],
    };
    expect(analyzeDay(tripBase, singleNoTip).map((r) => r.id)).toEqual(["thin-day"]);

    const singleWithTip: Day = {
      ...singleNoTip,
      items: [{ ...singleNoTip.items[0], tip: "Chegue antes das 9h." }],
    };
    expect(analyzeDay(tripBase, singleWithTip)).toEqual([]);

    expect(analyzeDay(tripBase, { ...emptyDay, type: "travel" })).toEqual([]);
  });
});

describe("textos das dicas, por inteiro, nos dois idiomas", () => {
  type Stop = Day["items"][number];
  const stop = (title: string, extra: Partial<Stop> = {}): Stop => ({
    slot: "morning",
    placeId: "p3",
    title,
    note: "",
    walkMinFromPrev: null,
    role: "anchor",
    ...extra,
  });
  const dinner = stop("Tasca", { slot: "evening", placeId: "m1", role: "meal" });
  const dayOf = (items: Stop[], type: Day["type"] = "normal"): Day => ({ n: 7, type, title: "Dia", summary: "", items });
  const slow: Trip = { ...tripBase, profile: { pacing: "slow", inferred: [] } };
  const rainy: Trip = { ...tripBase, climate: { ...tripBase.climate!, rainyDayShare: 0.5 } };

  const thinPt = {
    id: "thin-day",
    tone: "warn",
    title: "Dia pouco detalhado",
    actionLabel: "Detalhar com IA",
    refinePrompt:
      "Enriqueça o Dia 7 com 2 a 3 paradas reais na mesma região (usando lugares reais do destino), dicas práticas de horário/ingresso e sugestões de almoço e jantar por perto.",
  };
  const thinEn = {
    id: "thin-day",
    tone: "warn",
    title: "Day light on details",
    actionLabel: "Fill in with AI",
    refinePrompt:
      "Enrich Day 7 with 2 to 3 real stops in the same area (using real places at the destination), practical tips on timing/tickets and nearby lunch and dinner suggestions.",
  };
  const heavyPt = {
    id: "heavy-day",
    tone: "warn",
    title: "Dia intenso demais",
    actionLabel: "Deixar mais leve",
    refinePrompt: "Deixe este dia com um ritmo mais leve, mantendo apenas as 2 paradas principais e um período de respiro.",
  };
  const heavyEn = {
    id: "heavy-day",
    tone: "warn",
    title: "Day too packed",
    actionLabel: "Make it lighter",
    refinePrompt: "Give this day a lighter pace, keeping only the 2 main stops and some breathing room.",
  };

  it.each([
    {
      name: "long-hop",
      trip: tripBase,
      day: dayOf([stop("Museu do Azulejo"), stop("Café São Bento", { walkMinFromPrev: 44 }), dinner]),
      pt: {
        id: "long-hop",
        tone: "warn",
        title: "Deslocamento longo no dia",
        detail: "Entre Museu do Azulejo e Café São Bento dá ~44 min a pé — vale reagrupar por bairro.",
        actionLabel: "Reorganizar rota",
        refinePrompt:
          "Reorganize as paradas deste dia para reduzir o deslocamento longo entre Museu do Azulejo e Café São Bento, mantendo tudo no mesmo bairro ou região.",
      },
      en: {
        id: "long-hop",
        tone: "warn",
        title: "Long hop in the day",
        detail: "Between Museu do Azulejo and Café São Bento it's ~44 min on foot; worth regrouping by neighborhood.",
        actionLabel: "Reorganize route",
        refinePrompt:
          "Reorganize this day's stops to cut the long hop between Museu do Azulejo and Café São Bento, keeping everything in the same neighborhood or area.",
      },
    },
    {
      name: "thin-day sem parada",
      trip: tripBase,
      day: dayOf([stop("Manhã livre", { placeId: null })], "free"),
      pt: { ...thinPt, detail: "Este dia ainda não tem paradas fixadas no mapa nem dicas práticas." },
      en: { ...thinEn, detail: "This day has no stops on the map or practical tips yet." },
    },
    {
      name: "thin-day com 1 parada",
      trip: tripBase,
      day: dayOf([stop("Museu")]),
      pt: { ...thinPt, detail: "Este dia tem apenas 1 parada no mapa e nenhuma dica prática de horário ou ingresso." },
      en: { ...thinEn, detail: "This day has only 1 stop on the map and no practical tip on timing or tickets." },
    },
    {
      name: "heavy-day por horas",
      trip: tripBase,
      day: dayOf([stop("A", { durationMin: 240 }), stop("B", { durationMin: 250 }), dinner]),
      pt: { ...heavyPt, detail: "Mais de 8 h previstas em visitas — deixar um respiro deixa o dia melhor." },
      en: { ...heavyEn, detail: "Over 8 h of visits planned; leaving some breathing room makes the day better." },
    },
    {
      name: "heavy-day por quantidade",
      trip: slow,
      day: dayOf([stop("A"), stop("B"), stop("C"), stop("D"), dinner]),
      pt: { ...heavyPt, detail: "4 passeios no mesmo dia pode cansar para um ritmo tranquilo." },
      en: { ...heavyEn, detail: "4 outings in one day can be tiring at a slow pace." },
    },
    {
      name: "rain-risk",
      trip: rainy,
      day: dayOf([stop("Parque", { placeId: "p1" }), stop("Miradouro", { placeId: "p2" }), dinner]),
      pt: {
        id: "rain-risk",
        tone: "info",
        title: "Dia todo ao ar livre",
        detail: "Nesta época costuma chover em ~50% dos dias — vale ter uma opção coberta.",
        actionLabel: "Plano para chuva",
        refinePrompt: "Inclua ao menos uma alternativa coberta (museu, mercado ou galeria) para o caso de chuva neste dia.",
      },
      en: {
        id: "rain-risk",
        tone: "info",
        title: "All-outdoor day",
        detail: "It usually rains on ~50% of days this time of year; worth having an indoor option.",
        actionLabel: "Rainy-day plan",
        refinePrompt: "Add at least one indoor alternative (museum, market or gallery) in case of rain on this day.",
      },
    },
    {
      name: "no-dinner",
      trip: tripBase,
      day: dayOf([stop("A"), stop("B")]),
      pt: {
        id: "no-dinner",
        tone: "info",
        title: "Noite sem sugestão de jantar",
        detail: "Ainda não há onde jantar perto das últimas paradas do dia.",
        actionLabel: "Sugerir jantar",
        refinePrompt: "Acrescente uma boa sugestão de jantar real na mesma região da última parada do dia.",
      },
      en: {
        id: "no-dinner",
        tone: "info",
        title: "Evening with no dinner suggestion",
        detail: "There's no place to have dinner near the day's last stops yet.",
        actionLabel: "Suggest dinner",
        refinePrompt: "Add a good real dinner suggestion in the same area as the day's last stop.",
      },
    },
  ])("$name", ({ trip, day, pt, en }) => {
    expect(analyzeDay(trip, day)).toEqual([pt]);
    expect(analyzeDay(trip, day, "pt")).toEqual([pt]);
    expect(analyzeDay(trip, day, "en")).toEqual([en]);
  });

  it.each([
    { from: "Praça do Comércio", to: "Museu de Arte, Arquitetura e Tecnologia" },
    { from: "Museu de Arte, Arquitetura e Tecnologia", to: "Praça do Comércio" },
    { from: "Parque e Palácio da Pena", to: "Igreja e Torre dos Clérigos" },
  ])('long-hop em inglês não quebra nomes com " e ": $from → $to', ({ from, to }) => {
    const [hop] = analyzeDay(tripBase, dayOf([stop(from), stop(to, { walkMinFromPrev: 44 }), dinner]), "en");
    expect(hop.detail).toBe(`Between ${from} and ${to} it's ~44 min on foot; worth regrouping by neighborhood.`);
    expect(hop.refinePrompt).toContain(`the long hop between ${from} and ${to}, keeping`);
  });
});
