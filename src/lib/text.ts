/** Tira os acentos e mantém o resto: maiúsculas, espaços e hífens ficam como estão. */
export const stripAccents = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Nome comparável: sem acento, sem maiúsculas, sem espaço nas pontas. */
export const fold = (s: string): string => stripAccents(s).trim().toLowerCase();

/** O mesmo nome, ignorando acento, maiúsculas e espaço nas pontas. */
export const same = (a: string, b: string): boolean => fold(a) === fold(b);
