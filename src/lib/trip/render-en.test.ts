import { describe, expect, it } from "vitest";
import { dayMobilitySummary, formatDuration, legGuidance, mealNote, badgeLabel } from "./display/dayview";
import { kindLabel, tripSubtitle } from "./display/view";
import { analyzeDay } from "./display/insights";
import type { Day, Trip } from "./schema";

const PT_CHARS = /[ãõçáéíóúâêôà]/i;
const day: Day = {
  n: 2,
  type: "normal",
  title: "X",
  summary: "",
  items: [
    { slot: "morning", placeId: "a", title: "A", note: "", walkMinFromPrev: null, role: "anchor" },
    { slot: "lunch", placeId: null, title: "Lunch", note: "", walkMinFromPrev: 40, role: "meal", near: 0 },
    { slot: "afternoon", placeId: "b", title: "B", note: "", walkMinFromPrev: 35, role: "anchor" },
  ],
};
const trip = { profile: { inferred: [], party: { type: "couple" }, pacing: "slow", when: { month: "May" } }, days: [day], places: [] } as unknown as Trip;

describe("textos da tela da viagem em inglês", () => {
  it("duração, caminhada, resumo e selo", () => {
    expect(formatDuration(90, "en")).toBe("~1 h 30");
    expect(formatDuration(90)).toBe("~1 h 30");
    expect(legGuidance(10, "en").label).toBe("10 min walk from the previous stop");
    expect(legGuidance(40, "en").label).toBe("~13 min by transit (40 min walk)");
    expect(dayMobilitySummary(day, "en")).toBe("2 transit legs between stops");
    expect(badgeLabel("daytrip", "en")).toBe("Day trip");
    expect(badgeLabel("daytrip")).toBe("Bate-volta");
  });
  it("mealNote, kindLabel e subtítulo", () => {
    const d = { ...day, items: [day.items[0], day.items[2], day.items[1]] };
    expect(mealNote(d, 2, "en")).toBe("near A");
    expect(kindLabel("viewpoint", "en")).toBe("Viewpoint");
    expect(kindLabel("viewpoint")).toBe("Mirante");
    expect(tripSubtitle(trip, "en")).toBe("For a couple, 1 day in May, at a slow pace.");
  });
  it("sugestões do dia sem português", () => {
    const text = JSON.stringify(analyzeDay(trip, day, "en"));
    expect(PT_CHARS.test(text), text).toBe(false);
    expect(analyzeDay(trip, day, "en").length).toBeGreaterThan(0);
  });
});

describe("mês em inglês", () => {
  it("monthFromProfile entende nomes de mês em inglês", async () => {
    const { monthFromProfile } = await import("./build/build");
    expect(monthFromProfile({ inferred: [], when: { month: "May" } })).toBe(5);
    expect(monthFromProfile({ inferred: [], when: { month: "late November" } })).toBe(11);
    expect(monthFromProfile({ inferred: [], when: { month: "Março" } })).toBe(3);
  });
});
