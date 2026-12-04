import { haversineM, type LatLng } from "../tools/places";
import { serpSearch, type SearchBudget, type Source } from "./serpapi";
import type { Locale } from "@/lib/i18n/locale";

export type TravelTime = { durationMin: number; mode: "car" | "transit"; source: Source };

type Ctx = {
  budget: SearchBudget;
  fetchImpl?: typeof fetch;
  fallbackKmh?: number;
  /** Só para testes. */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: a busca é abortada. */
  signal?: AbortSignal;
  locale?: Locale;
};

const estimate = (a: LatLng, b: LatLng, mode: "car" | "transit", kmh?: number): TravelTime => {
  const speed = kmh ?? (mode === "car" ? 70 : 60);
  const km = (haversineM(a, b) / 1000) * 1.3;
  return { durationMin: Math.max(1, Math.round((km / speed) * 60)), mode, source: "estimate" };
};

export async function travelTime(a: LatLng, b: LatLng, mode: "car" | "transit", ctx: Ctx): Promise<TravelTime> {
  const res = await serpSearch(
    {
      engine: "google_maps_directions",
      start_coords: `${a.latitude},${a.longitude}`,
      end_coords: `${b.latitude},${b.longitude}`,
      travel_mode: mode === "car" ? 0 : 3,
      hl: "pt-BR",
      gl: "br",
    },
    { budget: ctx.budget, fetchImpl: ctx.fetchImpl, cacheDir: ctx.cacheDir, usageFile: ctx.usageFile, signal: ctx.signal, locale: ctx.locale },
  );
  if (res.ok) {
    const seconds = (res.data as { directions?: { duration?: unknown }[] }).directions?.[0]?.duration;
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) {
      return { durationMin: Math.max(1, Math.round(seconds / 60)), mode, source: "google" };
    }
  }
  return estimate(a, b, mode, ctx.fallbackKmh);
}
