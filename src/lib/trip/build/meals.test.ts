import { describe, expect, it } from "vitest";
import { haversineM, type Place } from "@/lib/tools/places";
import { assignMeals } from "./meals";
import type { Day, Item } from "../schema";

const P = (id: string, kind: Place["kind"], latitude: number, longitude: number, extra: Partial<Place> = {}): Place => ({
  id,
  name: id,
  kind,
  latitude,
  longitude,
  distanceM: 0,
  ...extra,
});

const museu = P("museu", "museum", 38.7, -9.14);
const miradouro = P("miradouro", "viewpoint", 38.72, -9.14); // ~2,2 km ao norte
const places = [museu, miradouro];

// perto do museu: f1 bem avaliado (300 m), f2 mais perto e pior (100 m); f4 perto do miradouro; f3 longe dos dois
const f1 = P("f1", "food", 38.7027, -9.14, { rating: 4.5, reviews: 1000 });
const f2 = P("f2", "food", 38.7009, -9.14, { rating: 4.0, reviews: 10 });
const f3 = P("f3", "food", 38.71, -9.16, { rating: 5, reviews: 5000 });
const f4 = P("f4", "food", 38.7245, -9.14, { rating: 4.2, reviews: 200 });
const food = [f1, f2, f3, f4];

const it_ = (slot: Item["slot"], place: Place | null, role: Item["role"], title = place?.name ?? "Livre"): Item => ({
  slot,
  placeId: place?.id ?? null,
  title,
  note: "",
  walkMinFromPrev: null,
  role,
});

const day = (items: Item[]): Day => ({ n: 2, type: "normal", base: "lisboa", title: "Dia", summary: "", items });
const twoAnchors = () => day([it_("morning", museu, "anchor"), it_("afternoon", miradouro, "anchor"), it_("evening", null, "secondary", "Fado")]);
const meals = (d: Day) => d.items.filter((x) => x.role === "meal");
const placedMeals = (d: Day) => meals(d).filter((x) => x.placeId);

describe("assignMeals", () => {
  it("café incluso: o primeiro item é o café no hotel, sem lugar", () => {
    const d = assignMeals(twoAnchors(), places, food, new Set(), { breakfastIncluded: true });
    expect(d.items[0]).toMatchObject({ slot: "morning", placeId: null, role: "meal", title: "Café da manhã no hotel" });
    const sem = assignMeals(twoAnchors(), places, food, new Set(), { breakfastIncluded: false });
    expect(sem.items[0].placeId).toBe("museu");
  });

  it("almoço: a comida mais bem ranqueada a até 800 m da âncora da manhã", () => {
    const d = assignMeals(twoAnchors(), places, food, new Set(), { breakfastIncluded: false });
    const lunch = d.items.find((x) => x.slot === "lunch")!;
    expect(lunch).toMatchObject({ placeId: "f1", title: "f1", role: "meal" });
    expect(haversineM(f1, museu)).toBeLessThanOrEqual(800);
    expect(d.items[lunch.near!].placeId).toBe("museu");
    // jantar perto da última âncora
    const dinner = d.items.find((x) => x.role === "meal" && x.slot === "evening")!;
    expect(dinner.placeId).toBe("f4");
    expect(d.items[dinner.near!].placeId).toBe("miradouro");
    // ordem do dia: manhã, almoço, tarde, jantar, noite
    expect(d.items.map((x) => x.placeId ?? x.title)).toEqual(["museu", "f1", "miradouro", "f4", "Fado"]);
  });

  it("sem âncora de manhã, o almoço fica perto da primeira âncora", () => {
    const d = assignMeals(day([it_("afternoon", miradouro, "anchor")]), places, food, new Set(), { breakfastIncluded: false });
    expect(d.items.find((x) => x.slot === "lunch")?.placeId).toBe("f4");
  });

  it("sem ranking (OSM), vale a mais perto", () => {
    const semNota = [P("longe", "food", 38.7054, -9.14), P("perto", "cafe", 38.7005, -9.14)];
    const d = assignMeals(day([it_("morning", museu, "anchor")]), places, semNota, new Set(), { breakfastIncluded: false });
    expect(d.items.find((x) => x.slot === "lunch")?.placeId).toBe("perto");
  });

  it("sem comida perto: 'Livre perto de <âncora>'", () => {
    const d = assignMeals(twoAnchors(), places, [f3], new Set(), { breakfastIncluded: false });
    const lunch = d.items.find((x) => x.slot === "lunch")!;
    expect(lunch).toMatchObject({ title: "Livre perto de museu", placeId: null, role: "meal" });
    expect(d.items[lunch.near!].placeId).toBe("museu");
    expect(d.items.find((x) => x.role === "meal" && x.slot === "evening")).toMatchObject({ title: "Livre perto de miradouro", placeId: null });
  });

  it("nunca 3 refeições com lugar no dia", () => {
    const jaTem = day([it_("morning", museu, "anchor"), { ...it_("sunset", f3, "meal"), title: "Lanche" }, it_("afternoon", miradouro, "anchor")]);
    const d = assignMeals(jaTem, places, food, new Set(), { breakfastIncluded: true });
    expect(placedMeals(d)).toHaveLength(2);
    expect(meals(d).length).toBeGreaterThanOrEqual(3);
  });

  it("não repete lugar já usado na viagem nem no mesmo dia", () => {
    const used = new Set(["f1"]);
    const d = assignMeals(day([it_("morning", museu, "anchor")]), places, food, used, { breakfastIncluded: false });
    const [lunch, dinner] = placedMeals(d);
    expect(lunch.placeId).toBe("f2");
    // única âncora: o jantar seria f2 de novo; sem outra comida perto, fica livre
    expect(dinner).toBeUndefined();
    expect(d.items.find((x) => x.role === "meal" && x.slot === "evening")?.title).toBe("Livre perto de museu");
    expect(used.has("f2")).toBe(true);
  });

  it("near aponta para a âncora no array final, com ou sem café", () => {
    for (const breakfastIncluded of [true, false]) {
      const d = assignMeals(twoAnchors(), places, food, new Set(), { breakfastIncluded });
      for (const m of meals(d).filter((x) => x.near !== undefined)) expect(d.items[m.near!].role).toBe("anchor");
    }
  });

  it("dia sem nenhum lugar: só o café, se incluso", () => {
    const d = assignMeals(day([it_("afternoon", null, "secondary", "Tarde livre")]), places, food, new Set(), { breakfastIncluded: true });
    expect(meals(d).map((x) => x.title)).toEqual(["Café da manhã no hotel"]);
  });

  it("jantar prefere restaurante (food) a café melhor avaliado no raio, e cai para café se não houver restaurante", () => {
    const cafeTop = P("cafe-top", "cafe", 38.721, -9.14, { rating: 4.9, reviews: 3000 });
    const rest = P("bistro", "food", 38.722, -9.14, { rating: 4.2, reviews: 200 });
    const d = assignMeals(twoAnchors(), places, [f1, cafeTop, rest], new Set(), { breakfastIncluded: false });
    expect(d.items.find((x) => x.role === "meal" && x.slot === "evening")?.placeId).toBe("bistro");

    const soCafe = assignMeals(twoAnchors(), places, [f1, cafeTop], new Set(), { breakfastIncluded: false });
    expect(soCafe.items.find((x) => x.role === "meal" && x.slot === "evening")?.placeId).toBe("cafe-top");
  });

  it("food.likes favorece culinária pedida dentro do raio", () => {
    const popular = P("popular", "food", 38.701, -9.14, { rating: 4.6, reviews: 400, cuisine: "italiana" });
    const ramen = P("ramen-house", "food", 38.702, -9.14, { rating: 4.4, reviews: 300, cuisine: "ramen" });
    const neutral = assignMeals(day([it_("morning", museu, "anchor")]), places, [popular, ramen], new Set(), { breakfastIncluded: false });
    expect(neutral.items.find((x) => x.slot === "lunch")?.placeId).toBe("popular");

    const liked = assignMeals(day([it_("morning", museu, "anchor")]), places, [popular, ramen], new Set(), {
      breakfastIncluded: false,
      food: { likes: ["ramen"] },
    });
    expect(liked.items.find((x) => x.slot === "lunch")?.placeId).toBe("ramen-house");
  });

  it("food.restrictions evita churrascaria para perfil vegetariano quando há alternativa", () => {
    const steak = P("Fogo Churrascaria", "food", 38.701, -9.14, { rating: 4.9, reviews: 4000, cuisine: "churrascaria" });
    const bistro = P("Bistrô Verde", "food", 38.702, -9.14, { rating: 4.2, reviews: 150, cuisine: "contemporânea" });
    const d = assignMeals(day([it_("morning", museu, "anchor")]), places, [steak, bistro], new Set(), {
      breakfastIncluded: false,
      food: { restrictions: ["vegetariano"] },
    });
    expect(d.items.find((x) => x.slot === "lunch")?.placeId).toBe("Bistrô Verde");
  });

  it("nota da refeição encaixada inclui minutos a pé, culinária e nota quando disponíveis", () => {
    const tasc = P("tasc", "food", 38.702, -9.14, { rating: 4.7, reviews: 320, cuisine: "portuguesa" });
    const d = assignMeals(day([it_("morning", museu, "anchor")]), places, [tasc], new Set(), { breakfastIncluded: false });
    const lunch = d.items.find((x) => x.slot === "lunch")!;
    expect(lunch.note).toContain("min a pé de museu");
    expect(lunch.note).toContain("portuguesa");
    expect(lunch.note).toContain("nota 4,7 (320 avaliações)");
  });

  it("dia de deslocamento com parada secundária ou stayPlace encaixa jantar real próximo", () => {
    const travelWithStop: Day = {
      n: 1,
      type: "travel",
      base: "lisboa",
      title: "Chegada",
      summary: "",
      items: [it_("sunset", miradouro, "secondary")],
    };
    const d1 = assignMeals(travelWithStop, places, [f4], new Set(), { breakfastIncluded: false });
    const dinner1 = d1.items.find((x) => x.role === "meal" && x.slot === "evening")!;
    expect(dinner1.placeId).toBe("f4");
    expect(dinner1.near).toBeUndefined();
    expect(dinner1.note).toContain("de miradouro");

    const stayPlace = P("hotel-lisboa", "sight", 38.702, -9.14);
    const travelNoStop: Day = { n: 1, type: "travel", base: "lisboa", title: "Chegada", summary: "", items: [] };
    const d2 = assignMeals(travelNoStop, places, [f1], new Set(), { breakfastIncluded: false, stayPlace });
    const dinner2 = d2.items.find((x) => x.role === "meal" && x.slot === "evening")!;
    expect(dinner2.placeId).toBe("f1");
    expect(dinner2.note).toContain("de hospedagem");
  });

  it("nota da refeição inclui justificativa quando combina com food.likes", () => {
    const pasta = P("Trattoria Milano", "food", 38.702, -9.14, { rating: 4.8, reviews: 510, cuisine: "italiana" });
    const d = assignMeals(day([it_("morning", museu, "anchor")]), places, [pasta], new Set(), {
      breakfastIncluded: false,
      food: { likes: ["italiana"] },
    });
    const lunch = d.items.find((x) => x.slot === "lunch")!;
    expect(lunch.note).toContain("combina com seu interesse em italiana");
  });
});
