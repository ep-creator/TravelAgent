import { describe, expect, it } from "vitest";
import { getDict } from "./dict";

const PT_CHARS = /[ãõçáéíóúâêôà]/i;

/** Every leaf of a dictionary, with functions called with sample arguments. */
function leaves(node: unknown, path = ""): [string, string][] {
  if (typeof node === "string") return [[path, node]];
  if (typeof node === "function") {
    const out = (node as (...a: unknown[]) => unknown)(2, "X", "Y", "Z");
    return typeof out === "string" ? [[`${path}()`, out]] : [];
  }
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  }
  return [];
}

function keys(node: unknown, path = ""): string[] {
  if (node && typeof node === "object") {
    return Object.entries(node).flatMap(([k, v]) => keys(v, path ? `${path}.${k}` : k));
  }
  return [path];
}

describe("dictionaries", () => {
  it("English has the same keys as Portuguese", () => {
    expect(keys(getDict("en")).sort()).toEqual(keys(getDict("pt")).sort());
  });

  it("no English entry is empty or Portuguese", () => {
    for (const [path, text] of leaves(getDict("en"))) {
      expect(text.trim(), path).not.toBe("");
      expect(PT_CHARS.test(text), `${path}: ${text}`).toBe(false);
    }
  });

  it("o exemplo de regra livre não sugere uma regra que o tipo free nunca checaria (estacionamento, café…)", () => {
    for (const l of ["pt", "en"] as const) {
      const r = getDict(l).rules;
      expect(r.placeholder, l).not.toMatch(/garagem|estacionamento|parking|garage|café|breakfast|noite|night|hora|hour/i);
      expect(r.hint, l).toBeTruthy();
    }
    expect(getDict("pt").rules.placeholder).toBe("Ex.: nada de trilhas longas");
    expect(getDict("en").rules.hint).toBe("Rules written here guide the planning.");
  });
});

describe("aviso das noites (M8)", () => {
  it("diz a base mudada e, entre parênteses, as que pagaram ou receberam a noite (pt e en)", async () => {
    const { nightShifts, nightShiftsText } = await import("@/lib/trip/rules/night-limits");
    const before = [{ id: "lisboa", name: "Lisboa", nights: 3 }, { id: "porto", name: "Porto", nights: 2 }];
    const after = [{ id: "lisboa", name: "Lisboa", nights: 2 }, { id: "porto", name: "Porto", nights: 3 }];
    const others = nightShiftsText(nightShifts(before, after, "porto"));
    const pt = getDict("pt");
    const en = getDict("en");
    expect(pt.logistics.done.nights("Porto", pt.frame.nights(3), others)).toBe("Porto: 3 noites (Lisboa: 2).");
    expect(en.logistics.done.nights("Porto", en.frame.nights(3), others)).toBe("Porto: 3 nights (Lisboa: 2).");
    expect(pt.logistics.done.nights("Porto", pt.frame.nights(3))).toBe("Porto: 3 noites.");
  });
});
