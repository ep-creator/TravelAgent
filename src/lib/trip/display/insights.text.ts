import type { Locale } from "@/lib/i18n/locale";

/** O que a pessoa lê em cada dica do dia. O português e o inglês recebem os mesmos dados (mude os dois juntos). */
export type InsightText = { title: string; detail: string; actionLabel: string; refinePrompt: string };

type InsightTexts = {
  longHop: (from: string, to: string, walkMin: number) => InsightText;
  thinDay: (dayN: number, hasStop: boolean) => InsightText;
  /** Passou do limite de horas em visitas. */
  heavyHours: (hours: number) => InsightText;
  /** Passeios demais para um ritmo tranquilo. */
  heavyCount: (count: number) => InsightText;
  rainRisk: (pct: number) => InsightText;
  noDinner: () => InsightText;
};

const HEAVY_PT = {
  title: "Dia intenso demais",
  actionLabel: "Deixar mais leve",
  refinePrompt: "Deixe este dia com um ritmo mais leve, mantendo apenas as 2 paradas principais e um período de respiro.",
};

const HEAVY_EN = {
  title: "Day too packed",
  actionLabel: "Make it lighter",
  refinePrompt: "Give this day a lighter pace, keeping only the 2 main stops and some breathing room.",
};

export const INSIGHTS_TEXT = {
  pt: {
    longHop: (from, to, walkMin) => ({
      title: "Deslocamento longo no dia",
      detail: `Entre ${from} e ${to} dá ~${walkMin} min a pé — vale reagrupar por bairro.`,
      actionLabel: "Reorganizar rota",
      refinePrompt: `Reorganize as paradas deste dia para reduzir o deslocamento longo entre ${from} e ${to}, mantendo tudo no mesmo bairro ou região.`,
    }),
    thinDay: (dayN, hasStop) => ({
      title: "Dia pouco detalhado",
      detail: hasStop
        ? "Este dia tem apenas 1 parada no mapa e nenhuma dica prática de horário ou ingresso."
        : "Este dia ainda não tem paradas fixadas no mapa nem dicas práticas.",
      actionLabel: "Detalhar com IA",
      refinePrompt: `Enriqueça o Dia ${dayN} com 2 a 3 paradas reais na mesma região (usando lugares reais do destino), dicas práticas de horário/ingresso e sugestões de almoço e jantar por perto.`,
    }),
    heavyHours: (hours) => ({
      ...HEAVY_PT,
      detail: `Mais de ${hours} h previstas em visitas — deixar um respiro deixa o dia melhor.`,
    }),
    heavyCount: (count) => ({ ...HEAVY_PT, detail: `${count} passeios no mesmo dia pode cansar para um ritmo tranquilo.` }),
    rainRisk: (pct) => ({
      title: "Dia todo ao ar livre",
      detail: `Nesta época costuma chover em ~${pct}% dos dias — vale ter uma opção coberta.`,
      actionLabel: "Plano para chuva",
      refinePrompt: "Inclua ao menos uma alternativa coberta (museu, mercado ou galeria) para o caso de chuva neste dia.",
    }),
    noDinner: () => ({
      title: "Noite sem sugestão de jantar",
      detail: "Ainda não há onde jantar perto das últimas paradas do dia.",
      actionLabel: "Sugerir jantar",
      refinePrompt: "Acrescente uma boa sugestão de jantar real na mesma região da última parada do dia.",
    }),
  },
  en: {
    longHop: (from, to, walkMin) => ({
      title: "Long hop in the day",
      detail: `Between ${from} and ${to} it's ~${walkMin} min on foot; worth regrouping by neighborhood.`,
      actionLabel: "Reorganize route",
      refinePrompt: `Reorganize this day's stops to cut the long hop between ${from} and ${to}, keeping everything in the same neighborhood or area.`,
    }),
    thinDay: (dayN, hasStop) => ({
      title: "Day light on details",
      detail: hasStop
        ? "This day has only 1 stop on the map and no practical tip on timing or tickets."
        : "This day has no stops on the map or practical tips yet.",
      actionLabel: "Fill in with AI",
      refinePrompt: `Enrich Day ${dayN} with 2 to 3 real stops in the same area (using real places at the destination), practical tips on timing/tickets and nearby lunch and dinner suggestions.`,
    }),
    heavyHours: (hours) => ({
      ...HEAVY_EN,
      detail: `Over ${hours} h of visits planned; leaving some breathing room makes the day better.`,
    }),
    heavyCount: (count) => ({ ...HEAVY_EN, detail: `${count} outings in one day can be tiring at a slow pace.` }),
    rainRisk: (pct) => ({
      title: "All-outdoor day",
      detail: `It usually rains on ~${pct}% of days this time of year; worth having an indoor option.`,
      actionLabel: "Rainy-day plan",
      refinePrompt: "Add at least one indoor alternative (museum, market or gallery) in case of rain on this day.",
    }),
    noDinner: () => ({
      title: "Evening with no dinner suggestion",
      detail: "There's no place to have dinner near the day's last stops yet.",
      actionLabel: "Suggest dinner",
      refinePrompt: "Add a good real dinner suggestion in the same area as the day's last stop.",
    }),
  },
} satisfies Record<Locale, InsightTexts>;
