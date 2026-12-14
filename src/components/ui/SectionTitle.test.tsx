import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SectionTitle } from "./SectionTitle";

describe("SectionTitle", () => {
  it.each(["h2", "h3", "h4"] as const)("usa o nível pedido: %s", (as) => {
    expect(renderToStaticMarkup(<SectionTitle as={as}>Trechos</SectionTitle>)).toMatch(new RegExp(`^<${as} [^>]*>Trechos</${as}>$`));
  });

  it("tem a letra de rótulo, em tinta, sem maiúsculas espaçadas", () => {
    const html = renderToStaticMarkup(<SectionTitle as="h3">Trechos</SectionTitle>);
    expect(html).toMatch(/\btext-label\b/);
    expect(html).toMatch(/\btext-ink\b/);
    expect(html).not.toMatch(/uppercase|tracking/);
  });
});
