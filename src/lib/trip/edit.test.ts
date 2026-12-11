import { describe, expect, it } from "vitest";
import type { Place } from "@/lib/tools/places";
import { applyTripEdit, TripEditError } from "./edit";
import type { Trip } from "./schema";

const P = (id: string, name: string, kind: Place["kind"], lat: number, lng: number): Place => ({
  id,
  name,
  kind,
  latitude: lat,
  longitude: lng,
  distanceM: 0,
});

const castelo = P("osm:node/1", "Castelo", "sight", 38.7139, -9.1335);
const tasca = P("osm:node/2", "Tasca", "food", 38.7145, -9.1335);
const museu = P("osm:node/3", "Museu", "museum", 38.6979, -9.2068);
const miradouro = P("osm:node/4", "Miradouro", "viewpoint", 38.715, -9.132);

const baseTrip = (): Trip => ({
  id: "abcdefghij",
  createdAt: "2026-10-05T12:00:00.000Z",
  profile: { inferred: [], destination: { name: "Lisboa", latitude: 38.72, longitude: -9.14 } },
  climate: null,
  places: [castelo, tasca, museu],
  days: [
    {
      n: 1,
      type: "normal",
      base: "lisboa",
      title: "Alfama",
      summary: "Colinas e história",
      items: [
        { slot: "morning", placeId: castelo.id, title: "Castelo", note: "Vista", walkMinFromPrev: null, role: "anchor", tip: "Chegue às 9h", durationMin: 90 },
        { slot: "lunch", placeId: tasca.id, title: "Tasca", note: "Almoço", walkMinFromPrev: 1, role: "meal", near: 0 },
        { slot: "afternoon", placeId: museu.id, title: "Museu", note: "Arte", walkMinFromPrev: 60, role: "anchor" },
      ],
    },
    {
      n: 2,
      type: "normal",
      base: "lisboa",
      title: "Chiado",
      summary: "Cafés e livrarias",
      items: [{ slot: "morning", placeId: null, title: "Manhã livre", note: "Passeio sem pressa", walkMinFromPrev: null, role: "secondary" }],
    },
    {
      n: 3,
      type: "normal",
      base: "porto",
      title: "Ribeira",
      summary: "Beira-rio",
      items: [],
    },
  ],
  overview: { why: "Lógica", neighborhoods: [], checklist: [] },
});

describe("applyTripEdit", () => {
  it("moveItem reordena, preserva e remapeia o near da refeição, e recalcula caminhada", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, { kind: "moveItem", day: 1, index: 0, toIndex: 2 });
    expect(next.days[0].items.map((x) => x.title)).toEqual(["Tasca", "Museu", "Castelo"]);
    expect(next.days[0].items[0].near).toBe(2);
    expect(next.days[0].items[0].walkMinFromPrev).toBeNull();
    expect(next.days[0].items[1].walkMinFromPrev).toBeGreaterThan(10);
  });

  it("removeItem remove a parada e limpa o near quando a âncora ligada sai", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, { kind: "removeItem", day: 1, index: 0 });
    expect(next.days[0].items.map((x) => x.title)).toEqual(["Tasca", "Museu"]);
    expect(next.days[0].items[0].near).toBeUndefined();
  });

  it("updateItem atualiza título, nota, dica e duração, e limpa dica/duração com null", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, {
      kind: "updateItem",
      day: 1,
      index: 0,
      patch: { title: "Castelo de São Jorge", note: "Panorama completo", tip: null, durationMin: 120 },
    });
    expect(next.days[0].items[0]).toMatchObject({ title: "Castelo de São Jorge", note: "Panorama completo", durationMin: 120 });
    expect(next.days[0].items[0].tip).toBeUndefined();
  });

  it("addItem encaixa no slot certo, registra lugar novo e recalcula caminhadas", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, {
      kind: "addItem",
      day: 1,
      slot: "sunset",
      title: "Miradouro da Graça",
      note: "Pôr do sol",
      tip: "Leve um casaco",
      place: miradouro,
    });
    expect(next.days[0].items.map((x) => x.slot)).toEqual(["morning", "lunch", "afternoon", "sunset"]);
    expect(next.days[0].items[3].walkMinFromPrev).toBeGreaterThan(0);
    expect(next.places.some((p) => p.id === miradouro.id)).toBe(true);
  });

  it("moveToDay transfere atividade entre dias, limpa near e recalcula os dois dias", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, { kind: "moveToDay", fromDay: 1, index: 2, toDay: 2, slot: "afternoon" });
    expect(next.days[0].items.map((x) => x.title)).toEqual(["Tasca", "Castelo"].reverse());
    expect(next.days[1].items.map((x) => x.title)).toEqual(["Manhã livre", "Museu"]);
    expect(next.days[1].items[1].slot).toBe("afternoon");
  });

  it("updateDay atualiza título e resumo do dia", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, { kind: "updateDay", day: 2, title: "Chiado & Príncipe Real", summary: "Lojas e jardins" });
    expect(next.days[1]).toMatchObject({ title: "Chiado & Príncipe Real", summary: "Lojas e jardins" });
  });

  it("swapDays troca conteúdo entre dias da mesma base e recusa bases diferentes", () => {
    const t = baseTrip();
    const swapped = applyTripEdit(t, { kind: "swapDays", dayA: 1, dayB: 2 });
    expect(swapped.days[0].n).toBe(1);
    expect(swapped.days[0].title).toBe("Chiado");
    expect(swapped.days[1].n).toBe(2);
    expect(swapped.days[1].title).toBe("Alfama");

    expect(() => applyTripEdit(t, { kind: "swapDays", dayA: 1, dayB: 3 })).toThrow(TripEditError);
  });

  it("renameTrip define um título customizado para a viagem", () => {
    const t = baseTrip();
    const renamed = applyTripEdit(t, { kind: "renameTrip", title: "Réveillon nos Alpes" });
    expect(renamed.title).toBe("Réveillon nos Alpes");
  });
  it("addRule com 30 regras lança; desligar auto-* com rulesOff cheio lança", () => {
    const rules = Array.from({ length: 30 }, (_, i) => ({ id: `r${i + 1}`, text: "x", kind: "free" as const, source: "ui" as const }));
    const t = { ...baseTrip(), profile: { ...baseTrip().profile, rules } };
    expect(() => applyTripEdit(t, { kind: "addRule", rule: { text: "mais uma", kind: "free" } })).toThrow(TripEditError);
    const rulesOff = Array.from({ length: 30 }, (_, i) => `auto-parking-b${i}`);
    const t2 = { ...baseTrip(), profile: { ...baseTrip().profile, rulesOff } };
    expect(() => applyTripEdit(t2, { kind: "removeRule", id: "auto-breakfast" })).toThrow(TripEditError);
    expect(applyTripEdit(t2, { kind: "removeRule", id: "auto-parking-b3" })).toBe(t2);
  });

  it("addRule acrescenta a regra com source ui e id novo, sem mexer nos dias", () => {
    const t = baseTrip();
    const next = applyTripEdit(t, { kind: "addRule", rule: { text: "mínimo 2 noites", kind: "minNightsPerBase", value: 2 } });
    expect(next.profile.rules).toHaveLength(1);
    expect(next.profile.rules?.[0]).toMatchObject({ id: "r1", source: "ui", kind: "minNightsPerBase", value: 2 });
    expect(next.days).toEqual(t.days);
    expect(next.frame).toEqual(t.frame);
  });

  it("removeRule tira a regra explícita; auto-* vai para rulesOff sem duplicar; id inexistente lança", () => {
    const t = applyTripEdit(baseTrip(), { kind: "addRule", rule: { text: "só com garagem", kind: "lodgingParking", parking: "onsite" } });
    const removed = applyTripEdit(t, { kind: "removeRule", id: "r1" });
    expect(removed.profile.rules).toEqual([]);
    const off = applyTripEdit(t, { kind: "removeRule", id: "auto-breakfast" });
    expect(off.profile.rulesOff).toEqual(["auto-breakfast"]);
    expect(applyTripEdit(off, { kind: "removeRule", id: "auto-breakfast" }).profile.rulesOff).toEqual(["auto-breakfast"]);
    expect(() => applyTripEdit(t, { kind: "removeRule", id: "r9" })).toThrow(TripEditError);
  });
});

describe("fatos do viajante (addFact / removeFact)", () => {
  const now = new Date("2026-12-11T10:00:00Z");

  it("addFact acrescenta com id e data; texto igual (maiúsculas/espaços) não muda nada", () => {
    const t = baseTrip();
    const a = applyTripEdit(t, { kind: "addFact", text: "Já comprei o ingresso da Última Ceia" }, now);
    expect(a.profile.facts).toEqual([{ id: "f1", text: "Já comprei o ingresso da Última Ceia", at: "2026-12-11T10:00:00.000Z" }]);
    expect(applyTripEdit(a, { kind: "addFact", text: "  já comprei o INGRESSO   da Última Ceia" }, now)).toBe(a);
    const b = applyTripEdit(a, { kind: "addFact", text: "Passaporte brasileiro" }, now);
    expect(b.profile.facts?.map((f) => f.id)).toEqual(["f1", "f2"]);
  });

  it("removeFact tira pelo id e recusa id que não existe", () => {
    const a = applyTripEdit(baseTrip(), { kind: "addFact", text: "Tenho carteira internacional" }, now);
    expect(applyTripEdit(a, { kind: "removeFact", id: "f1" }).profile.facts).toEqual([]);
    expect(() => applyTripEdit(a, { kind: "removeFact", id: "f9" })).toThrow(TripEditError);
  });

  it("addFact com 30 fatos lança", () => {
    const facts = Array.from({ length: 30 }, (_, i) => ({ id: `f${i + 1}`, text: `fato ${i}`, at: "" }));
    const t = { ...baseTrip(), profile: { ...baseTrip().profile, facts } };
    expect(() => applyTripEdit(t, { kind: "addFact", text: "mais um" })).toThrow(TripEditError);
  });
});
