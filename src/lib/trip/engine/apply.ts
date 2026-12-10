import type { LanguageModel } from "ai";
import { z } from "zod";
import { frameInputs, mergeProfile } from "@/lib/profile";
import { fold } from "@/lib/frame/rules";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { ADJUST_SEARCH_LIMIT, adjustFrame, approveFrame, baseIndex, FrameChangeError, type FrameChange } from "@/lib/frame/adjust";
import { SearchBudget } from "@/lib/sources/serpapi";
import { planSingleBase } from "@/lib/frame/single-base";
import { frameBudget } from "@/lib/frame/budget";
import type { TripFrame } from "@/lib/frame/schema";
import { chosenOf } from "../dayview";
import { nightShifts, nightShiftsText, type NightShift } from "../night-limits";
import { applyTripEdit, type TripEdit } from "../edit";
import { reconcileLodging } from "../lodging";
import { refineTrip, type RefineRequest } from "../refine";
import type { Item, Trip } from "../schema";
import { applySwap } from "../swap";
import { reconcileDays } from "./days";
import { findHotelByName, frameText, requireFrame, resolveBase } from "./hotels";
import { OPS_TEXT } from "./ops.text";
import { tripStage } from "../schema";
import { InternalOps, TripOpError, type OpChange, type TripOp } from "./ops";

export type OpContext = {
  model?: LanguageModel;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  cacheDir?: string;
  usageFile?: string;
  onProgress?: (e: { op: number; message: string }) => void;
  /** Teto de buscas na SerpApi de quem chama (o turno da conversa): as buscas do esqueleto o somam ao teto de cada uma. */
  budget?: SearchBudget;
};

/** O que o rótulo sabe além da operação: o setNights leva as outras bases cujas noites mudaram junto. */
type LabelExtra = { others?: NightShift[] };
type Labelled = TripOp & LabelExtra;

/** Um rótulo por tipo de operação: operação nova sem rótulo não compila. */
type LabelFns = { [K in TripOp["kind"]]: (o: Extract<TripOp, { kind: K }> & LabelExtra) => string };

const LABELS: Record<Locale, LabelFns> = {
  pt: {
    moveItem: (o) => `Dia ${o.day} reordenado.`,
    moveToDay: (o) => `Parada movida para o dia ${o.toDay}.`,
    updateItem: (o) => `Parada do dia ${o.day} atualizada.`,
    removeItem: (o) => `Parada removida do dia ${o.day}.`,
    addItem: (o) => `Parada adicionada ao dia ${o.day}.`,
    updateDay: (o) => `Dia ${o.day} atualizado.`,
    swapDays: (o) => `Dias ${o.dayA} e ${o.dayB} trocados.`,
    renameTrip: () => "Viagem renomeada.",
    addRule: () => "Regra adicionada.",
    removeRule: () => "Regra removida.",
    swapStop: (o) => `Parada trocada no dia ${o.day}.`,
    refineDays: (o) => (o.day !== undefined ? `Dia ${o.day} ajustado.` : "Roteiro ajustado."),
    setHotel: () => "Hotel trocado.",
    setArea: () => "Bairro trocado.",
    setCar: (o) => (o.use ? "Carro incluído." : "Carro removido."),
    setFlight: () => "Voo trocado.",
    setStayType: () => "Tipo de hospedagem trocado.",
    pinHotel: (o) => `Hotel escolhido: ${o.name}.`,
    setNights: (o) => `${o.base}: ${o.nights} ${o.nights === 1 ? "noite" : "noites"}${nightShiftsText(o.others)}.`,
    removeBase: (o) => `Base ${o.base} removida.`,
    addBase: (o) => `Base ${o.name} adicionada.`,
    replaceBase: (o) => `Base ${o.base} trocada por ${o.name}.`,
    setDates: (o) => `Datas: ${o.start} a ${o.end}.`,
    cheaper: () => "Roteiro mais barato.",
    frameCustom: () => "Esqueleto ajustado.",
    setProfile: () => "Perfil atualizado.",
    setOutline: () => "Esqueleto proposto.",
    setDays: () => "Roteiro montado.",
  },
  en: {
    moveItem: (o) => `Day ${o.day} reordered.`,
    moveToDay: (o) => `Stop moved to day ${o.toDay}.`,
    updateItem: (o) => `Stop on day ${o.day} updated.`,
    removeItem: (o) => `Stop removed from day ${o.day}.`,
    addItem: (o) => `Stop added to day ${o.day}.`,
    updateDay: (o) => `Day ${o.day} updated.`,
    swapDays: (o) => `Days ${o.dayA} and ${o.dayB} swapped.`,
    renameTrip: () => "Trip renamed.",
    addRule: () => "Rule added.",
    removeRule: () => "Rule removed.",
    swapStop: (o) => `Stop swapped on day ${o.day}.`,
    refineDays: (o) => (o.day !== undefined ? `Day ${o.day} adjusted.` : "Itinerary adjusted."),
    setHotel: () => "Hotel changed.",
    setArea: () => "Neighborhood changed.",
    setCar: (o) => (o.use ? "Car added." : "Car removed."),
    setFlight: () => "Flight changed.",
    setStayType: () => "Lodging type changed.",
    pinHotel: (o) => `Hotel chosen: ${o.name}.`,
    setNights: (o) => `${o.base}: ${o.nights} ${o.nights === 1 ? "night" : "nights"}${nightShiftsText(o.others)}.`,
    removeBase: (o) => `Base ${o.base} removed.`,
    addBase: (o) => `Base ${o.name} added.`,
    replaceBase: (o) => `Base ${o.base} replaced by ${o.name}.`,
    setDates: (o) => `Dates: ${o.start} to ${o.end}.`,
    cheaper: () => "Cheaper itinerary.",
    frameCustom: () => "Outline adjusted.",
    setProfile: () => "Profile updated.",
    setOutline: () => "Outline proposed.",
    setDays: () => "Itinerary built.",
  },
};

/** Os textos do motor, no idioma da viagem (pt e en mudam juntos). */
const OP_TEXT = {
  pt: {
    aborted: "Operação cancelada.",
    notAnOption: "Esse lugar não é uma opção para a troca.",
    needsModel: "Esta operação precisa de IA e ela não está disponível agora.",
    lodgingLocked: "Item de hospedagem não pode ser editado; só removido.",
    progress: (n: number, total: number) => `Operação ${n} de ${total}…`,
  },
  en: {
    aborted: "Operation cancelled.",
    notAnOption: "That place isn't an option for the swap.",
    needsModel: "This operation needs AI and it isn't available right now.",
    lodgingLocked: "Lodging items can't be edited, only removed.",
    progress: (n: number, total: number) => `Operation ${n} of ${total}…`,
  },
} satisfies Record<Locale, unknown>;

type FrameOp = Extract<TripOp, { kind: "setHotel" | "setArea" | "setCar" | "setFlight" | "setStayType" | "pinHotel" }>;

/** Troca o esqueleto da viagem e põe o frame de volta como aprovado (o ajuste o devolve como rascunho). */
function withFrame(trip: Trip, frame: TripFrame): Trip {
  return { ...trip, frame: approveFrame(frame) };
}

/** A mudança do esqueleto que cada operação de esqueleto (menos pinHotel) pede ao `adjustFrame`. */
function frameChange(op: Exclude<FrameOp, { kind: "pinHotel" }>): FrameChange {
  switch (op.kind) {
    case "setHotel":
      return { kind: "chooseStay", base: op.base, area: op.area, stay: op.stay };
    case "setArea":
      return { kind: "chooseArea", base: op.base, area: op.area };
    case "setCar":
      return { kind: "car", base: op.base, use: op.use };
    case "setFlight":
      return { kind: "chooseFlight", option: op.option };
    case "setStayType":
      return { kind: "stayType", type: op.type };
  }
}

/** Fixa o hotel achado pelo nome como o 1º e escolhido do bairro escolhido da base (a lista guarda no máximo 3). */
async function pinHotel(trip: Trip, op: Extract<FrameOp, { kind: "pinHotel" }>, ctx: OpContext): Promise<Trip> {
  const frame = requireFrame(trip);
  const { base, index } = resolveBase(trip, op.base);
  const found = await findHotelByName(trip, op.base, op.name, ctx);
  const area = base.areas[base.chosenArea];
  if (!area) throw new TripOpError(frameText(trip).noArea(base.name));
  const key = fold(found.name);
  // o mesmo hotel já na lista sobe para a frente (sem duplicar); sem preço novo (estimativa), mantém os dados da lista
  const existing = area.stays.find((s) => fold(s.name) === key);
  const pinned = existing && found.source === "estimate" ? existing : found;
  const stays = [pinned, ...area.stays.filter((s) => fold(s.name) !== key)].slice(0, 3);
  const bases = frame.bases.map((b, i) =>
    i === index ? { ...b, areas: b.areas.map((a, ai) => (ai === b.chosenArea ? { ...a, stays } : a)), chosenStay: 0 } : b,
  );
  const next: TripFrame = { ...frame, bases, version: frame.version + 1 };
  return withFrame(trip, { ...next, budget: frameBudget(next, trip.profile) });
}

/** Aplica uma operação de esqueleto e regenera a hospedagem das bases afetadas (setStayType: todas; setCar e setFlight: nenhuma). */
async function applyFrameOp(trip: Trip, op: FrameOp, ctx: OpContext): Promise<Trip> {
  requireFrame(trip);
  if (op.kind === "pinHotel") {
    const pinned = await pinHotel(trip, op, ctx);
    return reconcileLodging(pinned, [resolveBase(trip, op.base).base.id]);
  }
  const affected = op.kind === "setStayType" || op.kind === "setCar" || op.kind === "setFlight" ? undefined : [resolveBase(trip, op.base).base.id];
  let frame: TripFrame;
  try {
    frame = await adjustFrame(trip.frame!, frameChange(op), {
      profile: trip.profile,
      userTexts: [],
      budget: new SearchBudget(ADJUST_SEARCH_LIMIT, ctx.budget),
      model: ctx.model,
      fetchImpl: ctx.fetchImpl,
      cacheDir: ctx.cacheDir,
      usageFile: ctx.usageFile,
      signal: ctx.signal,
    });
  } catch (e) {
    if (e instanceof FrameChangeError) throw new TripOpError(e.message);
    throw e;
  }
  let next = withFrame(trip, frame);
  // o tipo novo vale para as buscas seguintes (adjustFrame não o grava em lugar nenhum)
  if (op.kind === "setStayType") next = { ...next, profile: mergeProfile(next.profile, { lodging: { type: op.type } }) };
  if (op.kind === "setCar" || op.kind === "setFlight") return next;
  return reconcileLodging(next, op.kind === "setStayType" ? undefined : affected);
}

type StructuralOp = Extract<TripOp, { kind: "setNights" | "removeBase" | "addBase" | "replaceBase" | "setDates" | "cheaper" | "frameCustom" }>;

/** A mudança que cada operação estrutural (menos addBase e replaceBase, que passam pela planejadora de uma base só) pede ao `adjustFrame`. */
function structuralChange(op: Exclude<StructuralOp, { kind: "addBase" | "replaceBase" }>): FrameChange {
  switch (op.kind) {
    case "setNights":
      return { kind: "nights", base: op.base, nights: op.nights };
    case "removeBase":
      return { kind: "removeBase", base: op.base };
    case "setDates":
      return { kind: "dates", start: op.start, end: op.end };
    case "cheaper":
      return { kind: "cheaper" };
    case "frameCustom":
      return { kind: "custom", instruction: op.instruction };
  }
}

/**
 * Muda o esqueleto na estrutura (noites, bases, datas, preço) e refaz só os dias afetados: o esqueleto novo volta aprovado,
 * `reconcileDays` mantém os dias que ainda cabem e gera só os que faltam. Qualquer falha propaga e nada é salvo.
 */
async function applyStructuralOp(trip: Trip, op: StructuralOp, opIndex: number, ctx: OpContext): Promise<Trip> {
  const frame = requireFrame(trip);
  const T = OP_TEXT[localeOrDefault(trip.lang)];
  const needsModel = op.kind === "addBase" || op.kind === "replaceBase" || op.kind === "cheaper" || op.kind === "frameCustom";
  if (needsModel && !ctx.model) throw new TripOpError(T.needsModel);
  let next: TripFrame;
  try {
    if (op.kind === "addBase" || op.kind === "replaceBase") {
      const at = op.kind === "addBase" ? baseIndex(frame, op.after) + 1 : baseIndex(frame, op.base);
      next = await planSingleBase({
        frame,
        profile: trip.profile,
        userTexts: [],
        name: op.name,
        nights: op.kind === "addBase" ? op.nights : frame.bases[at].nights,
        at,
        replace: op.kind === "replaceBase",
        model: ctx.model!,
        fetchImpl: ctx.fetchImpl,
        signal: ctx.signal,
        cacheDir: ctx.cacheDir,
        usageFile: ctx.usageFile,
        budget: new SearchBudget(ADJUST_SEARCH_LIMIT, ctx.budget),
      });
    } else {
      next = await adjustFrame(frame, structuralChange(op), {
        profile: trip.profile,
        userTexts: [],
        budget: new SearchBudget(ADJUST_SEARCH_LIMIT, ctx.budget),
        model: ctx.model,
        fetchImpl: ctx.fetchImpl,
        cacheDir: ctx.cacheDir,
        usageFile: ctx.usageFile,
        signal: ctx.signal,
      });
    }
  } catch (e) {
    if (e instanceof FrameChangeError) throw new TripOpError(e.message);
    throw e;
  }
  return reconcileDays(trip, approveFrame(next), ctx, opIndex);
}

/** O item que a operação edita, move ou troca (remover não conta: item de hospedagem pode sair). */
function touchedItem(trip: Trip, op: TripOp): Item | undefined {
  switch (op.kind) {
    case "updateItem":
    case "moveItem":
    case "swapStop":
      return trip.days.find((d) => d.n === op.day)?.items[op.index];
    case "moveToDay":
      return trip.days.find((d) => d.n === op.fromDay)?.items[op.index];
    default:
      return undefined;
  }
}

type InternalOp = Extract<TripOp, { kind: "setProfile" | "setOutline" | "setDays" }>;

/** Operações internas da conversa: perfil, esqueleto inteiro e dias inteiros; cada uma mexe no estágio. */
function applyInternalOp(trip: Trip, op: InternalOp): Trip {
  const T = OPS_TEXT[localeOrDefault(trip.lang)];
  const stage = tripStage(trip);
  // vem de saída de modelo: confere o formato aqui, para um erro de pedido (400) e não um 502 na gravação
  const [profileSchema, outlineSchema, daysSchema] = InternalOps;
  const bad = { setProfile: T.patchBad, setOutline: T.outlineBad, setDays: T.daysBad }[op.kind];
  const schema = { setProfile: profileSchema, setOutline: outlineSchema, setDays: daysSchema }[op.kind];
  if (!schema.safeParse(op).success) throw new TripOpError(bad);
  switch (op.kind) {
    case "setProfile": {
      let profile;
      try {
        profile = mergeProfile(trip.profile, op.patch);
      } catch (e) {
        if (e instanceof z.ZodError) throw new TripOpError(T.profileInvalid);
        throw e;
      }
      const next: Trip = { ...trip, profile };
      // destino, origem, grupo ou datas mudaram com o esqueleto ainda em rascunho/aprovação: ele não vale mais
      if (stage === "frame" && trip.frame && frameInputs(profile) !== frameInputs(trip.profile)) {
        return { ...next, frame: undefined, stage: "interview" };
      }
      return next;
    }
    case "setOutline":
      if (stage === "ready") throw new TripOpError(T.outlineInReady);
      return { ...trip, frame: op.frame, stage: "frame" };
    case "setDays": {
      if (stage !== "frame" || trip.frame?.status !== "approved") throw new TripOpError(T.daysNeedFrame);
      // o idioma acompanha o conteúdo; português não grava o campo (como as viagens antigas)
      const { lang: _lang, ...rest } = trip;
      void _lang;
      const base: Trip = op.lang === undefined ? trip : op.lang === "en" ? { ...rest, lang: "en" } : rest;
      return {
        ...base,
        days: op.days,
        places: op.places,
        overview: op.overview,
        climate: op.climate,
        ...(op.costs ? { costs: op.costs } : {}),
        ...(op.title ? { title: op.title } : {}),
        ...(op.coverImage ? { coverImage: op.coverImage } : {}),
        stage: "ready",
      };
    }
  }
}

function labelOf(op: Labelled, locale: Locale): string {
  return (LABELS[locale][op.kind] as (o: Labelled) => string)(op);
}

/**
 * Aplica as operações em sequência sobre a viagem em memória. Qualquer erro (edição, troca, ajuste, modelo, cancelamento)
 * propaga e nada do lote é devolvido; a viagem recebida nunca é alterada.
 */
export async function applyOps(
  trip: Trip,
  ops: TripOp[],
  ctx: OpContext,
): Promise<{ trip: Trip; changes: OpChange[]; summary?: string }> {
  const T = OP_TEXT[localeOrDefault(trip.lang)];
  const checkAbort = () => {
    if (ctx.signal?.aborted) throw new TripOpError(T.aborted);
  };

  let current = trip;
  let summary: string | undefined;
  const changes: OpChange[] = [];

  for (let i = 0; i < ops.length; i++) {
    checkAbort();
    const op = ops[i];
    let labelled: Labelled = op;
    ctx.onProgress?.({ op: i, message: T.progress(i + 1, ops.length) });
    // check-in é gerado pelo código a partir do hotel: só sai, não se edita
    if (touchedItem(current, op)?.role === "lodging") throw new TripOpError(T.lodgingLocked);

    if (op.kind === "swapStop") {
      const place = current.places.find((p) => p.id === op.placeId);
      if (!place) throw new TripOpError(T.notAnOption);
      current = applySwap(current, op.day, op.index, place, op.why, {
        ...(op.tip ? { tip: op.tip } : {}),
        ...(op.durationMin !== undefined ? { durationMin: op.durationMin } : {}),
      });
    } else if (op.kind === "refineDays") {
      if (!ctx.model) throw new TripOpError(T.needsModel);
      const request: RefineRequest =
        op.day !== undefined
          ? { scope: "day", day: op.day, instruction: op.instruction }
          : { scope: "trip", instruction: op.instruction };
      const refined = await refineTrip({
        trip: current,
        request,
        model: ctx.model,
        fetchImpl: ctx.fetchImpl,
        cacheDir: ctx.cacheDir,
        usageFile: ctx.usageFile,
        signal: ctx.signal,
      });
      // o ajuste refaz os itens dos dias pedidos: o check-in e o café (gerados pelo código) voltam só neles,
      // sem devolver o que a pessoa tirou à mão nos outros dias da base
      const touched = refined.trip.days.filter((d) => op.day === undefined || d.n === op.day).map((d) => d.n);
      current = reconcileLodging(refined.trip, { days: touched });
      summary = refined.summary;
    } else if (
      op.kind === "setHotel" ||
      op.kind === "setArea" ||
      op.kind === "setCar" ||
      op.kind === "setFlight" ||
      op.kind === "setStayType" ||
      op.kind === "pinHotel"
    ) {
      current = await applyFrameOp(current, op, ctx);
      // o rótulo diz o hotel de fato fixado (o nome achado), não o texto digitado
      if (op.kind === "pinHotel") labelled = { ...op, name: chosenOf(resolveBase(current, op.base).base).stay?.name ?? op.name };
    } else if (
      op.kind === "setNights" ||
      op.kind === "removeBase" ||
      op.kind === "addBase" ||
      op.kind === "replaceBase" ||
      op.kind === "setDates" ||
      op.kind === "cheaper" ||
      op.kind === "frameCustom"
    ) {
      // o rótulo diz o nome da base (não o id digitado); resolvido antes, porque removeBase tira a base do esqueleto
      const named = op.kind === "setNights" || op.kind === "removeBase" || op.kind === "replaceBase" ? resolveBase(current, op.base).base : undefined;
      if (named && (op.kind === "removeBase" || op.kind === "replaceBase")) labelled = { ...op, base: named.name };
      const beforeBases = current.frame?.bases ?? [];
      current = await applyStructuralOp(current, op, i, ctx);
      // noites: o rótulo diz também quem pagou (ou recebeu) a noite
      if (named && op.kind === "setNights") labelled = { ...op, base: named.name, others: nightShifts(beforeBases, current.frame?.bases ?? [], named.id) };
    } else if (op.kind === "setProfile" || op.kind === "setOutline" || op.kind === "setDays") {
      current = applyInternalOp(current, op);
    } else if (op.kind === "swapDays") {
      // os itens trocam de dia com o check-in e o café junto: devolve cada um ao seu dia
      current = reconcileLodging(applyTripEdit(current, op), { days: [op.dayA, op.dayB] });
    } else {
      current = applyTripEdit(current, op as TripEdit);
    }

    changes.push({ kind: op.kind, label: labelOf(labelled, localeOrDefault(trip.lang)) });
  }
  checkAbort();

  return { trip: current, changes, ...(summary !== undefined ? { summary } : {}) };
}
