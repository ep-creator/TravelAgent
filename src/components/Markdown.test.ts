import { describe, expect, it } from "vitest";
import { parseBlocks } from "./Markdown";

describe("parseBlocks", () => {
  it("separa parágrafos e listas", () => {
    const blocks = parseBlocks("Oi!\n\nTemos caminhos:\n\n- **Chile**: julho\n- *Alpes*: dezembro\n\nQual prefere?");
    expect(blocks.map((b) => b.type)).toEqual(["p", "p", "ul", "p"]);
    expect(blocks[2]).toEqual({ type: "ul", items: ["**Chile**: julho", "*Alpes*: dezembro"] });
  });

  it("junta linhas seguidas no mesmo parágrafo e ignora marcadores de título", () => {
    expect(parseBlocks("## Título\nlinha 2")).toEqual([{ type: "p", lines: ["Título", "linha 2"] }]);
  });

  it("reconhece listas numeradas", () => {
    expect(parseBlocks("1. Recife\n2) Olinda")).toEqual([{ type: "ol", items: ["Recife", "Olinda"] }]);
  });
});
