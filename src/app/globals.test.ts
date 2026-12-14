import { readFileSync } from "node:fs";
import { compile } from "tailwindcss";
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

/** A regra que o Tailwind gera para uma classe, com os valores do tema já no lugar das variáveis. */
const ruleOf = async (cls: string) => {
  const { build } = await compile(css, {
    loadStylesheet: async () => {
      const path = "node_modules/tailwindcss/index.css";
      return { path, base: "", content: readFileSync(path, "utf8") };
    },
  });
  const out = build([cls]);
  const rule = out.match(new RegExp(`\\.${cls} \\{([^}]*)\\}`))?.[1] ?? "";
  const theme = (name: string) => out.match(new RegExp(`${name}: ([^;]+);`))?.[1] ?? name;
  const value = (prop: string) =>
    rule.match(new RegExp(`(?:^|\\s)${prop}: ([^;]+);`))?.[1].replace(/^var\(--tw-[\w-]+, (.+)\)$/, "$1").replace(/^var\((--[\w-]+)\)$/, (_, n) => theme(n));
  return [value("font-size"), value("line-height"), value("font-weight"), value("letter-spacing")];
};

describe("tamanhos de letra", () => {
  // os papéis da tabela "Typography" do DESIGN.md (1rem = 16 px)
  it.each([
    ["text-display", "clamp(52px, 15vw, 168px)", "0.9", "400", "-0.02em"],
    ["text-headline", "2.75rem", "1.02", "400", undefined],
    ["text-title", "2rem", "1.1", "400", undefined],
    ["text-subtitle", "1.5rem", "1.2", "400", undefined],
    ["text-voice", "1.25rem", "1.45", "400", undefined],
    ["text-body", "1rem", "1.5", "400", undefined],
    ["text-label", "0.875rem", "1.3", "600", undefined],
    ["text-caption", "0.8125rem", "1.4", "400", undefined],
  ])("%s segue o DESIGN.md", async (cls, ...expected) => {
    expect(await ruleOf(cls)).toEqual(expected);
  });
  // as telas que ainda não adotaram os papéis usam estas classes: elas têm de continuar como o Tailwind as define
  it.each([
    ["text-xs", "0.75rem", "calc(1 / 0.75)"],
    ["text-sm", "0.875rem", "calc(1.25 / 0.875)"],
    ["text-base", "1rem", "calc(1.5 / 1)"],
  ])("%s continua como era", async (cls, size, lineHeight) => {
    expect(await ruleOf(cls)).toEqual([size, lineHeight, undefined, undefined]);
  });
});
