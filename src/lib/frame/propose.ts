import type { LanguageModel } from "ai";
import { destinationKind, type TravelerProfile } from "@/lib/profile";
import { travelTime } from "@/lib/sources/directions";
import { exampleDates } from "@/lib/sources/flights";
import { SearchBudget } from "@/lib/sources/serpapi";
import type { Stay } from "@/lib/sources/stays";
import { AREA_MAX_KM } from "@/lib/trip/areas";
import { buildBrief } from "@/lib/trip/brief";
import { currencyOf, orderRange } from "@/lib/trip/budget";
import { MAX_DAYS, monthFromProfile } from "@/lib/trip/build";
import { frameBudget } from "./budget";
import { addDays, baseIds, brDate, buildFlights, checkInDates, framePeople, LIMIT_NOTE, QUOTA_NOTE, runPlanner, searchStaysFor, toBase, toLeg } from "./build";
import { carAllowed, FrameError, maxBases } from "./rules";
import type { Leg, TripFrame } from "./schema";

/** Prazo de `proposeFrame`: acima dele, sai o que estiver pronto, com reservas (75 s para caber dentro de maxDuration 120 s do /api/chat). */
export const FRAME_DEADLINE_MS = 75_000;
/** Teto de buscas na SerpApi para propor um esqueleto. */
export const FRAME_SEARCH_LIMIT = 20;
/** Trechos terrestres entre bases que ganham tempo de trajeto do Google. */
const MAX_TRAVEL_TIMES = 3;
const DAY_MS = 86_400_000;

/** Dias pedidos (sem o teto): as datas valem mais que `when.days`; sem informação, 3. */
function requestedDays(profile: TravelerProfile): number {
  const w = profile.when;
  if (w?.startDate && w?.endDate) {
    const d = Math.round((Date.parse(w.endDate) - Date.parse(w.startDate)) / DAY_MS) + 1;
    if (d >= 1) return d;
  }
  return w?.days ?? 3;
}

/** Prompt da planejadora (também usado por `adjustFrame`, com o frame atual e o pedido no fim). */
export function framePrompt(o: {
  brief: string;
  profile: TravelerProfile;
  days: number;
  people: number;
  youngestChild?: number;
  currency: string;
}) {
  const dest = o.profile.destination!;
  const where = [dest.name, dest.admin1, dest.country].filter(Boolean).join(", ");
  const kind = destinationKind(dest);
  const nights = Math.max(1, o.days - 1);
  const origin = o.profile.origin ?? "a cidade de origem";
  const car = carAllowed(o.profile.driving)
    ? `- Carro: o viajante topa dirigir (${o.profile.driving}). Decida POR BASE se vale alugar, com o motivo em "car" (uma entrada por base).`
    : `- Carro: ninguém vai dirigir. Em "car", use: false em todas as bases; nenhum trecho de carro.`;
  const child =
    o.youngestChild !== undefined && o.youngestChild < 6
      ? `- Há criança menor de 6 anos: cada base com pelo menos 3 noites, a não ser numa parada de 1 noite justificada (ex.: Hakone) — diga o motivo em "why".`
      : "";
  return `Monte o esqueleto de uma viagem de ${o.days} dia(s) (${nights} ${nights === 1 ? "noite" : "noites"}) para ${where} (centro em ${dest.latitude}, ${dest.longitude}), saindo de ${origin}.

Dossiê do viajante:
${o.brief || "(sem detalhes além do destino)"}

Regras das bases (cidades onde o viajante dorme):
- A soma das noites de todas as bases é exatamente ${nights} noites (dias − 1).
- Ritmo tranquilo (slow): cada base com pelo menos 2 noites. Ritmo do viajante: ${o.profile.pacing ?? "balanced"}.
${child ? `${child}\n` : ""}- Passeio de um dia sai de uma base e vai em "dayTrips"; ele não cria base nova.
- No máximo ${maxBases(o.days)} ${maxBases(o.days) === 1 ? "base" : "bases"}.
- Bases a menos de ${AREA_MAX_KM[kind]} km do centro do destino, com coordenadas reais da cidade.
- anchors: 2 a 4 atrações-âncora de cada base. areas: 2 ou 3 bairros REAIS para se hospedar em cada base, o melhor primeiro, com coordenadas e o motivo.
${car}
- Trechos ("legs") em ordem: origem → base 1 → … → última base → origem. Diga o meio (flight, train, bus, car, ferry) e o motivo.
- iata: códigos IATA dos aeroportos (3 letras maiúsculas; vários separados por vírgula, ex.: NRT,HND) de ${origin} e do destino.

Estimativas na moeda ${o.currency}, em faixa: voo de ida e volta por pessoa (flightPerPerson), diária de hospedagem para o grupo todo (${o.people} ${o.people === 1 ? "pessoa" : "pessoas"}) no estilo do perfil (nightly), comida por dia por pessoa, transporte local por dia por pessoa, carro por dia, e o custo por pessoa de cada trecho (0–0 nos voos de ida e volta).
Textos em português do Brasil, curtos, explicando por que encaixa NESTE viajante. Nada de notas nem horários.`;
}

/** O esqueleto da viagem: a planejadora propõe, o código confere e busca voo, trechos e hospedagem. */
export async function proposeFrame(opts: {
  profile: TravelerProfile;
  userTexts: string[];
  model: LanguageModel;
  fetchImpl?: typeof fetch;
  now?: Date;
  budget?: SearchBudget;
  /** Prazo total (padrão FRAME_DEADLINE_MS). */
  deadlineMs?: number;
  /** Só para testes: onde fica o cache e o contador local da SerpApi. */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: a planejadora e as buscas param. */
  signal?: AbortSignal;
}): Promise<TripFrame> {
  const { profile, model, fetchImpl, now = new Date(), cacheDir, usageFile, signal } = opts;
  const budget = opts.budget ?? new SearchBudget(FRAME_SEARCH_LIMIT);
  const deadline = Date.now() + (opts.deadlineMs ?? FRAME_DEADLINE_MS);

  const dest = profile.destination;
  // o funil (missingForFrame) fica com a ferramenta; aqui só o indispensável
  if (!dest) throw new FrameError("Falta no perfil: o destino.");

  const asked = requestedDays(profile);
  const days = Math.min(asked, MAX_DAYS);
  const people = framePeople(profile);
  const youngestChild = people.childrenAges.length ? Math.min(...people.childrenAges) : undefined;
  const currency = currencyOf(profile);
  const kind = destinationKind(dest);

  // 1. planejadora; a conferência recusa → 1 nova tentativa com o erro no prompt
  const prompt = framePrompt({ brief: buildBrief(profile, opts.userTexts), profile, days, people: people.adults + people.children, youngestChild, currency });
  const fixCtx = { days, destination: dest, kind, pacing: profile.pacing, youngestChild, driving: profile.driving, origin: profile.origin };
  const { plan, warnings } = await runPlanner({ model, prompt, fixCtx, deadline, signal });
  const estimates = {
    flightPerPerson: orderRange(plan.estimates.flightPerPerson),
    nightly: orderRange(plan.estimates.nightly),
    foodPerDayPerPerson: orderRange(plan.estimates.foodPerDayPerPerson),
    localTransportPerDayPerPerson: orderRange(plan.estimates.localTransportPerDayPerPerson),
    carPerDay: orderRange(plan.estimates.carPerDay),
  };

  // 2. datas: as do perfil, ou de exemplo no mês
  let start = profile.when?.startDate;
  let end: string;
  const example = !start;
  if (start) {
    const last = addDays(start, days - 1);
    end = profile.when?.endDate && profile.when.endDate <= last ? profile.when.endDate : last;
  } else {
    const month = monthFromProfile(profile) ?? ((now.getUTCMonth() + 1) % 12) + 1;
    ({ start, end } = exampleDates(month, days, now));
  }

  const serpCtx = { budget, fetchImpl, cacheDir, usageFile, signal };
  const byName = new Map(plan.bases.map((b) => [b.name, b]));

  // 3. em paralelo: o voo e os trechos terrestres entre bases (até 3, sem tomar as buscas do voo e do bairro 0 de cada base)
  const ground = plan.legs.filter((l) => byName.has(l.from) && byName.has(l.to) && (l.mode === "train" || l.mode === "bus" || l.mode === "car"));
  const travelSlots = Math.min(MAX_TRAVEL_TIMES, Math.max(0, budget.remaining - 1 - plan.bases.length));
  const timed = new Set(ground.slice(0, travelSlots));
  const [flights, legs] = await Promise.all([
    buildFlights({ iata: plan.iata, start, end, people, currency, fallbackPerPerson: estimates.flightPerPerson }, serpCtx),
    Promise.all(
      plan.legs.map(async (l): Promise<Leg> => {
        if (!timed.has(l)) return toLeg(l);
        const t = await travelTime(byName.get(l.from)!, byName.get(l.to)!, l.mode === "car" ? "car" : "transit", serpCtx);
        return toLeg(l, t.durationMin);
      }),
    ),
  ]);

  // 4. hospedagem, em sequência: o bairro 0 de cada base; depois os outros, enquanto houver tempo
  const ids = baseIds(plan.bases.map((b) => b.name));
  const checkIns = checkInDates(start, plan.bases.map((b) => b.nights));
  const order = [
    ...plan.bases.map((_, bi) => [bi, 0] as const),
    ...plan.bases.flatMap((b, bi) => b.areas.slice(1).map((_, k) => [bi, k + 1] as const)),
  ];
  const found = await searchStaysFor(
    order.map(([bi, ai]) => ({ city: plan.bases[bi].name, area: plan.bases[bi].areas[ai], checkIn: checkIns[bi], nights: plan.bases[bi].nights })),
    { people, type: profile.lodging?.type ?? "hotel", breakfast: profile.lodging?.breakfast, currency, targetNightly: estimates.nightly, deadline, serp: serpCtx },
  );
  const stays: Stay[][][] = plan.bases.map((b) => b.areas.map(() => []));
  order.forEach(([bi, ai], i) => (stays[bi][ai] = found.stays[i] ?? []));
  // flights.note só existe quando a cota da SerpApi acabou
  const quotaHit = !!flights.note || found.quotaHit;

  const bases = plan.bases.map((b, bi) => toBase(b, ids[bi], stays[bi]));

  // 5. notas: avisos da conferência, datas de exemplo, cota (uma vez), teto de dias
  const notes = [...warnings];
  if (example) notes.push(`Datas de exemplo (${brDate(start)} a ${brDate(end)}): os preços mudam quando você fixar as datas.`);
  if (quotaHit) notes.push(QUOTA_NOTE);
  else if (found.limitHit) notes.push(LIMIT_NOTE);
  if (found.skipped.length) notes.push(`Faltou tempo para buscar hospedagem em: ${found.skipped.join(", ")}.`);
  if (asked > MAX_DAYS) notes.push(`A viagem tem ${asked} dias; planejo até 14 dias.`);

  const frame: TripFrame = {
    version: 1,
    status: "draft",
    currency,
    people,
    dates: { start, end, example },
    iata: plan.iata,
    bases,
    legs,
    flights,
    car: { perBase: Object.fromEntries(plan.car.map((c, i) => [ids[i], { use: c.use, why: c.why }])) },
    estimates: {
      foodPerDayPerPerson: estimates.foodPerDayPerPerson,
      localTransportPerDayPerPerson: estimates.localTransportPerDayPerPerson,
      carPerDay: estimates.carPerDay,
      nightly: estimates.nightly,
    },
    budget: { lines: [], total: { low: 0, high: 0 } },
    notes,
  };
  frame.budget = frameBudget(frame, profile);
  return frame;
}
