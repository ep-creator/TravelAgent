"use client";

import { useMapMode, type MapView } from "@/lib/map/view";

/** Declara o modo do mapa global enquanto a página estiver montada. */
export function MapMode({ view }: { view: MapView }) {
  useMapMode(view);
  return null;
}
