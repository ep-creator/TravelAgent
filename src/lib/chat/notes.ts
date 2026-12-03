/** Notas de margem: o que cada ferramenta fez, numa frase, para o viajante ver de onde veio cada dado. */

import { placeLabel } from "@/lib/profile-rows";

export const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

type Any = Record<string, unknown>;

export function toolNote(tool: string, output: unknown): string | null {
  const o = (output ?? {}) as Any;
  switch (tool) {
    case "geocode": {
      const c = (o.candidates as Any[] | undefined)?.[0];
      if (!o.ok) return "Não consegui consultar o mapa agora.";
      if (!c) return "Não achei esse lugar no mapa.";
      return `Localizei ${placeLabel(c as { name: string; admin1?: string; country?: string })} no mapa.`;
    }
    case "getClimate": {
      if (!o.ok) return "Não consegui consultar o clima agora.";
      const years = o.years as number[];
      const rainy = Math.round((o.rainyDayShare as number) * 10);
      return `Clima típico de ${MONTH_NAMES[(o.month as number) - 1]} (${years[0]}–${years.at(-1)}): máximas perto de ${Math.round(o.avgHighC as number)} °C e mínimas de ${Math.round(o.avgLowC as number)} °C; chove em ${rainy} de cada 10 dias.`;
    }
    case "searchPlaces": {
      if (!o.ok) return typeof o.error === "string" && o.error ? `Não consegui buscar lugares: ${o.error}` : "Não consegui buscar lugares agora.";
      const n = (o.places as unknown[]).length;
      if (!n) return "Não encontrei lugares desse tipo por perto.";
      return `Marquei ${n} ${n === 1 ? "lugar real" : "lugares reais"} no mapa (OpenStreetMap).`;
    }
    case "suggestDestinations":
      return o.ok ? "Ideias de destino pensadas com o modelo mais forte." : "Não consegui pensar em destinos agora.";
    default:
      return null;
  }
}
