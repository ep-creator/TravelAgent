import type { InferUITools, UIDataTypes, UIMessage } from "ai";
import type { AgentTools } from "@/lib/agent/tools";
import { emptyProfile, type TravelerProfile } from "@/lib/profile";
import type { Source } from "@/lib/sources/serpapi";
import type { Base, StayArea, TripFrame } from "./schema";
import type { FlightOption } from "@/lib/sources/flights";
import type { Stay } from "@/lib/sources/stays";
import { formatDate, formatDuration } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";

export type AgentUIMessage = UIMessage<never, UIDataTypes, InferUITools<AgentTools>>;

const FRAME_TOOLS = new Set(["tool-proposeFrame", "tool-adjustFrame", "tool-approveFrame"]);

/** Percorre as partes da conversa do fim para o começo; devolve o primeiro valor definido. */
function lastOf<T>(messages: AgentUIMessage[], pick: (part: AgentUIMessage["parts"][number]) => T | undefined): T | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts;
    for (let j = parts.length - 1; j >= 0; j--) {
      const v = pick(parts[j]);
      if (v !== undefined) return v;
    }
  }
  return undefined;
}

/** Um updateTravelerProfile que descartou o esqueleto (o perfil mudou). */
const isReset = (part: AgentUIMessage["parts"][number]) =>
  part.type === "tool-updateTravelerProfile" && part.state === "output-available" && "frameReset" in part.output && part.output.frameReset === true;

/** Marca "sem esqueleto" em `lastOf`: o reset para a busca. */
const NONE = Symbol("sem esqueleto");

/**
 * O esqueleto corrente: o último `output.frame` com `ok: true` entre propor, ajustar e aprovar.
 * Um `frameReset` posterior (o perfil mudou) vale como "sem esqueleto"; um proposeFrame depois dele volta a valer.
 * Sem nenhum dos dois na conversa, vale `fallback` (o esqueleto guardado na viagem).
 */
export function latestFrame(messages: AgentUIMessage[], fallback: TripFrame | null = null): TripFrame | null {
  const found = lastOf<TripFrame | typeof NONE>(messages, (part) => {
    if (isReset(part)) return NONE;
    if (!FRAME_TOOLS.has(part.type) || !("state" in part) || part.state !== "output-available") return undefined;
    const out = part.output as { ok?: boolean; frame?: TripFrame };
    return out.ok && out.frame ? out.frame : undefined;
  });
  if (found === undefined) return fallback;
  return found === NONE ? null : found;
}

/** O id da última chamada de proposeFrame/adjustFrame que deu certo (só o cartão dela fica aberto); nenhum depois de um reset. */
export function activeFrameCard(messages: AgentUIMessage[]): string | undefined {
  const found = lastOf<string | typeof NONE>(messages, (p) => {
    if (isReset(p)) return NONE;
    if ((p.type === "tool-proposeFrame" || p.type === "tool-adjustFrame") && p.state === "output-available" && p.output.ok) return p.toolCallId;
    return undefined;
  });
  return found === NONE ? undefined : found;
}

/**
 * O perfil mais recente: o último resultado de updateTravelerProfile, ou o perfil que um
 * adjustFrame bem-sucedido devolveu (troca do tipo de hospedagem), o que vier depois.
 * Sem nenhum na conversa, vale `fallback` (o perfil guardado na viagem).
 */
export function latestProfile(messages: AgentUIMessage[], fallback: TravelerProfile = emptyProfile()): TravelerProfile {
  return (
    lastOf(messages, (part) => {
      if (part.type === "tool-updateTravelerProfile" && part.state === "output-available") return part.output.profile;
      if (part.type === "tool-adjustFrame" && part.state === "output-available" && part.output.ok) return part.output.profile;
      return undefined;
    }) ?? fallback
  );
}

/**
 * A agente está montando (ou ajustando) o esqueleto agora? Olha só a última mensagem, e só se
 * for da agente: uma chamada interrompida por `stop()` numa mensagem antiga não prende o indicador.
 */
export function isFraming(messages: AgentUIMessage[]): boolean {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return false;
  return last.parts.some(
    (p) => (p.type === "tool-proposeFrame" || p.type === "tool-adjustFrame") && (p.state === "input-streaming" || p.state === "input-available"),
  );
}

/** Textos que os botões do cartão mandam como mensagem do viajante. */
export const frameMessages = {
  chooseStay: (base: Base, area: StayArea, stay: Stay) => `Escolho ${stay.name} (${area.name}) em ${base.name}.`,
  chooseArea: (base: Base, area: StayArea) => `Prefiro ficar em ${area.name}, em ${base.name}.`,
  chooseFlight: (label: "cheapest" | "best") => `Prefiro o voo ${label === "cheapest" ? "mais barato" : "melhor"}.`,
  approve: "Aprovo o esqueleto.",
  cheaper: "Quero gastar menos.",
  fewerMoves: "Quero menos trocas de hotel.",
} as const;

const frameMessagesEn = {
  chooseStay: (base: Base, area: StayArea, stay: Stay) => `I'll take ${stay.name} (${area.name}) in ${base.name}.`,
  chooseArea: (base: Base, area: StayArea) => `I'd rather stay in ${area.name}, in ${base.name}.`,
  chooseFlight: (label: "cheapest" | "best") => `I'd rather take the ${label === "cheapest" ? "cheapest" : "best"} flight.`,
  approve: "I approve the trip outline.",
  cheaper: "I want to spend less.",
  fewerMoves: "I want fewer hotel changes.",
};

/** Os textos dos botões no idioma da conversa. */
export function frameMessagesFor(locale: Locale): { [K in keyof typeof frameMessages]: (typeof frameMessagesEn)[K] } {
  return locale === "en" ? frameMessagesEn : frameMessages;
}

export type FlightFacts =
  | { estimate: false; airlines: string; stops: string; duration: string }
  | { estimate: true; text: string };

/**
 * O que o cartão, a Logística e o resumo dizem de uma opção de voo. Do Google: companhia, escalas ("direto",
 * "1 escala", "2 escalas") e duração já escrita; 0 ou valor inválido é o Google não ter informado.
 * As companhias saem dos trechos: 0 escalas sem nenhuma companhia é o Google não ter mandado os trechos, não um voo direto.
 * Estimado: só "estimativa de preço" (as paradas e a duração seriam inventadas).
 */
export function flightFacts(o: FlightOption, locale: Locale = "pt"): FlightFacts {
  const en = locale === "en";
  if (o.source !== "google") return { estimate: true, text: en ? "price estimate" : "estimativa de preço" };
  const noSegments = o.stops === 0 && o.airlines.length === 0;
  return {
    estimate: false,
    airlines: o.airlines.join(", ") || (en ? "airline not given" : "companhia não informada"),
    stops: en
      ? noSegments ? "stops not given" : o.stops === 0 ? "nonstop" : `${o.stops} ${o.stops === 1 ? "stop" : "stops"}`
      : noSegments ? "escalas não informadas" : o.stops === 0 ? "direto" : `${o.stops} ${o.stops === 1 ? "escala" : "escalas"}`,
    duration: Number.isFinite(o.durationMin) && Math.round(o.durationMin) > 0
      ? formatDuration(o.durationMin)
      : en ? "duration not given" : "duração não informada",
  };
}

/** O link de uma opção de voo: o dela, senão o da busca. Sem nenhum, o cartão não mostra link. */
export function flightLink(option: FlightOption, flights: TripFrame["flights"]): string | undefined {
  return option.link ?? flights.searchUrl;
}

const codes = (iata: string) => iata.split(",").filter(Boolean).join(", ");

/**
 * Os aeroportos do voo, com a cidade junto do código: "Recife (REC)", "Tóquio (NRT, HND)". A cidade é a do trecho de
 * ida, e só quando ele é de avião; sem isso, só o código.
 */
export function airportLabels(frame: TripFrame): { from: string; to: string } {
  const outbound = frame.legs[0]?.mode === "flight" ? frame.legs[0] : undefined;
  const label = (city: string | undefined, iata: string) => (city && iata ? `${city} (${codes(iata)})` : city || codes(iata));
  return { from: label(outbound?.from, frame.iata.from), to: label(outbound?.to, frame.iata.to) };
}

/** A marca de origem de um número: "Google, 6 out", "Google" (sem data) ou "Estimativa". */
export function sourceMark(source: Source, fetchedAt?: string, locale: Locale = "pt", now?: Date): string {
  if (source !== "google") return locale === "en" ? "Estimate" : "Estimativa";
  const at = fetchedAt && formatDate(fetchedAt, locale, now);
  return at ? `Google, ${at}` : "Google";
}
