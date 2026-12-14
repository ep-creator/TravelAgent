import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown, parseBlocks } from "./Markdown";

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

describe("ênfase", () => {
  const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

  // a serifa da agente só tem peso 400: negrito ali seria desenhado pelo navegador
  it("o destaque forte vira itálico sem negrito e continua forte para o leitor de tela", () => {
    expect(html("Fique na **Baixa**.")).toContain('Fique na <strong class="font-normal italic">Baixa</strong>.');
  });

  it("os dois destaques na mesma frase saem sem asteriscos e com os espaços no lugar", () => {
    const out = html("Na **Baixa** dá pra fazer *quase* tudo a pé.");
    expect(out).toContain("<em>quase</em>");
    expect(out.replace(/<[^>]+>/g, "")).toBe("Na Baixa dá pra fazer quase tudo a pé.");
    expect(out).not.toMatch(/font-(semi)?bold/);
  });
});
