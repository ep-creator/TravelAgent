import type { TravelerProfile } from "@/lib/profile";
import type { FlightOption } from "@/lib/sources/flights";
import type { Source } from "@/lib/sources/serpapi";
import { formatRange } from "@/lib/trip/budget";
import { brDate } from "./build";
import { frameBudget, frameDays } from "./budget";
import { flightFacts } from "./client";
import type { TripFrame } from "./schema";

/** Teto do resumo que vai ao modelo a cada ferramenta do esqueleto. */
export const FRAME_SUMMARY_MAX = 1200;
/** Linhas de base no resumo; as outras viram "+N bases". */
const MAX_BASE_LINES = 6;
/** Teto de cada linha de base, para o total sempre caber. */
const MAX_BASE_LINE = 130;
const clip = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`);

const TAG: Record<Source, string> = { google: "[google]", estimate: "[estimativa]", osm: "[estimativa]" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Escalas do voo do Google; o estimado só diz que o preço é estimativa (os mesmos termos do cartão). */
const flightText = (o: FlightOption) => {
  const f = flightFacts(o);
  return f.estimate ? f.text : f.stops;
};
const MODE: Record<TripFrame["legs"][number]["mode"], string> = { flight: "avião", train: "trem", bus: "ônibus", car: "carro", ferry: "balsa" };

/**
 * O esqueleto em poucas linhas, para o modelo (a conversa e a planejadora): status, uma linha por base
 * com bairro e hospedagem (até 6), voo escolhido, total e orçamento, que sempre aparecem; depois
 * trechos e notas, só no que couber em FRAME_SUMMARY_MAX.
 */
export function frameSummary(frame: TripFrame, profile: TravelerProfile): string {
  const cur = frame.currency;
  const status = frame.status === "approved" ? "aprovado (approved)" : "rascunho (draft)";
  const example = frame.dates.example ? ", datas de exemplo" : "";

  const bases = frame.bases.slice(0, MAX_BASE_LINES).map((b) => {
    const area = b.areas[b.chosenArea];
    const stay = b.chosenStay === null ? undefined : area?.stays[b.chosenStay];
    const where = area ? `bairro ${area.name}` : "sem bairro";
    // sem estadia com preço, vale a diária estimada (a mesma que entra no orçamento)
    const lodging = stay?.nightly
      ? `${stay.name} ${formatRange(stay.nightly, cur)}/noite ${TAG[stay.source]}`
      : `${stay ? `${stay.name}, ` : ""}hospedagem ${formatRange(frame.estimates.nightly, cur)}/noite ${TAG.estimate}`;
    const car = frame.car.perBase[b.id]?.use ? ", com carro" : "";
    return clip(`- ${b.name} (${plural(b.nights, "noite", "noites")}) — ${where}, ${lodging}${car}`, MAX_BASE_LINE);
  });
  const hidden = frame.bases.length - bases.length;
  if (hidden > 0) bases.push(`+${plural(hidden, "base", "bases")}: ${clip(frame.bases.slice(MAX_BASE_LINES).map((b) => b.name).join(", "), MAX_BASE_LINE)}`);

  const flight = frame.flights.options[frame.flights.chosen] ?? frame.flights.options[0];
  const flightLine = flight
    ? `Voo escolhido: ${flight.label}, ${formatRange(flight.price, cur)} (grupo), ${flightText(flight)} ${TAG[flight.source]}.`
    : "Voo: nenhuma opção encontrada; fica fora do total.";

  const budget = frameBudget(frame, profile);
  const totalTag = budget.lines.every((l) => l.source === "google") ? TAG.google : TAG.estimate;
  const vs = budget.vsBudget;
  const vsText = !vs
    ? ""
    : vs.status === "over"
      ? ` Acima do orçamento em ${formatRange(vs.diff, cur)}.`
      : vs.status === "under"
        ? ` Abaixo do orçamento, sobram ${formatRange(vs.diff, cur)}.`
        : " Dentro do orçamento.";
  const partial = budget.missing?.length ? " parcial (sem o voo)" : "";

  const legs = frame.legs.map((l) => `${l.from} → ${l.to} (${MODE[l.mode]}${l.costPerPerson ? `, ${formatRange(l.costPerPerson, cur)} por pessoa` : ""})`);

  // bairros com índice (o escolhido com *), para a agente escolher por índice ou nome; é a primeira coisa a sair no aperto
  const withAreas = frame.bases.slice(0, MAX_BASE_LINES).flatMap((b, i) => [
    bases[i],
    clip(`  bairros: ${b.areas.map((a, ai) => `${ai} ${a.name}${ai === b.chosenArea ? "*" : ""}`).join(", ")}`, MAX_BASE_LINE),
  ]);
  if (hidden > 0) withAreas.push(bases.at(-1)!);

  // alternativas de hospedagem no bairro escolhido (quando há > 1); saem antes dos bairros se faltar espaço
  const withAreasAndStays = frame.bases.slice(0, MAX_BASE_LINES).flatMap((b, i) => {
    const area = b.areas[b.chosenArea];
    const stayList =
      area && area.stays.length > 1
        ? clip(
            `  estadias: ${area.stays
              .map((st, si) => {
                const chosen = si === b.chosenStay ? "*" : "";
                const price = st.nightly ? ` ${formatRange(st.nightly, cur)}` : "";
                const bf = st.breakfast ? " (café)" : "";
                return `${si} ${st.name}${chosen}${price}${bf}`;
              })
              .join(", ")}`,
            MAX_BASE_LINE,
          )
        : null;
    return [
      bases[i],
      clip(`  bairros: ${b.areas.map((a, ai) => `${ai} ${a.name}${ai === b.chosenArea ? "*" : ""}`).join(", ")}`, MAX_BASE_LINE),
      ...(stayList ? [stayList] : []),
    ];
  });
  if (hidden > 0) withAreasAndStays.push(bases.at(-1)!);

  const core = (lines: string[]) =>
    [
      `Esqueleto v${frame.version}, ${status}: ${brDate(frame.dates.start)} a ${brDate(frame.dates.end)} (${frameDays(frame)} dias${example}).`,
      "Bases:",
      ...lines,
      flightLine,
      `Total${partial}: ${formatRange(budget.total, cur)} ${totalTag}.${vsText}`,
    ].join("\n");
  const extras = [`Trechos: ${legs.join("; ")}.`, ...(frame.notes.length ? [`Notas: ${frame.notes.join(" ")}`] : [])];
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
