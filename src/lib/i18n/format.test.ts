import { describe, expect, it } from "vitest";
import { formatDate, formatDateRange, formatDuration, numberFmt, ratingFmt } from "./format";

describe("formatters", () => {
  it("group thousands by locale", () => {
    expect(numberFmt("pt").format(1234)).toBe("1.234");
    expect(numberFmt("en").format(1234)).toBe("1,234");
  });

  it("ratings keep one decimal", () => {
    expect(ratingFmt("pt").format(4.5)).toBe("4,5");
    expect(ratingFmt("en").format(4)).toBe("4.0");
  });
});

describe("formatDuration", () => {
  it("minutos, horas redondas e horas com minutos de dois dígitos", () => {
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(120)).toBe("2 h");
    expect(formatDuration(545)).toBe("9 h 05");
  });

  it("estimativa leva o ~ na frente", () => {
    expect(formatDuration(45, { estimate: true })).toBe("~45 min");
    expect(formatDuration(120, { estimate: true })).toBe("~2 h");
    expect(formatDuration(65, { estimate: true })).toBe("~1 h 05");
  });

  it("arredonda antes de separar as horas: nunca 60 min nem 1 h 60", () => {
    expect(formatDuration(59.7)).toBe("1 h");
    expect(formatDuration(119.6)).toBe("2 h");
    expect(formatDuration(59.4)).toBe("59 min");
  });
});

const NOW = new Date("2026-12-14T12:00:00Z");

describe("formatDate", () => {
  it("dia e mês como gente fala, sem ponto", () => {
    expect(formatDate("2026-12-03", "pt", NOW)).toBe("3 dez");
    expect(formatDate("2026-12-03", "en", NOW)).toBe("Dec 3");
  });

  it("o dia escrito é o dia mostrado, com ou sem hora junto", () => {
    expect(formatDate("2026-12-29", "pt", NOW)).toBe("29 dez");
    expect(formatDate("2026-12-29T00:00:00.000Z", "pt", NOW)).toBe("29 dez");
    expect(formatDate("2026-12-29T23:59:00.000Z", "en", NOW)).toBe("Dec 29");
  });

  it("o ano só aparece fora deste e do próximo", () => {
    expect(formatDate("2027-01-15", "pt", NOW)).toBe("15 jan");
    expect(formatDate("2025-12-03", "pt", NOW)).toBe("3 dez 2025");
    expect(formatDate("2028-01-15", "en", NOW)).toBe("Jan 15, 2028");
  });

  it("o que não é data não vira data", () => {
    for (const raw of ["", "novembro", "2026-02-30", "2026-13-01"]) expect(formatDate(raw, "pt", NOW)).toBeUndefined();
  });
});

describe("formatDateRange", () => {
  it("virada do ano, sem o ano", () => {
    expect(formatDateRange("2026-12-29", "2027-01-15", "pt", NOW)).toBe("29 dez a 15 jan");
    expect(formatDateRange("2026-12-29", "2027-01-15", "en", NOW)).toBe("Dec 29 to Jan 15");
  });

  it("no mesmo mês, o mês aparece uma vez; no mesmo dia, uma data só", () => {
    expect(formatDateRange("2026-11-10", "2026-11-15", "pt", NOW)).toBe("10 a 15 nov");
    expect(formatDateRange("2026-11-10", "2026-11-15", "en", NOW)).toBe("Nov 10 to 15");
    expect(formatDateRange("2026-11-10", "2026-11-10", "pt", NOW)).toBe("10 nov");
  });

  it("uma ponta fora deste ano e do próximo põe o ano nas duas", () => {
    expect(formatDateRange("2027-12-29", "2028-01-15", "pt", NOW)).toBe("29 dez 2027 a 15 jan 2028");
    expect(formatDateRange("2027-12-29", "2028-01-15", "en", NOW)).toBe("Dec 29, 2027 to Jan 15, 2028");
    expect(formatDateRange("2029-11-10", "2029-11-15", "pt", NOW)).toBe("10 a 15 nov 2029");
    expect(formatDateRange("2029-11-10", "2029-11-15", "en", NOW)).toBe("Nov 10 to 15, 2029");
  });

  it("pontas ambíguas (um ano ou mais entre elas, ou invertidas) dizem o ano", () => {
    expect(formatDateRange("2026-11-10", "2027-11-15", "pt", NOW)).toBe("10 nov 2026 a 15 nov 2027");
    expect(formatDateRange("2026-11-15", "2026-11-10", "pt", NOW)).toBe("15 nov 2026 a 10 nov 2026");
  });

  it("ponta que não é data fica como foi escrita", () => {
    expect(formatDateRange("meio de maio", "2027-05-20", "pt", NOW)).toBe("meio de maio a 20 mai");
  });
});
