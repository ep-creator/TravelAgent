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
});
