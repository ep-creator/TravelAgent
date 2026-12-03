import { boundsOf } from "./points";
import type { MapView } from "./view";

type Panel = Extract<MapView, { mode: "panel" }>;

/** Zoom ao aproximar numa atividade do dia. */
export const STOP_ZOOM = 16;
export const DAY_PITCH = 52;
export const DAY_BEARING = -15;
export const ORBIT_PITCH = 60;
export const ORBIT_ZOOM = 16.5;

export type CameraMove = "dive" | "fit" | "zoomTo" | "orbit" | "center" | "none";

/** Que movimento a câmera faz ao passar de `prev` para `next` (o MapStage só executa). */
export function cameraMove(prev: MapView | null, next: Panel, modeChanged: boolean): CameraMove {
  const before = prev?.mode === "panel" ? prev : undefined;
  const points = next.points ?? [];

  if (next.focus) {
    const f = before?.focus;
    if (modeChanged || !f || f.latitude !== next.focus.latitude || f.longitude !== next.focus.longitude) return "dive";
  }
  if (next.zoomTo && points.some((p) => p.id === next.zoomTo)) {
    // já aproximado nesta atividade (ex.: o mouse passou por outra linha): não refaz o voo
    return before?.zoomTo === next.zoomTo ? "none" : "zoomTo";
  }
  if (before?.zoomTo && !next.zoomTo && points.length) return "fit";
  const b = boundsOf(points);
  if (b && JSON.stringify(boundsOf(before?.points ?? [])) !== JSON.stringify(b)) return "fit";
  if (Boolean(before?.view3d) !== Boolean(next.view3d) && points.length) return "fit";
  if (next.activeId && points.some((p) => p.id === next.activeId)) {
    if (next.view3d) {
      return before?.activeId === next.activeId && before?.view3d ? "none" : "orbit";
    }
    return "center";
  }
  if (before?.activeId && !next.activeId && next.view3d && points.length) return "fit";
  return "none";
}
