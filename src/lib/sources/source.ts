/** Origem de um número ou lugar. Sem dependências de servidor: pode ser importado no navegador. */
export const SOURCES = ["google", "estimate", "osm"] as const;
export type Source = (typeof SOURCES)[number];
