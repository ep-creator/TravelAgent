/** Notas de margem: o que cada ferramenta fez, numa frase, para o viajante ver de onde veio cada dado. */

import { placeLabel } from "@/lib/profile-rows";
import { localizeError } from "@/lib/i18n/api";
import type { Locale } from "@/lib/i18n/locale";

export const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export const MONTH_NAMES_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** O nome do mês (1–12) no idioma pedido. */
export const monthName = (month: number, locale: Locale = "pt") => (locale === "en" ? MONTH_NAMES_EN : MONTH_NAMES)[month - 1];

type Any = Record<string, unknown>;

const TEXT = {
  pt: {
    mapDown: "Não consegui consultar o mapa agora.",
    notFound: "Não achei esse lugar no mapa.",
    located: (place: string) => `Localizei ${place} no mapa.`,
    climateDown: "Não consegui consultar o clima agora.",
    climate: (month: string, years: string, high: number, low: number, rainy: number) =>
      `Clima típico de ${month} (${years}): máximas perto de ${high} °C e mínimas de ${low} °C; chove em ${rainy} de cada 10 dias.`,
    placesError: (e: string) => `Não consegui buscar lugares: ${e}`,
    placesDown: "Não consegui buscar lugares agora.",
    noPlaces: "Não encontrei lugares desse tipo por perto.",
    marked: (n: number) => `Marquei ${n} ${n === 1 ? "lugar real" : "lugares reais"} no mapa (OpenStreetMap).`,
    ideas: "Ideias de destino pensadas com o modelo mais forte.",
    ideasDown: "Não consegui pensar em destinos agora.",
  },
  en: {
    mapDown: "Couldn't check the map right now.",
    notFound: "Couldn't find that place on the map.",
    located: (place: string) => `Found ${place} on the map.`,
    climateDown: "Couldn't check the weather right now.",
    climate: (month: string, years: string, high: number, low: number, rainy: number) =>
      `Typical ${month} weather (${years}): highs around ${high} °C and lows of ${low} °C; it rains ${rainy} days out of 10.`,
    placesError: (e: string) => `Couldn't search for places: ${e}`,
    placesDown: "Couldn't search for places right now.",
    noPlaces: "Found no places like that nearby.",
    marked: (n: number) => `Marked ${n} real ${n === 1 ? "place" : "places"} on the map (OpenStreetMap).`,
    ideas: "Destination ideas from the stronger model.",
    ideasDown: "Couldn't come up with destinations right now.",
  },
} satisfies Record<Locale, unknown>;

export function toolNote(tool: string, output: unknown, locale: Locale = "pt"): string | null {
  const T = TEXT[locale];
  const o = (output ?? {}) as Any;
  switch (tool) {
    case "geocode": {
      const c = (o.candidates as Any[] | undefined)?.[0];
      if (!o.ok) return T.mapDown;
      if (!c) return T.notFound;
      return T.located(placeLabel(c as { name: string; admin1?: string; country?: string }));
    }
    case "getClimate": {
      if (!o.ok) return T.climateDown;
      const years = o.years as number[];
      const rainy = Math.round((o.rainyDayShare as number) * 10);
      return T.climate(monthName(o.month as number, locale), `${years[0]}–${years.at(-1)}`, Math.round(o.avgHighC as number), Math.round(o.avgLowC as number), rainy);
    }
    case "searchPlaces": {
      if (!o.ok) return typeof o.error === "string" && o.error ? T.placesError(localizeError(o.error, locale)) : T.placesDown;
      const n = (o.places as unknown[]).length;
      if (!n) return T.noPlaces;
      return T.marked(n);
    }
    case "suggestDestinations":
      return o.ok ? T.ideas : T.ideasDown;
    default:
      return null;
  }
}
