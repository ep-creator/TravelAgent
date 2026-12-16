import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Chip } from "./Chip";

const cls = (markup: string) => /class="([^"]*)"/.exec(markup)![1].split(" ");

describe("Chip", () => {
  it("resposta sugerida: contorno de botão secundário, peso 500 e nenhum estado", () => {
    const markup = html(<Chip>Dias cheios</Chip>);
    expect(cls(markup)).toEqual(expect.arrayContaining(["min-h-11", "rounded-full", "text-label", "font-medium", "border-line-strong"]));
    expect(markup).not.toMatch(/aria-(pressed|selected)/);
    expect(markup).toContain('type="button"');
  });

  it("selecionado: fundo soft e contorno ink, com o estado dito ao leitor de tela", () => {
    const on = html(<Chip selected>Comida</Chip>);
    expect(cls(on)).toEqual(expect.arrayContaining(["bg-soft", "border-ink"]));
    expect(cls(on)).not.toContain("bg-ink");
    expect(on).toContain('aria-pressed="true"');
    const off = html(<Chip selected={false}>Comida</Chip>);
    expect(off).toContain('aria-pressed="false"');
    expect(cls(off)).not.toContain("border-ink");
  });

  it("como aba, o estado é o de aba", () => {
    const tab = html(<Chip role="tab" selected>Lisboa</Chip>);
    expect(tab).toContain('aria-selected="true"');
    expect(tab).not.toContain("aria-pressed");
  });

  it("desativado troca a cor, não a transparência", () => {
    const off = html(<Chip disabled>Comida</Chip>);
    expect(off).toContain('disabled=""');
    expect(cls(off)).toEqual(expect.arrayContaining(["bg-soft", "text-muted"]));
    expect(off).not.toContain("opacity");
  });
});
