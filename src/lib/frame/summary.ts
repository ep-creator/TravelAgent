import type { TravelerProfile } from "@/lib/profile";
import type { FlightOption } from "@/lib/sources/flights";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import { dateLabel } from "./build";
import { frameBudget, frameDays } from "./budget";
import { flightFacts } from "./client";
import type { TripFrame } from "./schema";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";

/** Teto do resumo que vai ao modelo a cada ferramenta do esqueleto. */
export const FRAME_SUMMARY_MAX = 1200;
/** Linhas de base no resumo; as outras viram "+N bases". */
const MAX_BASE_LINES = 6;
/** Teto de cada linha de base, para o total sempre caber. */
const MAX_BASE_LINE = 130;
const clip = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** O vocabulário do resumo, no idioma do esqueleto (o português é o de sempre). */
const WORDS = {
  pt: {
    tag: { google: "[google]", estimate: "[estimativa]", osm: "[estimativa]" } as Record<Source, string>,
    mode: { flight: "avião", train: "trem", bus: "ônibus", car: "carro", ferry: "balsa" } as Record<TripFrame["legs"][number]["mode"], string>,
    approved: "aprovado (approved)",
    draft: "rascunho (draft)",
    example: ", datas de exemplo",
    area: (n: string) => `bairro ${n}`,
    noArea: "sem bairro",
    perNight: "noite",
    lodging: "hospedagem",
    withCar: ", com carro",
    night: ["noite", "noites"],
    base: ["base", "bases"],
    flight: (label: string, price: string, facts: string, tag: string) => `Voo escolhido: ${label}, ${price} (grupo), ${facts} ${tag}.`,
    noFlight: "Voo: nenhuma opção encontrada; fica fora do total.",
    over: (d: string) => ` Acima do orçamento em ${d}.`,
    under: (d: string) => ` Abaixo do orçamento, sobram ${d}.`,
    within: " Dentro do orçamento.",
    partial: " parcial (sem o voo)",
    perPerson: "por pessoa",
    areas: "bairros",
    stays: "estadias",
    breakfast: " (café)",
    head: (v: number, status: string, a: string, b: string, days: number, example: string) => `Esqueleto v${v}, ${status}: ${a} a ${b} (${days} dias${example}).`,
    bases: "Bases:",
    legs: "Trechos",
    notes: "Notas",
  },
  en: {
    tag: { google: "[google]", estimate: "[estimate]", osm: "[estimate]" } as Record<Source, string>,
    mode: { flight: "plane", train: "train", bus: "bus", car: "car", ferry: "ferry" } as Record<TripFrame["legs"][number]["mode"], string>,
    approved: "approved",
    draft: "draft",
    example: ", example dates",
    area: (n: string) => `neighborhood ${n}`,
    noArea: "no neighborhood",
    perNight: "night",
    lodging: "lodging",
    withCar: ", with a car",
    night: ["night", "nights"],
    base: ["base", "bases"],
    flight: (label: string, price: string, facts: string, tag: string) => `Chosen flight: ${label}, ${price} (group), ${facts} ${tag}.`,
    noFlight: "Flight: no option found; left out of the total.",
    over: (d: string) => ` Over budget by ${d}.`,
    under: (d: string) => ` Under budget, ${d} to spare.`,
    within: " Within budget.",
    partial: " partial (without the flight)",
    perPerson: "per person",
    areas: "neighborhoods",
    stays: "stays",
    breakfast: " (breakfast)",
    head: (v: number, status: string, a: string, b: string, days: number, example: string) => `Trip outline v${v}, ${status}: ${a} to ${b} (${days} days${example}).`,
    bases: "Bases:",
    legs: "Legs",
    notes: "Notes",
  },
} satisfies Record<Locale, unknown>;

/**
 * O esqueleto em poucas linhas, para o modelo (a conversa e a planejadora): status, uma linha por base
 * com bairro e hospedagem (até 6), voo escolhido, total e orçamento, que sempre aparecem; depois
 * trechos e notas, só no que couber em FRAME_SUMMARY_MAX.
 */
export function frameSummary(frame: TripFrame, profile: TravelerProfile): string {
  const locale = localeOrDefault(frame.lang);
  const W = WORDS[locale];
  const TAG = W.tag;
  const MODE = W.mode;
  const fmt = (r: Parameters<typeof formatRange>[0]) => formatRange(r, cur, locale);
  /** Escalas do voo do Google; o estimado só diz que o preço é estimativa (os mesmos termos do cartão). */
  const flightText = (o: FlightOption) => {
    const f = flightFacts(o, locale);
    return f.estimate ? f.text : f.stops;
  };
  const cur = frame.currency;
  const status = frame.status === "approved" ? W.approved : W.draft;
  const example = frame.dates.example ? W.example : "";

  const bases = frame.bases.slice(0, MAX_BASE_LINES).map((b) => {
    const area = b.areas[b.chosenArea];
    const stay = b.chosenStay === null ? undefined : area?.stays[b.chosenStay];
    const where = area ? W.area(area.name) : W.noArea;
    // sem estadia com preço, vale a diária estimada (a mesma que entra no orçamento)
    const lodging = stay?.nightly
      ? `${stay.name} ${fmt(stay.nightly)}/${W.perNight} ${TAG[stay.source]}`
      : `${stay ? `${stay.name}, ` : ""}${W.lodging} ${fmt(frame.estimates.nightly)}/${W.perNight} ${TAG.estimate}`;
    const car = frame.car.perBase[b.id]?.use ? W.withCar : "";
    return clip(`- ${b.name} (${plural(b.nights, W.night[0], W.night[1])}) — ${where}, ${lodging}${car}`, MAX_BASE_LINE);
  });
  const hidden = frame.bases.length - bases.length;
  if (hidden > 0) bases.push(`+${plural(hidden, W.base[0], W.base[1])}: ${clip(frame.bases.slice(MAX_BASE_LINES).map((b) => b.name).join(", "), MAX_BASE_LINE)}`);

  const flight = frame.flights.options[frame.flights.chosen] ?? frame.flights.options[0];
  const flightLine = flight
    ? W.flight(flight.label, fmt(flight.price), flightText(flight), TAG[flight.source])
    : W.noFlight;

  const budget = frameBudget(frame, profile);
  const totalTag = budget.lines.every((l) => l.source === "google") ? TAG.google : TAG.estimate;
  const vs = budget.vsBudget;
  const vsText = !vs
    ? ""
    : vs.status === "over"
      ? W.over(fmt(vs.diff))
      : vs.status === "under"
        ? W.under(fmt(vs.diff))
        : W.within;
  const partial = budget.missing?.length ? W.partial : "";

  const legs = frame.legs.map((l) => `${l.from} → ${l.to} (${MODE[l.mode]}${l.costPerPerson ? `, ${fmt(l.costPerPerson)} ${W.perPerson}` : ""})`);

  // bairros com índice (o escolhido com *), para a agente escolher por índice ou nome; é a primeira coisa a sair no aperto
  const withAreas = frame.bases.slice(0, MAX_BASE_LINES).flatMap((b, i) => [
    bases[i],
    clip(`  ${W.areas}: ${b.areas.map((a, ai) => `${ai} ${a.name}${ai === b.chosenArea ? "*" : ""}`).join(", ")}`, MAX_BASE_LINE),
  ]);
  if (hidden > 0) withAreas.push(bases.at(-1)!);

  // alternativas de hospedagem no bairro escolhido (quando há > 1); saem antes dos bairros se faltar espaço
  const withAreasAndStays = frame.bases.slice(0, MAX_BASE_LINES).flatMap((b, i) => {
    const area = b.areas[b.chosenArea];
    const stayList =
      area && area.stays.length > 1
        ? clip(
            `  ${W.stays}: ${area.stays
              .map((st, si) => {
                const chosen = si === b.chosenStay ? "*" : "";
                const price = st.nightly ? ` ${fmt(st.nightly)}` : "";
                const bf = st.breakfast ? W.breakfast : "";
                return `${si} ${st.name}${chosen}${price}${bf}`;
              })
              .join(", ")}`,
            MAX_BASE_LINE,
          )
        : null;
    return [
      bases[i],
      clip(`  ${W.areas}: ${b.areas.map((a, ai) => `${ai} ${a.name}${ai === b.chosenArea ? "*" : ""}`).join(", ")}`, MAX_BASE_LINE),
      ...(stayList ? [stayList] : []),
    ];
  });
  if (hidden > 0) withAreasAndStays.push(bases.at(-1)!);

  const core = (lines: string[]) =>
    [
      W.head(frame.version, status, dateLabel(frame.dates.start, locale), dateLabel(frame.dates.end, locale), frameDays(frame), example),
      W.bases,
      ...lines,
      flightLine,
      `Total${partial}: ${fmt(budget.total)} ${totalTag}.${vsText}`,
    ].join("\n");
  const extras = [`${W.legs}: ${legs.join("; ")}.`, ...(frame.notes.length ? [`${W.notes}: ${frame.notes.join(" ")}`] : [])];
  const fullWithStays = [core(withAreasAndStays), ...extras].join("\n");
  if (fullWithStays.length <= FRAME_SUMMARY_MAX) return fullWithStays;

  const full = [core(withAreas), ...extras].join("\n");
  if (full.length <= FRAME_SUMMARY_MAX) return full;

  // sem os bairros; trechos e notas entram no que sobrar, cortados se preciso
  let text = clip(core(bases), FRAME_SUMMARY_MAX);
  for (const extra of extras) {
    const room = FRAME_SUMMARY_MAX - text.length - 1;
    if (room < 20) break;
    text = `${text}\n${clip(extra, room)}`;
  }
  return text;
}
