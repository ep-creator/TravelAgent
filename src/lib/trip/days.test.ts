import { describe, expect, it } from "vitest";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { frameDays } from "@/lib/frame/budget";
import { dayPlan } from "./days";

describe("dayPlan", () => {
  it("3 + 2 noites: chegada, dias normais, troca de base e volta", () => {
    const frame = exampleFrame();
    const plan = dayPlan(frame);
    expect(plan).toHaveLength(frameDays(frame));
    expect(plan.map((d) => d.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(plan.map((d) => d.type)).toEqual(["travel", "normal", "normal", "travel", "normal", "travel"]);
    expect(plan.map((d) => d.base)).toEqual(["lisboa", "lisboa", "lisboa", "porto", "porto", "porto"]);
  });

  it("1 base de 1 noite: dia de chegada e dia de volta", () => {
    const frame = exampleFrame();
    frame.bases = [{ ...frame.bases[0], nights: 1 }];
    const plan = dayPlan(frame);
    expect(plan.map((d) => d.type)).toEqual(["travel", "travel"]);
    expect(plan.map((d) => d.base)).toEqual(["lisboa", "lisboa"]);
  });

  it("base sem noite não ganha dia", () => {
    const frame = exampleFrame();
    frame.bases = [frame.bases[0], { ...frame.bases[1], id: "sintra", nights: 0 }, frame.bases[1]];
    expect(dayPlan(frame).map((d) => d.base)).toEqual(["lisboa", "lisboa", "lisboa", "porto", "porto", "porto"]);
  });
});
