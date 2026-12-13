import { stripAccents } from "@/lib/text";

/** Nome comparável de lugar ou cidade: sem acento e sem maiúsculas (espaços ficam). */
export const norm = (s: string) => stripAccents(s.toLowerCase());
