import { describe, expect, it } from "vitest";
import { exampleFrame, exampleProfile } from "./__fixtures__/frame";
import { frameSummary } from "./summary";
import type { TripFrame } from "./schema";

describe("frameSummary", () => {
  it("uma linha por base, com noites, bairro, hotel, diária e a origem do número", () => {
    const s = frameSummary(exampleFrame(), exampleProfile);
    expect(s).toContain("Lisboa (3 noites) — bairro Baixa, Hotel Baixa Sol R$ 500–700/noite [google]");
    expect(s).toContain("Porto (2 noites) — bairro Ribeira, Pousada da Ribeira R$ 380–520/noite [google]");
  });

  it("traz o voo escolhido, o total, o status e cabe em 1.200 caracteres", () => {
    const s = frameSummary(exampleFrame(), exampleProfile);
    expect(s).toMatch(/Voo escolhido: .*R\$ 10\.000.*\[google\]/);
    expect(s).toMatch(/Total: R\$ [\d.]+–[\d.]+ \[estimativa\]/);
    expect(s).toContain("rascunho");
    expect(s.length).toBeLessThanOrEqual(1200);
    const approved = frameSummary({ ...exampleFrame(), status: "approved" }, exampleProfile);
    expect(approved).toContain("aprovado");
  });

  it("compara com o orçamento quando há valor", () => {
    const s = frameSummary(exampleFrame(), { ...exampleProfile, budget: { amount: 1000 } });
    expect(s).toMatch(/Acima do orçamento em R\$ [\d.]+/);
  });

  it("base sem estadia escolhida usa a estimativa", () => {
    const f = exampleFrame();
    const frame: TripFrame = { ...f, bases: [{ ...f.bases[0], chosenStay: null }, f.bases[1]] };
    expect(frameSummary(frame, exampleProfile)).toContain("Lisboa (3 noites) — bairro Baixa, hospedagem R$ 400–600/noite [estimativa]");
  });

  it("lista, em cada base, os bairros com índice e o escolhido marcado", () => {
    const f = exampleFrame();
    const alfama = { ...f.bases[0].areas[0], name: "Alfama", stays: [] };
    const frame: TripFrame = { ...f, bases: [{ ...f.bases[0], areas: [f.bases[0].areas[0], alfama] }, f.bases[1]] };
    const s = frameSummary(frame, exampleProfile);
    expect(s).toContain("bairros: 0 Baixa*, 1 Alfama");
    expect(s).toContain("bairros: 0 Ribeira*");
    const second = frameSummary({ ...frame, bases: [{ ...frame.bases[0], chosenArea: 1, chosenStay: null }, f.bases[1]] }, exampleProfile);
    expect(second).toContain("bairros: 0 Baixa, 1 Alfama*");
  });

  it("no aperto, a lista de bairros sai primeiro", () => {
    const f = exampleFrame();
    const s = frameSummary({ ...f, notes: ["x".repeat(1000)] }, exampleProfile);
    expect(s.length).toBeLessThanOrEqual(1200);
    expect(s).not.toContain("bairros:");
    expect(s).toContain("Trechos:");
    expect(s).toContain("Notas:");
  });

  it("voo estimado não fala de escalas: diz estimativa de preço", () => {
    const f = exampleFrame();
    const est = { ...f.flights.options[0], source: "estimate" as const, stops: 0, durationMin: 0, airlines: [] };
    const s = frameSummary({ ...f, flights: { ...f.flights, options: [est], source: "estimate" } }, exampleProfile);
    const line = s.split("\n").find((l) => l.startsWith("Voo escolhido"))!;
    expect(line).toContain("estimativa de preço");
    expect(line).not.toMatch(/escala|direto/);
  });

  it("voo do Google sem trechos: a IA lê que as escalas não foram informadas, nunca que é direto", () => {
    const f = exampleFrame();
    const blank = { ...f.flights.options[0], stops: 0, airlines: [] };
    const line = (lang: "pt" | "en") => frameSummary({ ...f, lang, flights: { ...f.flights, options: [blank] } }, exampleProfile);
    expect(line("pt")).toMatch(/Voo escolhido: [^\n]*escalas não informadas \[google\]/);
    expect(line("en")).toMatch(/Chosen flight: [^\n]*stops not given \[google\]/);
  });

  it("voo do Google: escalas com os mesmos termos do cartão; balsa nos trechos", () => {
    const f = exampleFrame();
    const one = { ...f.flights.options[0], stops: 1 };
    const s = frameSummary({ ...f, flights: { ...f.flights, options: [one] }, legs: [...f.legs.slice(0, 1), { ...f.legs[1], mode: "ferry" }, f.legs[2]] }, exampleProfile);
    expect(s).toMatch(/Voo escolhido: [^\n]*1 escala/);
    expect(s).toContain("Lisboa → Porto (balsa");
    expect(frameSummary(f, exampleProfile)).toMatch(/Voo escolhido: [^\n]*direto/);
  });

  it("40 bases: 6 linhas de base, +34 bases, total e orçamento, até 1.200 caracteres", () => {
    const f = exampleFrame();
    const many = Array.from({ length: 40 }, (_, i) => ({ ...f.bases[0], id: `b${i}`, name: `Cidade número ${i} com nome longo` }));
    const s = frameSummary({ ...f, bases: many, notes: ["x".repeat(500)] }, { ...exampleProfile, budget: { amount: 1000 } });
    expect(s.length).toBeLessThanOrEqual(1200);
    expect(s).toContain("rascunho");
    // no máximo 6 linhas de base, e o total com o orçamento sempre aparecem
    expect(s.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(6);
    expect(s).toContain("+34 bases");
    expect(s).toMatch(/Total: R\$ [\d.]+–[\d.]+ \[estimativa\]\. Acima do orçamento em R\$/);
  });

  it("mostra estadias alternativas quando há espaço e descarta no aperto antes dos bairros", () => {
    const f = exampleFrame();
    const altStay = { ...f.bases[0].areas[0].stays[0], name: "Casa Alfama", nightly: { low: 350, high: 420 }, breakfast: true };
    const multi: TripFrame = {
      ...f,
      bases: [
        {
          ...f.bases[0],
          areas: [{ ...f.bases[0].areas[0], stays: [f.bases[0].areas[0].stays[0], altStay] }],
        },
        f.bases[1],
      ],
    };
    const s = frameSummary(multi, exampleProfile);
    expect(s).toContain("estadias: 0 Hotel Baixa Sol*");
    expect(s).toContain("1 Casa Alfama");
    expect(s).toContain("(café)");
    expect(s.length).toBeLessThanOrEqual(1200);

    const tight = frameSummary({ ...multi, notes: ["x".repeat(680)] }, exampleProfile);
    expect(tight.length).toBeLessThanOrEqual(1200);
    expect(tight).not.toContain("estadias:");
    expect(tight).toContain("bairros:");
  });
});
