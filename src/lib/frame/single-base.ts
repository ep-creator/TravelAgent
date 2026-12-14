import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { destinationKind, type TravelerProfile } from "@/lib/profile";
import { localeOrDefault } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";
import { SearchBudget } from "@/lib/sources/serpapi";
import { same } from "@/lib/text";
import { buildBrief } from "@/lib/trip/build/brief";
import { RangeSchema } from "@/lib/trip/schema";
import { parkingNeed } from "@/lib/trip/rules/traveler-rules";
import { ADJUST_SEARCH_LIMIT } from "./adjust";
import { adj, FrameChangeError } from "./adjust/context";
import { shiftNights } from "./adjust/nights";
import { frameBudget, frameDays } from "./budget";
import { checkInDates, FRAME_NOTES, freshId, PLANNER_MIN_MS, SEARCH_RESERVE_MS, searchStaysFor, toBase, toLeg } from "./build";
import { FRAME_DEADLINE_MS } from "./propose";
import { SINGLE_BASE_TEXT as TEXT } from "./single-base.text";
import { carAllowed, FrameError, fixFramePlan, maxBases, type FramePlan } from "./rules";
import type { Base, Leg, TripFrame } from "./schema";

/** Planejar UMA base (nova ou no lugar de outra) sem mexer nas demais: o que a planejadora devolve. */

const AreaSchema = z.object({
  name: z.string().min(1).describe("Nome real do bairro, como os moradores chamam"),
  latitude: z.number().describe("Latitude aproximada do coração do bairro"),
  longitude: z.number().describe("Longitude aproximada do coração do bairro"),
  why: z.string().describe("Por que se hospedar aqui, em 1 frase"),
});

const LegSchema = z.object({
  mode: z.enum(["flight", "train", "bus", "car", "ferry"]),
  why: z.string(),
  costPerPerson: RangeSchema.describe("Custo estimado por pessoa (0–0 nos voos de ida e volta)"),
});

export const SingleBaseSchema = z.object({
  name: z.string().min(1).describe("Cidade onde o viajante dorme"),
  latitude: z.number(),
  longitude: z.number(),
  why: z.string().describe("Por que esta base, em 1 ou 2 frases"),
  anchors: z.array(z.string()).min(1).max(4).describe("2 a 4 atrações-âncora desta base"),
  dayTrips: z.array(z.string()).describe("Passeios de um dia que saem desta base (podem ficar vazios)"),
  areas: z.array(AreaSchema).min(1).max(3).describe("2 ou 3 bairros para se hospedar, o melhor primeiro"),
  car: z.object({ use: z.boolean(), why: z.string() }),
  legIn: LegSchema,
  legOut: LegSchema,
});

type PlannedLeg = z.infer<typeof LegSchema>;


export type SingleBaseOptions = {
  frame: TripFrame;
  profile: TravelerProfile;
  userTexts: string[];
  name: string;
  nights: number;
  /** Posição da nova base. */
  at: number;
  /** true = substitui a base em `at` (mantém as noites dela). */
  replace?: boolean;
  model: LanguageModel;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  deadlineMs?: number;
  /** Só para testes: onde fica o cache e o contador local da SerpApi. */
  cacheDir?: string;
  usageFile?: string;
  /** Teto de buscas da hospedagem (padrão ADJUST_SEARCH_LIMIT); o motor passa um filho do teto do turno. */
  budget?: SearchBudget;
};

const zero = { low: 0, high: 0 };

/**
 * Planeja uma cidade só: a planejadora recebe o pedido de UMA base, a hospedagem é buscada só para ela e
 * só a base nova, seus dois trechos vizinhos, o carro dela e o orçamento mudam. O `status` do esqueleto fica como entrou.
 */
export async function planSingleBase(o: SingleBaseOptions): Promise<TripFrame> {
  const { frame, profile } = o;
  const locale = localeOrDefault(frame.lang);
  const T = TEXT[locale];
  const L = adj(frame);
  const replace = o.replace === true;
  const dest = profile.destination;
  if (!dest) throw new FrameChangeError(L.noDestination);

  const max = replace ? frame.bases.length - 1 : frame.bases.length;
  if (!Number.isInteger(o.at) || o.at < 0 || o.at > max) throw new FrameChangeError(T.badPosition(o.at, max));
  if (frame.bases.some((b) => same(b.name, o.name) || same(b.id, o.name))) throw new FrameChangeError(T.alreadyBase(o.name));

  // noites: trocar mantém as da base trocada; inserir tira das outras, de trás para frente, até 1
  const target = frameDays(frame) - 1;
  const oldNights = frame.bases.map((b) => b.nights);
  let nights: number[];
  if (replace) {
    nights = oldNights;
  } else {
    if (frame.bases.length + 1 > maxBases(target + 1)) throw new FrameChangeError(T.tooMany(maxBases(target + 1)));
    const maxNew = target - frame.bases.length;
    if (o.nights > maxNew) {
      const text = `${maxNew} ${maxNew === 1 ? L.night[0] : L.night[1]}`;
      throw new FrameChangeError(L.maxNights(o.name, text, target + 1));
    }
    nights = shiftNights([...oldNights.slice(0, o.at), o.nights, ...oldNights.slice(o.at)], o.at, o.nights, target);
  }
  const newNights = nights[o.at];

  const origin = frame.legs[0]?.from ?? profile.origin ?? (locale === "en" ? "Origin" : "Origem");
  const home = frame.legs.at(-1)?.to ?? origin;
  const prev = o.at === 0 ? origin : frame.bases[o.at - 1].name;
  const next = frame.bases[replace ? o.at + 1 : o.at]?.name ?? home;

  const driving = carAllowed(profile.driving);
  const prompt = T.prompt({
    name: o.name,
    nights: newNights,
    prev,
    next,
    currency: frame.currency,
    carRule: driving ? T.carYes(profile.driving ?? "if-worth") : T.carNo,
    brief: buildBrief(profile, o.userTexts, locale, frame),
  });

  const deadline = Date.now() + (o.deadlineMs ?? FRAME_DEADLINE_MS);
  // a planejadora não pode gastar o prazo todo: as buscas de hotel precisam dos últimos 15 s
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException(T.plannerTimeout, "TimeoutError")), Math.max(PLANNER_MIN_MS, deadline - SEARCH_RESERVE_MS - Date.now()));
  let output: z.infer<typeof SingleBaseSchema>;
  try {
    ({ output } = await generateText({
      model: o.model,
      output: Output.object({ schema: describedIn(SingleBaseSchema, locale) }),
      prompt,
      maxRetries: 1,
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      abortSignal: o.signal ? AbortSignal.any([controller.signal, o.signal]) : controller.signal,
    }));
  } catch (e) {
    // parar pelo chamador sobe como está; estourar o prazo da planejadora vira erro de mudança
    if (o.signal?.aborted) throw e;
    if (controller.signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError"))) throw new FrameChangeError(T.plannerTimeout);
    throw e;
  } finally {
    clearTimeout(timer);
  }

  // a mesma conferência do esqueleto inteiro, para uma base só: distância do destino, âncoras e bairros no limite
  const single: FramePlan = {
    bases: [{ name: output.name, latitude: output.latitude, longitude: output.longitude, nights: newNights, why: output.why, anchors: output.anchors, dayTrips: output.dayTrips, areas: output.areas }],
    legs: [],
    car: [],
    iata: frame.iata,
    estimates: { flightPerPerson: zero, ...frame.estimates },
  };
  let fixed: ReturnType<typeof fixFramePlan>;
  try {
    fixed = fixFramePlan(single, {
      days: newNights + 1,
      destination: dest,
      kind: destinationKind(dest),
      pacing: profile.pacing,
      youngestChild: frame.people.childrenAges.length ? Math.min(...frame.people.childrenAges) : undefined,
      driving: profile.driving,
      origin,
      locale,
    });
  } catch (e) {
    if (e instanceof FrameError) throw new FrameChangeError(e.message);
    throw e;
  }
  const planned = fixed.plan.bases[0];
  // outra base com o nome que a planejadora escolheu (ex.: "Kyoto" por "Quioto")
  if (frame.bases.some((b, k) => !(replace && k === o.at) && same(b.name, planned.name))) throw new FrameChangeError(T.alreadyBase(planned.name));

  const taken = new Set(frame.bases.filter((_, k) => !(replace && k === o.at)).map((b) => b.id));
  const id = freshId(planned.name, taken);
  const useCar = driving ? output.car.use : false;
  const checkIn = checkInDates(frame.dates.start, nights)[o.at];
  const found = await searchStaysFor(
    [{ city: planned.name, area: planned.areas[0], checkIn, nights: newNights, parking: parkingNeed(profile, { id, name: planned.name }, useCar) }],
    {
      people: frame.people,
      type: profile.lodging?.type ?? "hotel",
      breakfast: profile.lodging?.breakfast,
      currency: frame.currency,
      targetNightly: frame.estimates.nightly,
      deadline,
      serp: {
        budget: o.budget ?? new SearchBudget(ADJUST_SEARCH_LIMIT),
        fetchImpl: o.fetchImpl,
        cacheDir: o.cacheDir,
        usageFile: o.usageFile,
        signal: o.signal,
        locale,
      },
    },
  );
  const newBase: Base = toBase(planned, id, [found.stays[0] ?? []]);

  // as outras bases ficam como estão (só as noites mudam, ao inserir)
  const oldAt = (k: number) => (replace || k < o.at ? k : k - 1);
  const bases: Base[] = [];
  for (let k = 0; k < nights.length; k++) {
    if (k === o.at) bases.push(newBase);
    else bases.push(nights[k] === frame.bases[oldAt(k)].nights ? frame.bases[oldAt(k)] : { ...frame.bases[oldAt(k)], nights: nights[k] });
  }

  // só os dois trechos vizinhos são novos
  const newLeg = (from: string, to: string, l: PlannedLeg, endpoint: boolean): Leg => {
    const mode = !driving && l.mode === "car" ? "bus" : l.mode;
    return toLeg({ from, to, mode, why: l.why, ...(endpoint && mode === "flight" ? {} : { costPerPerson: l.costPerPerson }) });
  };
  const lastAt = bases.length - 1;
  const legs: Leg[] = [
    ...frame.legs.slice(0, o.at),
    newLeg(prev, planned.name, output.legIn, o.at === 0),
    newLeg(planned.name, next, output.legOut, o.at === lastAt),
    ...frame.legs.slice(replace ? o.at + 2 : o.at + 1),
  ];

  const perBase: TripFrame["car"]["perBase"] = {};
  for (const b of bases) perBase[b.id] = b.id === id ? { use: useCar, why: output.car.why } : (frame.car.perBase[b.id] ?? { use: false, why: "" });

  // avisos da conferência e da busca viram notas do esqueleto (sem repetir)
  const N = FRAME_NOTES[locale];
  const notes = [...frame.notes];
  const note = (n: string) => {
    if (!notes.includes(n)) notes.push(n);
  };
  fixed.warnings.forEach(note);
  if (found.quotaHit) note(N.quota);
  else if (found.limitHit) note(N.limit);
  if (found.skipped.length) note(N.skipped(found.skipped.join(", ")));

  const out: TripFrame = { ...frame, version: frame.version + 1, bases, legs, car: { perBase }, notes };
  return { ...out, budget: frameBudget(out, profile) };
}
