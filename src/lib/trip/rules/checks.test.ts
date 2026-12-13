import { describe, expect, it } from "vitest";
import { emptyProfile, type TravelerProfile } from "@/lib/profile";
import type { TripFrame } from "@/lib/frame/schema";
import type { Trip } from "../schema";
import type { TravelerRule } from "./traveler-rules";
import { checkTrip } from "./checks";
import { isCarFree } from "./car-free";

type BaseIn = { id: string; name: string; lat?: number; lng?: number; car?: boolean; nights?: number; stay?: Record<string, unknown> | null };

const mkFrame = (bases: BaseIn[], over: Record<string, unknown> = {}): TripFrame =>
  ({
    dates: { start: "2026-06-07", end: "2026-06-14", example: false }, // 2026-06-07 é domingo
    bases: bases.map((b) => ({
      id: b.id,
      name: b.name,
      latitude: b.lat ?? 0,
      longitude: b.lng ?? 0,
      nights: b.nights ?? 3,
      areas: [{ name: "Centro", stays: b.stay ? [{ name: "Hotel Splendide Royal", amenities: [], source: "google", ...b.stay }] : [] }],
      chosenArea: 0,
      chosenStay: b.stay ? 0 : null,
    })),
    legs: [],
    car: { perBase: Object.fromEntries(bases.map((b) => [b.id, { use: !!b.car, why: "" }])) },
    ...over,
  }) as unknown as TripFrame;

const rule = (over: Partial<TravelerRule>): TravelerRule => ({ id: "r1", source: "chat", text: "regra", kind: "free", ...over });

const mkTrip = (o: { frame?: TripFrame; profile?: TravelerProfile; days?: Trip["days"]; places?: { id: string; name?: string; closedDays?: string[] }[]; lang?: "pt" | "en" } = {}): Trip =>
  ({
    id: "abcdefghij",
    createdAt: "2026-01-01",
    profile: o.profile ?? emptyProfile(),
    climate: null,
    places: (o.places ?? []).map((p) => ({ name: p.id, ...p })),
    days: o.days ?? [{ n: 1, items: [] }],
    overview: { why: "", neighborhoods: [], checklist: [] },
    frame: o.frame,
    lang: o.lang,
  }) as unknown as Trip;

const item = (placeId: string | null, slot = "morning", role?: string) => ({ slot, placeId, title: placeId ?? "livre", note: "", walkMinFromPrev: null, ...(role && { role }) }) as Trip["days"][number]["items"][number];
const withRules = (rules: TravelerRule[], extra: Partial<TravelerProfile> = {}): TravelerProfile => ({ ...emptyProfile(), rules, ...extra });
const kinds = (t: Trip) => checkTrip(t).map((f) => f.check);

describe("closedDay", () => {
  const days = [{ n: 1, items: [] }, { n: 2, items: [item("P1")] }] as Trip["days"];
  const places = [{ id: "P1", name: "Museu", closedDays: ["mon"] }];
  it("aponta o dia 2 (segunda) quando o lugar fecha às segundas", () => {
    const f = checkTrip(mkTrip({ frame: mkFrame([{ id: "a", name: "Lugano" }]), days, places })).filter((x) => x.check === "closedDay");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ day: 2, placeId: "P1", severity: "high" });
    expect(f[0].message).toContain("Museu");
  });
  it("não roda com datas de exemplo", () => {
    const frame = mkFrame([{ id: "a", name: "Lugano" }], { dates: { start: "2026-06-07", end: "2026-06-14", example: true } });
    expect(kinds(mkTrip({ frame, days, places }))).not.toContain("closedDay");
  });
});

describe("repeatedPlace", () => {
  it("mesmo lugar nos dias 2 e 4 gera um achado", () => {
    const days = [{ n: 1, items: [] }, { n: 2, items: [item("P1")] }, { n: 3, items: [] }, { n: 4, items: [item("P1")] }] as Trip["days"];
    const f = checkTrip(mkTrip({ days, places: [{ id: "P1" }] })).filter((x) => x.check === "repeatedPlace");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("medium");
  });
});

describe("parking", () => {
  const frame = (stay: Record<string, unknown> | null) => mkFrame([{ id: "lugano", name: "Lugano", car: true, stay }]);
  it("base com carro e hotel sem parking: high", () => {
    const f = checkTrip(mkTrip({ frame: frame({}) })).filter((x) => x.check === "parking");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "high", baseId: "lugano" });
    expect(f[0].message).toBe("Hotel Splendide Royal (Lugano) não tem estacionamento confirmado, e você vai de carro.");
  });
  it("parking nearby cumpre a necessidade do carro", () => {
    expect(kinds(mkTrip({ frame: frame({ parking: "nearby" }) }))).not.toContain("parking");
  });
  it("regra explícita onsite não é cumprida por nearby", () => {
    const profile = withRules([rule({ kind: "lodgingParking", parking: "onsite" })]);
    expect(kinds(mkTrip({ frame: frame({ parking: "nearby" }), profile }))).toContain("parking");
  });
  it("rulesOff desliga a regra automática", () => {
    const profile: TravelerProfile = { ...emptyProfile(), rulesOff: ["auto-parking-lugano"] };
    expect(kinds(mkTrip({ frame: frame({}), profile }))).not.toContain("parking");
  });
  it("sem hotel escolhido não aponta", () => {
    expect(kinds(mkTrip({ frame: frame(null) }))).not.toContain("parking");
  });
  it("hotel salvo antes do campo parking: comodidade 'Free parking' cumpre (sem alerta falso)", () => {
    expect(kinds(mkTrip({ frame: frame({ amenities: ["Free parking", "Wi-Fi"] }) }))).not.toContain("parking");
  });
  it("frame com carro e perfil sem rules (viagem antiga) só aponta o que falta de fato", () => {
    const profile = { ...emptyProfile() };
    delete (profile as { rules?: unknown }).rules;
    expect(kinds(mkTrip({ frame: frame({ amenities: ["Free parking"] }), profile }))).toEqual([]);
    expect(kinds(mkTrip({ frame: frame({ amenities: [] }), profile }))).toEqual(["parking"]);
  });
  it("parking none: aponta e diz que o hotel não tem estacionamento", () => {
    const f = checkTrip(mkTrip({ frame: frame({ parking: "none" }) })).filter((x) => x.check === "parking");
    expect(f).toHaveLength(1);
    expect(f[0].message).toBe("Hotel Splendide Royal (Lugano) não tem estacionamento no local (e nenhum confirmado por perto), e você vai de carro.");
    const old = checkTrip(mkTrip({ frame: frame({ amenities: ["No parking"] }) }), "en").filter((x) => x.check === "parking");
    expect(old[0].message).toBe("Hotel Splendide Royal (Lugano) has no on-site parking (and none confirmed nearby), and you are going by car.");
  });
});

describe("breakfast e minNights", () => {
  it("café exigido e hotel sem café", () => {
    const profile = withRules([rule({ kind: "breakfast" })]);
    const frame = mkFrame([{ id: "a", name: "Lugano", stay: { breakfast: false } }]);
    expect(kinds(mkTrip({ frame, profile }))).toContain("breakfast");
    const ok = mkFrame([{ id: "a", name: "Lugano", stay: { breakfast: true } }]);
    expect(kinds(mkTrip({ frame: ok, profile }))).not.toContain("breakfast");
  });
  it("noites abaixo do mínimo", () => {
    const profile = withRules([rule({ kind: "minNightsPerBase", value: 3 })]);
    const frame = mkFrame([{ id: "a", name: "Lugano", nights: 2 }, { id: "b", name: "Como", nights: 3 }]);
    const f = checkTrip(mkTrip({ frame, profile })).filter((x) => x.check === "minNights");
    expect(f).toHaveLength(1);
    expect(f[0].baseId).toBe("a");
  });
});

describe("luggageStop", () => {
  const frame = mkFrame([{ id: "a", name: "Como" }], { legs: [{ from: "Milão", to: "Como", mode: "car", source: "estimate" }] });
  const profile = withRules([rule({ kind: "noLuggageStops" })]);
  const day = (slot: string) => [{ n: 1, type: "travel", base: "a", items: [item("P1", slot, "anchor")] }] as Trip["days"];
  const places = [{ id: "P1", name: "Castelo" }];
  it("item de tarde no dia de viagem de carro", () => {
    const f = checkTrip(mkTrip({ frame, profile, days: day("afternoon"), places })).filter((x) => x.check === "luggageStop");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: "high", day: 1, placeId: "P1" });
  });
  it("item da noite não conta", () => {
    expect(kinds(mkTrip({ frame, profile, days: day("evening"), places }))).not.toContain("luggageStop");
  });
});

describe("transferHours", () => {
  it("trecho acima do limite", () => {
    const frame = mkFrame([{ id: "a", name: "Como" }], { legs: [{ from: "Milão", to: "Como", mode: "train", durationMin: 300, source: "estimate" }] });
    const profile = withRules([rule({ kind: "maxTransferHours", value: 4 })]);
    expect(kinds(mkTrip({ frame, profile }))).toContain("transferHours");
    const ok = withRules([rule({ kind: "maxTransferHours", value: 5 })]);
    expect(kinds(mkTrip({ frame, profile: ok }))).not.toContain("transferHours");
  });
  it("horas com vírgula em português e ponto em inglês", () => {
    const frame = mkFrame([{ id: "a", name: "Como" }], { legs: [{ from: "Milão", to: "Como", mode: "train", durationMin: 330, source: "estimate" }] });
    const t = mkTrip({ frame, profile: withRules([rule({ kind: "maxTransferHours", value: 4 })]) });
    expect(checkTrip(t, "pt").find((x) => x.check === "transferHours")?.message).toContain("cerca de 5,5 h");
    expect(checkTrip(t, "en").find((x) => x.check === "transferHours")?.message).toContain("about 5.5 h");
  });
});

describe("carFree", () => {
  it("Zermatt com carro", () => {
    const f = checkTrip(mkTrip({ frame: mkFrame([{ id: "zermatt", name: "Zermatt", car: true, stay: { parking: "onsite" } }]) })).filter((x) => x.check === "carFree");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("high");
  });
  it("sem carro, nada", () => {
    expect(kinds(mkTrip({ frame: mkFrame([{ id: "zermatt", name: "Zermatt" }]) }))).not.toContain("carFree");
  });
  it("lista sem acento e caixa", () => {
    expect(isCarFree("MURREN")).toBe(true);
    expect(isCarFree("Veneza")).toBe(true);
    expect(isCarFree("Lugano")).toBe(false);
  });
});

describe("zigzag", () => {
  // voo de ida e volta: a rota é um circuito que volta à primeira base
  const M = { lat: 45.46, lng: 9.19 }, V = { lat: 45.44, lng: 12.32 }, C = { lat: 45.81, lng: 9.08 }, R = { lat: 45.44, lng: 10.99 };
  const b = { m: { id: "m", name: "Milão", ...M }, v: { id: "v", name: "Veneza", ...V }, c: { id: "c", name: "Como", ...C }, r: { id: "r", name: "Verona", ...R } };
  it("Milão → Veneza → Como não aponta: com a volta, é o mesmo circuito de Milão → Como → Veneza", () => {
    expect(kinds(mkTrip({ frame: mkFrame([b.m, b.v, b.c]) }))).not.toContain("zigzag");
    expect(kinds(mkTrip({ frame: mkFrame([b.m, b.c, b.v]) }))).not.toContain("zigzag");
  });
  it("Milão → Veneza → Como → Verona cruza o caminho: aponta com o circuito atual e o melhor", () => {
    const f = checkTrip(mkTrip({ frame: mkFrame([b.m, b.v, b.c, b.r]) })).filter((x) => x.check === "zigzag");
    expect(f).toHaveLength(1);
    const [cur, best] = (f[0].message.match(/\d+/g) ?? []).map(Number);
    expect(cur).toBeGreaterThan(best * 1.35);
    expect(cur - best).toBeGreaterThan(50);
    expect(f[0].message).toMatch(/volta/);
  });
  it("Milão → Como → Verona → Veneza (circuito sem cruzar) não aponta", () => {
    expect(kinds(mkTrip({ frame: mkFrame([b.m, b.c, b.r, b.v]) }))).not.toContain("zigzag");
  });
});

describe("robustez", () => {
  it("viagem antiga: sem frame, sem regras, sem parking", () => {
    const days = [{ n: 1, items: [item("P1")] }, { n: 2, items: [item("P1")] }] as Trip["days"];
    const t = mkTrip({ days, places: [{ id: "P1" }] });
    expect(() => checkTrip(t)).not.toThrow();
    expect(kinds(t)).toEqual(["repeatedPlace"]);
  });
  it("regra presa a base que não existe", () => {
    const profile = withRules([rule({ kind: "lodgingParking", parking: "onsite", baseName: "Basel" })]);
    const frame = mkFrame([{ id: "a", name: "Lugano", stay: {} }]);
    expect(checkTrip(mkTrip({ frame, profile }))).toEqual([]);
  });
  it("regra free não gera achado", () => {
    expect(checkTrip(mkTrip({ profile: withRules([rule({ kind: "free" })]), frame: mkFrame([{ id: "a", name: "Lugano" }]) }))).toEqual([]);
  });
  it("ids estáveis e mensagens em inglês", () => {
    const frame = mkFrame([{ id: "lugano", name: "Lugano", car: true, stay: {} }]);
    const t = mkTrip({ frame });
    expect(checkTrip(t).map((f) => f.id)).toEqual(checkTrip(t).map((f) => f.id));
    expect(checkTrip(t, "en")[0].message).toContain("no confirmed parking");
  });
});
