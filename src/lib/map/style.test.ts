import { describe, expect, it } from "vitest";
import { editorialStyle } from "./style";

const textFields = (s: ReturnType<typeof editorialStyle>) =>
  s.layers.flatMap((l) => ("layout" in l && l.layout && "text-field" in l.layout ? [JSON.stringify(l.layout["text-field"])] : []));

describe("editorialStyle: idioma dos rótulos", () => {
  it("português por padrão (name:pt)", () => {
    const fields = textFields(editorialStyle("light"));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.every((f) => f.includes('"name:pt"'))).toBe(true);
  });
  it("inglês usa name:en e atribuição em inglês", () => {
    const s = editorialStyle("dark", "en");
    expect(textFields(s).every((f) => f.includes('"name:en"'))).toBe(true);
    const src = s.sources.openmaptiles as { attribution?: string };
    expect(src.attribution).toContain("Data from");
  });
});
