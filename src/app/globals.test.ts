import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { editorialStyle } from "@/lib/map/style";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

/** As variáveis declaradas no bloco que começa neste seletor. */
const varsOf = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
};
const light = varsOf(":root");
const dark = varsOf(':root[data-theme="dark"]');
const darkBySystem = varsOf(":root:not([data-theme])");

const routeColor = (theme: "light" | "dark") => {
  const layer = editorialStyle(theme).layers.find((l) => l.id === "route");
  return String((layer?.paint as Record<string, unknown>)["line-color"]).toLowerCase();
};

describe("cores do tema", () => {
  it("o escuro escolhido e o escuro do sistema têm as mesmas cores", () => {
    expect(Object.keys(dark).length).toBeGreaterThan(10);
    expect(darkBySystem).toEqual(dark);
  });
  it("aviso, exclusão e rota existem nos dois temas", () => {
    for (const name of ["--warn", "--danger", "--route"]) {
      expect(light[name]).toMatch(/^#/);
      expect(dark[name]).toMatch(/^#/);
    }
    expect(light["--danger"]).not.toBe(light["--warn"]);
  });
  it("as cores sobre foto não mudam com o tema", () => {
    for (const name of ["--photo-veil", "--photo-text"]) {
      expect(light[name]).toMatch(/^#/);
      expect(dark).not.toHaveProperty(name);
    }
  });
  // O MapLibre não lê variável CSS: o valor se repete em lib/map/style.ts e tem de ser o mesmo.
  it("a linha da rota no mapa é a cor --route", () => {
    expect(routeColor("light")).toBe(light["--route"]);
    expect(routeColor("dark")).toBe(dark["--route"]);
  });
});
