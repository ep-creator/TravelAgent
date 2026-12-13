import type { GeoJSONSource } from "maplibre-gl";
import { partialLine, routeToGeoJSON, type MapPoint } from "@/lib/map/points";
import { roadCache } from "./road-cache";
import type { Coord, Stage } from "./stage";

const ROUTE_DRAW_MS = 750;

const featureOf = (coordinates: Coord[]): GeoJSON.Feature => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
const collectionOf = (coordinates: Coord[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [featureOf(coordinates)] });

/** O traçado do dia: reto ou por estradas, desenhado aos poucos. */
export function createRouteLine(stage: Stage) {
  let anim = 0;
  let coords: Coord[] = [];
  let lastKey = "";
  let abort: AbortController | null = null;

  const source = () => stage.map?.getSource("ta-route") as GeoJSONSource | undefined;

  const animate = (next: Coord[]) => {
    coords = next;
    const src = source();
    if (!src) return;
    if (stage.reduced) return src.setData(collectionOf(next));
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ROUTE_DRAW_MS);
      const eased = 1 - Math.pow(1 - k, 3);
      src.setData(featureOf(partialLine(next, eased)));
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };

  const drawRoad = (points: MapPoint[], straight: Coord[], key: string) => {
    const coordsParam = points.map((p) => `${p.longitude},${p.latitude}`).join(";");
    const cached = roadCache.get(coordsParam);
    if (cached) return animate(cached);
    // Desenha a linha reta imediatamente enquanto busca a rota real por estradas
    coords = straight;
    source()?.setData(collectionOf(straight));
    const controller = new AbortController();
    abort = controller;
    fetch(`/api/route?coords=${encodeURIComponent(coordsParam)}`, { signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ coordinates?: Coord[] }>) : null))
      .then((data) => {
        if (controller.signal.aborted || lastKey !== key || !data?.coordinates || data.coordinates.length < 2) return;
        roadCache.set(coordsParam, data.coordinates);
        animate(data.coordinates);
      })
      .catch(() => {});
  };

  return {
    /** Desenha (ou apaga, com `show` falso ou menos de dois pontos). A mesma rota não é redesenhada. */
    draw(points: MapPoint[] | undefined, show: boolean, mode: "straight" | "road" = "straight") {
      const onRoute = (points ?? []).filter((p) => !p.offRoute);
      const visible = show && onRoute.length >= 2;
      const key = visible ? `${mode}:${onRoute.map((p) => `${p.longitude.toFixed(4)},${p.latitude.toFixed(4)}`).join(";")}` : "";
      if (key === lastKey) return;
      lastKey = key;
      cancelAnimationFrame(anim);
      abort?.abort();
      abort = null;

      if (!visible) {
        coords = [];
        source()?.setData(routeToGeoJSON([]));
        return;
      }
      const straight = onRoute.map((p): Coord => [p.longitude, p.latitude]);
      if (mode === "road") drawRoad(onRoute, straight, key);
      else animate(straight);
    },
    /** O estilo do mapa foi trocado: devolve a rota inteira, sem animar. */
    restore() {
      if (coords.length) source()?.setData(collectionOf(coords));
    },
    dispose() {
      cancelAnimationFrame(anim);
      abort?.abort();
    },
  };
}

export type RouteLine = ReturnType<typeof createRouteLine>;
