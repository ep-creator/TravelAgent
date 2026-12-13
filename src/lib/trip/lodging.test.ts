import { describe, expect, it } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import type { TripFrame } from "@/lib/frame/schema";
import type { Place } from "@/lib/tools/places";
import { withWalkTimes } from "./build/build";
import { reconcileLodging } from "./lodging";
import { BREAKFAST_TITLES, isBreakfastTitle } from "./build/meals";
import type { Day, Item, Trip } from "./schema";

const stay = (name: string, breakfast: boolean) => ({ name, amenities: [], breakfast, source: "google" as const });

/** Duas bases (a, b); a base A tem dois hotéis (o 0 sem café, o 1 com café); a base B tem um hotel com café. */
function frame(opts: { chosenA?: number | null; breakfastB?: boolean } = {}): TripFrame {
  const f = exampleFrame();
  const [lis, porto] = f.bases;
  return {
    ...f,
    bases: [
      {
        ...lis,
        id: "a",
        name: "Base A",
        chosenStay: opts.chosenA === undefined ? 0 : opts.chosenA,
        areas: [{ ...lis.areas[0], name: "Baixa", stays: [stay("Hotel A", false), stay("Hotel A2", true)] }],
      },
      {
        ...porto,
        id: "b",
        name: "Base B",
        chosenStay: 0,
        areas: [{ ...porto.areas[0], name: "Ribeira", stays: [stay("Hotel B", opts.breakfastB ?? false)] }],
      },
    ],
  };
}

const place = (id: string, lat: number, kind: Place["kind"] = "sight"): Place => ({
  id,
  name: id,
  kind,
  latitude: lat,
  longitude: -9.14,
  distanceM: 0,
});
const places = [place("p1", 38.7), place("p2", 38.71), place("p3", 38.72), place("p4", 38.73), place("r1", 38.705, "food"), place("r2", 38.725, "food")];
const byId = new Map(places.map((p) => [p.id, p]));

const item = (slot: Item["slot"], placeId: string | null, title: string, role: Item["role"], near?: number): Item => ({
  slot,
  placeId,
  title,
  note: `nota ${title}`,
  walkMinFromPrev: null,
  role,
  ...(near !== undefined ? { near } : {}),
});

/** Dia de passeio: manhã (âncora), almoço perto dela, tarde (âncora), jantar perto da tarde. */
const dayOf = (n: number, base: string, a: string, b: string): Day =>
  withWalkTimes(
    {
      n,
      type: "normal",
      base,
      title: `Dia ${n}`,
      summary: "",
      items: [
        item("morning", a, `Manhã ${n}`, "anchor"),
        item("lunch", "r1", `Almoço ${n}`, "meal", 0),
        item("afternoon", b, `Tarde ${n}`, "anchor"),
        item("evening", "r2", `Jantar ${n}`, "meal", 2),
      ],
    },
    byId,
  );

function tripOf(f: TripFrame, lang?: "en"): Trip {
  return {
    id: "abcdefghij",
    createdAt: "2026-10-05T12:00:00.000Z",
    profile: { inferred: [] },
    climate: null,
    places,
    days: [dayOf(1, "a", "p1", "p2"), dayOf(2, "a", "p3", "p4"), dayOf(3, "b", "p1", "p3"), dayOf(4, "b", "p2", "p4")],
    overview: { why: "", neighborhoods: [], checklist: [] },
    frame: f,
    ...(lang ? { lang } : {}),
  };
}

const lodgingOf = (d: Day) => d.items.filter((x) => x.role === "lodging");
const isCode = (x: Item) => x.role === "lodging" || isBreakfastTitle(x.title);
const rest = (d: Day) => d.items.filter((x) => !isCode(x));
const afternoon = (d: Day) => d.items.filter((x) => x.slot === "afternoon");

describe("reconcileLodging", () => {
  it("põe o check-in como 1º item da tarde no 1º dia de cada base, e só nele", () => {
    const out = reconcileLodging(tripOf(frame()));
    expect(afternoon(out.days[0])[0]).toEqual({
      slot: "afternoon",
      role: "lodging",
      placeId: null,
      title: "Check-in: Hotel A",
      note: "Hospedagem em Baixa.",
      walkMinFromPrev: null,
    });
    expect(afternoon(out.days[0])[1].title).toBe("Tarde 1");
    expect(lodgingOf(out.days[1])).toHaveLength(0);
    expect(lodgingOf(out.days[2]).map((x) => x.title)).toEqual(["Check-in: Hotel B"]);
    expect(afternoon(out.days[2])[0].role).toBe("lodging");
    expect(lodgingOf(out.days[3])).toHaveLength(0);
  });

  it("trocar o hotel da base A: só o check-in muda; os outros itens e a base B ficam iguais", () => {
    const base = reconcileLodging(tripOf(frame()));
    const swapped = { ...base, frame: frame({ chosenA: 1 }) };
    const out = reconcileLodging(swapped, ["a"]);
    expect(lodgingOf(out.days[0]).map((x) => x.title)).toEqual(["Check-in: Hotel A2"]);
    // (o café do hotel novo muda os índices; o `near` é conferido no teste próprio)
    const plain = (d: Day) => rest(d).map(({ near, ...x }) => (void near, x));
    for (const i of [0, 1, 2, 3]) {
      expect(plain(out.days[i])).toEqual(plain(base.days[i]));
    }
    expect(out.days[3]).toBe(base.days[3]);
    expect(lodgingOf(out.days[2]).map((x) => x.title)).toEqual(["Check-in: Hotel B"]);
  });

  it("hotel com café: o dia seguinte à noite ganha café no topo; hotel sem café: o café some", () => {
    const base = reconcileLodging(tripOf(frame()));
    expect(base.days[1].items.some((x) => isBreakfastTitle(x.title))).toBe(false);

    const withBreakfast = reconcileLodging({ ...base, frame: frame({ chosenA: 1 }) }, ["a"]);
    expect(withBreakfast.days[1].items[0]).toMatchObject({ title: "Café da manhã no hotel", role: "meal", slot: "morning", placeId: null });
    // dia 1 (chegada) nunca tem café; dia 3 (1º da base B) toma o café do hotel da noite anterior (base A)
    expect(withBreakfast.days[0].items.some((x) => isBreakfastTitle(x.title))).toBe(false);
    expect(withBreakfast.days[2].items[0].title).toBe("Café da manhã no hotel");

    const without = reconcileLodging({ ...withBreakfast, frame: frame({ chosenA: 0 }) }, ["a"]);
    expect(without.days[1].items.some((x) => isBreakfastTitle(x.title))).toBe(false);
    expect(without.days[2].items.some((x) => isBreakfastTitle(x.title))).toBe(false);
  });

  it("refeições com near continuam apontando para a mesma âncora depois da inserção", () => {
    const out = reconcileLodging(tripOf(frame({ chosenA: 1 })));
    for (const d of out.days) {
      for (const m of d.items.filter((x) => x.role === "meal" && x.near !== undefined)) {
        expect(d.items[m.near!].role).toBe("anchor");
      }
    }
    const d = out.days[1];
    const lunch = d.items.find((x) => x.title === "Almoço 2")!;
    expect(d.items[lunch.near!].title).toBe("Manhã 2");
    const dinner = d.items.find((x) => x.title === "Jantar 2")!;
    expect(d.items[dinner.near!].title).toBe("Tarde 2");
  });

  it("recalcula os tempos a pé dos dias que mudaram", () => {
    const out = reconcileLodging(tripOf(frame()));
    const d = out.days[0];
    expect(d).toEqual(withWalkTimes(d, byId));
  });

  it("viagem em inglês: café e nota do check-in em inglês", () => {
    const out = reconcileLodging(tripOf(frame({ chosenA: 1 }), "en"));
    expect(lodgingOf(out.days[0])[0]).toMatchObject({ title: "Check-in: Hotel A2", note: "Staying in Baixa." });
    expect(out.days[1].items[0].title).toBe(BREAKFAST_TITLES.en);
  });

  it("base sem hotel escolhido: sem check-in, e o item antigo some", () => {
    const withIt = reconcileLodging(tripOf(frame()));
    const out = reconcileLodging({ ...withIt, frame: frame({ chosenA: null }) }, ["a"]);
    expect(lodgingOf(out.days[0])).toHaveLength(0);
  });

  it("é idempotente: reconciliar de novo não muda nada", () => {
    const once = reconcileLodging(tripOf(frame({ chosenA: 1 })));
    expect(reconcileLodging(once)).toEqual(once);
  });

  it("escopo de dias: só os dias pedidos mudam; check-in e café tirados à mão nos outros dias ficam fora", () => {
    const full = reconcileLodging(tripOf(frame({ chosenA: 1 })));
    // tira o check-in do dia 1 e o café do dia 3 (1º da base B, noite na base A)
    const edited: Trip = {
      ...full,
      days: full.days.map((d) =>
        d.n === 1 ? { ...d, items: d.items.filter((x) => x.role !== "lodging") } : d.n === 3 ? { ...d, items: d.items.filter((x) => !isBreakfastTitle(x.title)) } : d,
      ),
    };
    // o dia 2 perdeu tudo (como num ajuste que refaz o dia)
    const wiped: Trip = { ...edited, days: edited.days.map((d) => (d.n === 2 ? { ...d, items: [] } : d)) };
    const out = reconcileLodging(wiped, { days: [2] });
    expect(out.days[1].items.map((x) => x.title)).toEqual([BREAKFAST_TITLES.pt]);
    expect(out.days[0]).toBe(wiped.days[0]);
    expect(out.days[2]).toBe(wiped.days[2]);
    expect(lodgingOf(out.days[0])).toHaveLength(0);
    expect(out.days[2].items.some((x) => isBreakfastTitle(x.title))).toBe(false);
  });

  it("escopo de dias + bases: interseção; a forma antiga (lista de bases) continua valendo", () => {
    const t = tripOf(frame({ chosenA: 1 }));
    expect(reconcileLodging(t, { baseIds: ["b"], days: [1, 2] })).toBe(t);
    expect(reconcileLodging(t, ["a"])).toEqual(reconcileLodging(t, { baseIds: ["a"] }));
  });

  it("escopo de dias: o 1º dia da viagem (sem noite antes) perde o café que chegou de outro dia", () => {
    const full = reconcileLodging(tripOf(frame({ chosenA: 1 })));
    const moved: Trip = { ...full, days: full.days.map((d) => (d.n === 1 ? { ...d, items: [...full.days[1].items] } : d)) };
    expect(moved.days[0].items.some((x) => isBreakfastTitle(x.title))).toBe(true);
    const out = reconcileLodging(moved, { days: [1] });
    expect(out.days[0].items.some((x) => isBreakfastTitle(x.title))).toBe(false);
    expect(lodgingOf(out.days[0]).map((x) => x.title)).toEqual(["Check-in: Hotel A2"]);
  });

  it("viagem sem frame: devolve a mesma referência", () => {
    const t = { ...tripOf(frame()), frame: undefined };
    expect(reconcileLodging(t)).toBe(t);
  });
});
