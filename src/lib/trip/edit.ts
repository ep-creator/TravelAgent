import { z } from "zod";
import { PlaceSchema, type Place } from "@/lib/tools/places";
import { newRuleId, RuleInputSchema } from "./rules/traveler-rules";
import { addFacts, FactTextSchema, hasFact, MAX_FACTS } from "./rules/traveler-facts";
import { withWalkTimes } from "./build/build";
import { SLOTS, type Day, type Item, type Slot, type Trip } from "./schema";

export class TripEditError extends Error {}

export const DayNum = z.number().int().min(1).max(14);
export const ItemIdx = z.number().int().min(0).max(30);

export const TripEditSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("moveItem"), day: DayNum, index: ItemIdx, toIndex: ItemIdx }),
  z.object({ kind: z.literal("moveToDay"), fromDay: DayNum, index: ItemIdx, toDay: DayNum, slot: z.enum(SLOTS).optional() }),
  z.object({
    kind: z.literal("updateItem"),
    day: DayNum,
    index: ItemIdx,
    patch: z.object({
      title: z.string().trim().min(1).max(120).optional(),
      note: z.string().trim().max(500).optional(),
      tip: z.string().trim().max(300).nullable().optional(),
      slot: z.enum(SLOTS).optional(),
      time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
      durationMin: z.number().int().min(5).max(720).nullable().optional(),
      placeId: z.null().optional(),
    }),
  }),
  z.object({ kind: z.literal("removeItem"), day: DayNum, index: ItemIdx }),
  z.object({
    kind: z.literal("addItem"),
    day: DayNum,
    slot: z.enum(SLOTS),
    title: z.string().trim().min(1).max(120),
    note: z.string().trim().max(500).default(""),
    tip: z.string().trim().max(300).optional(),
    time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
    durationMin: z.number().int().min(5).max(720).optional(),
    role: z.enum(["anchor", "secondary", "meal"]).optional(),
    place: PlaceSchema.optional(),
  }),
  z.object({
    kind: z.literal("updateDay"),
    day: DayNum,
    title: z.string().trim().min(1).max(100).optional(),
    summary: z.string().trim().max(300).optional(),
  }),
  z.object({ kind: z.literal("swapDays"), dayA: DayNum, dayB: DayNum }),
  z.object({ kind: z.literal("renameTrip"), title: z.string().trim().min(1).max(80) }),
  z.object({ kind: z.literal("addRule"), rule: RuleInputSchema }),
  z.object({ kind: z.literal("removeRule"), id: z.string().min(1).max(60) }),
  z.object({ kind: z.literal("addFact"), text: FactTextSchema }),
  z.object({ kind: z.literal("removeFact"), id: z.string().min(1).max(60) }),
]);

export type TripEdit = z.infer<typeof TripEditSchema>;

export function remapMeals(beforeItems: Item[], afterItems: Item[]): Item[] {
  const anchorRefs = new Map<Item, Item>();
  for (const it of beforeItems) {
    if (it.role === "meal" && it.near !== undefined && beforeItems[it.near]) {
      anchorRefs.set(it, beforeItems[it.near]);
    }
  }
  return afterItems.map((it) => {
    if (it.role !== "meal") return it;
    const targetAnchor = anchorRefs.get(it);
    if (!targetAnchor) {
      if (it.near === undefined) return it;
      const { near, ...rest } = it;
      void near;
      return rest;
    }
    const nextIdx = afterItems.indexOf(targetAnchor);
    if (nextIdx >= 0) return { ...it, near: nextIdx };
    const { near, ...rest } = it;
    void near;
    return rest;
  });
}

function insertAtSlot(items: Item[], item: Item): Item[] {
  const targetRank = SLOTS.indexOf(item.slot);
  let insertAt = 0;
  for (let i = 0; i < items.length; i++) {
    if (SLOTS.indexOf(items[i].slot) <= targetRank) insertAt = i + 1;
  }
  return [...items.slice(0, insertAt), item, ...items.slice(insertAt)];
}

function stripNear(it: Item): Item {
  if (it.near === undefined) return it;
  const { near, ...rest } = it;
  void near;
  return rest;
}

function requireDay(trip: Trip, n: number): Day {
  const d = trip.days.find((x) => x.n === n);
  if (!d) throw new TripEditError(`Dia ${n} não existe no roteiro.`);
  return d;
}

function requireItem(day: Day, index: number): Item {
  const it = day.items[index];
  if (!it) throw new TripEditError("Essa atividade não existe no dia.");
  return it;
}

function mergePlaces(existing: Place[], added?: Place): Place[] {
  if (!added || existing.some((p) => p.id === added.id)) return existing;
  return [...existing, added];
}

export function applyTripEdit(trip: Trip, edit: TripEdit, now: Date = new Date()): Trip {
  // regras: só mexem no perfil; dias e frame ficam como estão (a checagem aponta a divergência)
  if (edit.kind === "addRule") {
    const rules = trip.profile.rules ?? [];
    if (rules.length >= 30) throw new TripEditError("Limite de 30 regras por viagem.");
    const rule = { ...edit.rule, id: newRuleId(rules.map((r) => r.id)), source: "ui" as const };
    return { ...trip, profile: { ...trip.profile, rules: [...rules, rule] } };
  }

  if (edit.kind === "removeRule") {
    // regra automática não existe em `rules`: desligar = entrar em `rulesOff`
    if (edit.id.startsWith("auto-")) {
      const off = trip.profile.rulesOff ?? [];
      if (off.includes(edit.id)) return trip;
      if (off.length >= 30) throw new TripEditError("Limite de 30 regras por viagem.");
      return { ...trip, profile: { ...trip.profile, rulesOff: [...off, edit.id] } };
    }
    const rules = trip.profile.rules ?? [];
    if (!rules.some((r) => r.id === edit.id)) throw new TripEditError("Essa regra não existe na viagem.");
    return { ...trip, profile: { ...trip.profile, rules: rules.filter((r) => r.id !== edit.id) } };
  }

  // fatos: também só no perfil; texto repetido (sem diferença de maiúsculas/espaços) não muda nada
  if (edit.kind === "addFact") {
    const facts = trip.profile.facts ?? [];
    if (hasFact(facts, edit.text)) return trip;
    if (facts.length >= MAX_FACTS) throw new TripEditError("Limite de 30 fatos por viagem.");
    return { ...trip, profile: { ...trip.profile, facts: addFacts(facts, [edit.text], now.toISOString()).facts } };
  }

  if (edit.kind === "removeFact") {
    const facts = trip.profile.facts ?? [];
    if (!facts.some((f) => f.id === edit.id)) throw new TripEditError("Esse fato não existe na viagem.");
    return { ...trip, profile: { ...trip.profile, facts: facts.filter((f) => f.id !== edit.id) } };
  }

  const places = edit.kind === "addItem" ? mergePlaces(trip.places, edit.place) : trip.places;
  const byId = new Map(places.map((p) => [p.id, p]));

  if (edit.kind === "moveItem") {
    const d = requireDay(trip, edit.day);
    requireItem(d, edit.index);
    if (edit.toIndex < 0 || edit.toIndex >= d.items.length) {
      throw new TripEditError("Posição de destino inválida.");
    }
    if (edit.index === edit.toIndex) return trip;
    const nextItems = [...d.items];
    const [moved] = nextItems.splice(edit.index, 1);
    nextItems.splice(edit.toIndex, 0, moved);
    const remapped = withWalkTimes({ ...d, items: remapMeals(d.items, nextItems) }, byId);
    return { ...trip, days: trip.days.map((x) => (x.n === d.n ? remapped : x)) };
  }

  if (edit.kind === "moveToDay") {
    const from = requireDay(trip, edit.fromDay);
    const to = requireDay(trip, edit.toDay);
    if (from.n === to.n) return trip;
    const orig = requireItem(from, edit.index);
    const nextSlot: Slot = edit.slot ?? orig.slot;
    const moved: Item = stripNear({ ...orig, slot: nextSlot });
    const nextFromItems = remapMeals(
      from.items,
      from.items.filter((_, i) => i !== edit.index),
    );
    const nextToItems = remapMeals(to.items, insertAtSlot(to.items, moved));
    const nextFrom = withWalkTimes({ ...from, items: nextFromItems }, byId);
    const nextTo = withWalkTimes({ ...to, items: nextToItems }, byId);
    return {
      ...trip,
      days: trip.days.map((x) => (x.n === from.n ? nextFrom : x.n === to.n ? nextTo : x)),
    };
  }

  if (edit.kind === "updateItem") {
    const d = requireDay(trip, edit.day);
    const orig = requireItem(d, edit.index);
    const { title, note, tip, slot, time, durationMin, placeId } = edit.patch;
    const updated: Item = {
      ...orig,
      ...(title !== undefined ? { title } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(slot !== undefined ? { slot } : {}),
      ...(placeId === null ? { placeId: null, price: null, role: "secondary" as const } : {}),
    };
    if (tip === null) delete updated.tip;
    else if (tip !== undefined) updated.tip = tip || undefined;
    if (time === null) delete updated.time;
    else if (time !== undefined) updated.time = time || undefined;
    if (durationMin === null) delete updated.durationMin;
    else if (durationMin !== undefined) updated.durationMin = durationMin;

    const nextItems = d.items.map((it, i) => (i === edit.index ? updated : it));
    const nextDay = placeId === null ? withWalkTimes({ ...d, items: remapMeals(d.items, nextItems) }, byId) : { ...d, items: nextItems };
    return { ...trip, days: trip.days.map((x) => (x.n === d.n ? nextDay : x)) };
  }

  if (edit.kind === "removeItem") {
    const d = requireDay(trip, edit.day);
    requireItem(d, edit.index);
    const remaining = d.items.filter((_, i) => i !== edit.index);
    const remapped = withWalkTimes({ ...d, items: remapMeals(d.items, remaining) }, byId);
    return { ...trip, days: trip.days.map((x) => (x.n === d.n ? remapped : x)) };
  }

  if (edit.kind === "addItem") {
    const d = requireDay(trip, edit.day);
    const added: Item = {
      slot: edit.slot,
      placeId: edit.place?.id ?? null,
      title: edit.title,
      note: edit.note,
      walkMinFromPrev: null,
      role: edit.role ?? "secondary",
      ...(edit.tip ? { tip: edit.tip } : {}),
      ...(edit.time ? { time: edit.time } : {}),
      ...(edit.durationMin !== undefined ? { durationMin: edit.durationMin } : {}),
    };
    const nextItems = remapMeals(d.items, insertAtSlot(d.items, added));
    const updated = withWalkTimes({ ...d, items: nextItems }, byId);
    return { ...trip, places, days: trip.days.map((x) => (x.n === d.n ? updated : x)) };
  }

  if (edit.kind === "updateDay") {
    const d = requireDay(trip, edit.day);
    const updated: Day = {
      ...d,
      ...(edit.title !== undefined ? { title: edit.title } : {}),
      ...(edit.summary !== undefined ? { summary: edit.summary } : {}),
    };
    return { ...trip, days: trip.days.map((x) => (x.n === d.n ? updated : x)) };
  }

  if (edit.kind === "swapDays") {
    const a = requireDay(trip, edit.dayA);
    const b = requireDay(trip, edit.dayB);
    if (a.n === b.n) return trip;
    if (a.base !== undefined && b.base !== undefined && a.base !== b.base) {
      throw new TripEditError("Só dá para trocar dias da mesma base.");
    }
    const nextA: Day = { n: a.n, base: a.base, type: b.type, title: b.title, summary: b.summary, items: b.items };
    const nextB: Day = { n: b.n, base: b.base, type: a.type, title: a.title, summary: a.summary, items: a.items };
    return {
      ...trip,
      days: trip.days.map((x) => (x.n === a.n ? nextA : x.n === b.n ? nextB : x)),
    };
  }

  if (edit.kind === "renameTrip") {
    return { ...trip, title: edit.title };
  }

  return trip;
}
