import { generateText, Output, type LanguageModel } from "ai";
import type { Base, TripFrame } from "@/lib/frame/schema";
import type { Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";
import type { TravelerProfile } from "@/lib/profile";
import type { Place } from "@/lib/tools/places";
import type { PlannedDay } from "../days";
import { PlanSchema, type Plan, type Trip } from "../schema";
import { BUILD_TEXT } from "./build.text";
import { FREE_OR_MEAL_TITLE_RE } from "./place-match";
import { planPrompt } from "./plan-prompt";

/** Máximo de dias gerados por chamada ao modelo para manter o mesmo nível de detalhe nos dias finais. */
const CHUNK_DAYS = 6;
const ChunkPlanSchema = PlanSchema.pick({ days: true });

export type ModelDay = Plan["days"][number];
/** O lugar de cada código curto ("P1", "P2"...) do prompt que gerou o dia: o mesmo código muda de lugar entre blocos. */
export type AliasesByModelDay = WeakMap<ModelDay, Map<string, Place>>;

/** Pede o plano ao modelo em blocos, um depois do outro: cada bloco sabe o que os anteriores já usaram. Devolve os dias como vieram. */
export async function askPlan(o: {
  model: LanguageModel;
  /** Dossiê do viajante. */
  brief: string;
  climate: Trip["climate"];
  frame: TripFrame;
  planned: PlannedDay[];
  bases: Base[];
  /** Atrações de cada base, pelo id dela. */
  byBase: Map<string, Place[]>;
  profile: TravelerProfile;
  /** Lugares e passeios dos dias que ficam: não se repetem. */
  usedBefore: string[];
  usedTitlesBefore: string[];
  /** Viagem inteira: o 1º bloco traz também a visão geral (e os custos). */
  wholeTrip: boolean;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<{ days: ModelDay[]; aliasesByModelDay: AliasesByModelDay; overview: Plan["overview"] | null; costs?: Plan["costs"] }> {
  const { model, brief, climate, frame, planned, bases, byBase, profile, locale, signal } = o;
  const w = BUILD_TEXT[locale];
  const climateLine = climate
    ? w.climateLine(climate.avgHighC, climate.avgLowC, Math.round(climate.rainyDayShare * 100), climate.years.join("–"))
    : w.climateUnknown;
  const chunks: PlannedDay[][] = [];
  for (let start = 0; start < planned.length; start += CHUNK_DAYS) {
    chunks.push(planned.slice(start, start + CHUNK_DAYS));
  }
  const chunkUsedIds = new Set<string>(o.usedBefore);
  const chunkUsedTitles: string[] = [...o.usedTitlesBefore];
  const aliasesByModelDay = new WeakMap<ModelDay, Map<string, Place>>();
  let overview: Plan["overview"] | null = null;
  let costs: Plan["costs"] | undefined;
  const days: ModelDay[] = [];
  for (const [ci, chunk] of chunks.entries()) {
    const chunkBaseIds = new Set(chunk.map((d) => d.base));
    const chunkBases = bases.filter((b) => chunkBaseIds.has(b.id));
    const chunkAttractions = new Map<string, Place[]>();
    for (const b of chunkBases) {
      const allForBase = byBase.get(b.id) ?? [];
      const unused = allForBase.filter((p) => !chunkUsedIds.has(p.id));
      chunkAttractions.set(b.id, unused.length ? unused : allForBase);
    }
    const built = planPrompt({
      brief,
      climateLine,
      frame,
      days: chunk,
      bases: chunkBases,
      attractions: chunkAttractions,
      profile,
      alreadyUsedTitles: chunkUsedTitles,
      locale,
    });
    const ask = {
      model,
      prompt: built.prompt,
      maxRetries: 1,
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
      abortSignal: signal,
    };
    let modelDays: Plan["days"];
    // a visão geral (e os custos) só no 1º bloco do buildTrip; os outros blocos, e o generateDays, pedem só os dias
    if (o.wholeTrip && ci === 0) {
      const { output } = await generateText({ ...ask, output: Output.object({ schema: describedIn(PlanSchema, locale) }) });
      overview = output.overview;
      costs = output.costs;
      modelDays = output.days;
    } else {
      const { output } = await generateText({ ...ask, output: Output.object({ schema: describedIn(ChunkPlanSchema, locale) }) });
      modelDays = output.days;
    }
    days.push(...modelDays);
    for (const d of modelDays) {
      aliasesByModelDay.set(d, built.aliasToPlace);
      for (const it of d.items) {
        const resolved = it.placeId ? (built.aliasToPlace.get(it.placeId.trim().toUpperCase())?.id ?? it.placeId) : null;
        if (resolved) chunkUsedIds.add(resolved);
        if (it.title && !FREE_OR_MEAL_TITLE_RE.test(it.title)) chunkUsedTitles.push(it.title);
      }
    }
  }
  return { days, aliasesByModelDay, overview, costs };
}
