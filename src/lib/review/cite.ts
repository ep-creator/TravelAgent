import { isRedirectUrl, type Source } from "./sources";

/** Teto de fontes da pesquisa repassadas ao passo 2 (a busca costuma trazer 40 e poucas). */
export const MAX_SOURCES = 50;

/** Teto de cada URL e do título de cada fonte. */
export const MAX_URL = 500;
export const MAX_SOURCE_TITLE = 200;

export const isHttp = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

/** URLs http(s) citadas no texto das notas (o modelo da pesquisa escreve a fonte junto da nota). */
function urlsIn(text: string): string[] {
  return (text.match(/https?:\/\/[^\s<>"'()\]]+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")).filter(isHttp);
}

/** Domínio de um título de fonte da busca (o Gemini põe o site como título: "kunsthaus.ch"); senão, "". */
function domainOf(title: string): string {
  const d = title.trim().toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : "";
}

/** Site de uma URL das notas, sem "www."; URL com usuário/senha (`user@host`, que engana o olho) não conta: "". */
const hostOf = (url: string) => {
  try {
    const u = new URL(url);
    if (u.username || u.password) return "";
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * As fontes que o passo 2 pode citar. As da busca são links temporários (grounding-api-redirect) com o site como
 * título; a URL legível que as notas citam, do mesmo site, vale mais e entra no lugar (`readable`: redirect → legível).
 * Sem fontes da busca, as URLs das notas servem de reserva (não listadas).
 */
export function reviewSources(grounding: Source[], notes: string): { listed: Source[]; allowed: Set<string>; readable: Map<string, string> } {
  // URL com usuário/senha não serve nem de reserva (hostOf devolve "")
  const noteUrls = [...new Set(urlsIn(notes).filter((u) => u.length <= MAX_URL && hostOf(u) !== "" && !isRedirectUrl(u)))];
  if (!grounding.length) return { listed: [], allowed: new Set(noteUrls), readable: new Map() };
  const listed: Source[] = [];
  const seen = new Set<string>();
  const readable = new Map<string, string>();
  const add = (s: Source) => {
    // link temporário da busca que não achou par legível nas notas: não é listado
    if (isRedirectUrl(s.url) || seen.has(s.url) || listed.length >= MAX_SOURCES) return;
    seen.add(s.url);
    listed.push(s);
  };
  for (const s of grounding) {
    const d = domainOf(s.title);
    const same = d ? noteUrls.filter((u) => {
      const h = hostOf(u);
      return h !== "" && (h === d || h.endsWith(`.${d}`));
    }) : [];
    if (!same.length) {
      add(s);
      continue;
    }
    readable.set(s.url, same[0]);
    for (const u of same) add({ url: u, title: s.title });
  }
  return { listed, allowed: new Set([...listed.map((s) => s.url), ...readable.keys()]), readable };
}
