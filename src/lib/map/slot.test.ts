import { describe, expect, it } from "vitest";
import { findSlot, isUsableRect } from "./slot";

describe("isUsableRect", () => {
  it("só aceita quadros com pelo menos 2×2 px", () => {
    expect(isUsableRect({ width: 0, height: 300 })).toBe(false);
    expect(isUsableRect({ width: 1.5, height: 300 })).toBe(false);
    expect(isUsableRect({ width: 300, height: 0 })).toBe(false);
    expect(isUsableRect({ width: 2, height: 2 })).toBe(true);
  });
});

describe("findSlot", () => {
  const el = (w: number, connected = true) => ({ isConnected: connected, getBoundingClientRect: () => ({ width: w, height: 100 }) });
  const els: Record<string, ReturnType<typeof el>> = { a: el(0), b: el(300), c: el(300, false) };
  const doc = { getElementById: (id: string) => (els[id] ?? null) as unknown as HTMLElement | null };

  it("devolve o primeiro slot visível e ainda na página", () => {
    expect(findSlot("a b", doc)).toBe(els.b);
  });

  it("ignora slot fora da página e slot sem tamanho", () => {
    expect(findSlot("c a", doc)).toBeNull();
    expect(findSlot("nada", doc)).toBeNull();
  });
});
