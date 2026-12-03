"use client";

import { useEffect, useSyncExternalStore } from "react";

import type { MapPoint } from "./points";

/** `zoom`: até onde mergulhar (cidade ~11,5; país bem menos). */
export type MapFocus = { name: string; latitude: number; longitude: number; zoom?: number };

/**
 * O que o mapa único (MapStage, montado no layout) deve mostrar.
 * - horizon: tela inicial — só o arco de cima do globo, girando devagar.
 *            `peek`: gira o globo até um lugar (ao passar o mouse num atalho).
 * - panel:   o mapa ocupa o elemento da página com id `slot` (o MapStage desliza até ele).
 *            `focus`: mergulha até a cidade. `points`: pinos numerados (e a rota, se `route`).
 */
export type MapView =
  | { mode: "horizon"; peek?: MapFocus }
  | {
      mode: "panel";
      slot: string;
      focus?: MapFocus;
      points?: MapPoint[];
      activeId?: string;
      route?: boolean;
      routeMode?: "straight" | "road";
      view3d?: boolean;
      /** id de um ponto: aproxima nele sem apagar o traçado */
      zoomTo?: string;
      /** espaço coberto por cartões sobre o mapa, para centralizar no que sobra */
      padRight?: number;
    };

let view: MapView = { mode: "horizon" };
const listeners = new Set<() => void>();

export function getMapView() {
  return view;
}

export function setMapView(next: MapView) {
  if (JSON.stringify(next) === JSON.stringify(view)) return;
  view = next;
  listeners.forEach((l) => l());
}

export function subscribeMapView(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useMapView(): MapView {
  return useSyncExternalStore(subscribeMapView, getMapView, getMapView);
}

/** Uma página declara o modo do mapa enquanto estiver aberta. */
export function useMapMode(next: MapView) {
  const key = JSON.stringify(next);
  useEffect(() => {
    setMapView(JSON.parse(key) as MapView);
  }, [key]);
}
