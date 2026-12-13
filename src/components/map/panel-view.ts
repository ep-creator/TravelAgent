import { cameraMove, DAY_BEARING, DAY_PITCH, ORBIT_PITCH, ORBIT_ZOOM, STOP_ZOOM, type CameraMove } from "@/lib/map/camera";
import { boundsOf, type MapPoint } from "@/lib/map/points";
import type { MapView } from "@/lib/map/view";
import { GLIDE_MS } from "./map-frame";
import type { MapParts, ViewChange } from "./map-parts";
import { ease, type Coord, type Stage } from "./stage";

const CITY_ZOOM = 11.5;
const OVERVIEW_ZOOM = 1.6;

type Panel = Extract<MapView, { mode: "panel" }>;
type Padding = { top: number; bottom: number; left: number; right: number };

/** O mapa num painel da página (conversa e viagem): desliza até o slot, põe pinos e rota e move a câmera. */
export function createPanelView(stage: Stage, { frame, spin, markers, route }: MapParts) {
  let cameraTimer: ReturnType<typeof setTimeout> | undefined;

  /** Enquadra todos os pinos; um só, aproxima nele. */
  const fit = (v: Panel, points: MapPoint[], padding: Padding) => {
    const { map, reduced } = stage;
    const b = boundsOf(points);
    if (!map || !b || stage.applied !== v) return;
    const pitch = v.view3d ? DAY_PITCH : 0;
    const bearing = v.view3d ? DAY_BEARING : 0;
    const single = b[0][0] === b[1][0] && b[0][1] === b[1][1];
    if (single) ease(stage, { center: b[0], zoom: v.view3d ? 14.2 : 15, pitch, bearing, padding, duration: 650 });
    else map.fitBounds(b, { padding, maxZoom: 15.5, pitch, bearing, duration: reduced ? 0 : 650 });
  };

  /** Do globo inteiro até o destino, num mergulho contínuo; depois enquadra os pinos. */
  const dive = (v: Panel, points: MapPoint[], padding: Padding) => {
    if (!v.focus) return;
    const map = stage.map!;
    const target = { center: [v.focus.longitude, v.focus.latitude] as Coord, zoom: v.focus.zoom ?? CITY_ZOOM, pitch: 0, bearing: 0, padding };
    if (stage.reduced) {
      map.jumpTo(target);
      fit(v, points, padding);
      return;
    }
    map.flyTo({ ...target, duration: window.innerWidth < 768 ? 950 : 1500, curve: 1.4, essential: true });
    if (points.length) map.once("moveend", () => fit(v, points, padding));
  };

  /** Aproxima numa parada; no 3D, inclina e fica girando em volta dela. */
  const flyToStop = (v: Panel, stop: MapPoint | undefined, padding: Padding, duration: number) => {
    if (!stop) return;
    const map = stage.map!;
    const target = { center: [stop.longitude, stop.latitude] as Coord, zoom: v.view3d ? ORBIT_ZOOM : STOP_ZOOM, pitch: v.view3d ? ORBIT_PITCH : 0, padding };
    if (stage.reduced) {
      map.jumpTo(target);
      return;
    }
    if (v.view3d) map.once("moveend", spin.orbitWhenThere(v));
    map.flyTo({ ...target, duration, essential: true });
  };

  const moveCamera = (move: CameraMove, v: Panel, points: MapPoint[], padding: Padding) => {
    if (!stage.map || stage.applied !== v) return;
    const at = (id?: string) => points.find((p) => p.id === id);
    switch (move) {
      case "dive":
        return dive(v, points, padding);
      case "zoomTo":
        return flyToStop(v, at(v.zoomTo), padding, 850);
      case "orbit":
        return flyToStop(v, at(v.activeId), padding, 700);
      case "fit":
        return fit(v, points, padding);
      case "center": {
        const a = at(v.activeId);
        if (a) ease(stage, { center: [a.longitude, a.latitude], padding, duration: 550 });
      }
    }
  };

  return {
    show(v: Panel, { prev, modeChanged, first }: ViewChange) {
      markers.setPeek();
      frame.withSlot(v.slot, (slot) => {
        const { map } = stage;
        if (!map || stage.applied !== v) return;
        frame.goTo(slot, modeChanged && !first);

        // espaço coberto pelo caderno: as câmeras recebem esse padding explicitamente
        const wide = window.innerWidth >= 1024;
        const padding = { top: 48, bottom: 48, left: 48, right: (wide ? v.padRight ?? 0 : 0) + 48 };
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        const points = v.points ?? [];
        markers.setPins(points, v.zoomTo ?? v.activeId);
        markers.setFocus(points.length ? undefined : v.focus);
        route.draw(points, !!v.route, v.routeMode);

        // Câmera só depois que o quadro termina de deslizar: senão ela enquadra o tamanho antigo.
        const move = cameraMove(prev, v, modeChanged);
        const camera = () => moveCamera(move, v, points, padding);
        spin.start();
        if (modeChanged && !first) {
          // enquanto desliza: afasta para o globo inteiro; ao chegar, mergulha/enquadra
          ease(stage, { zoom: OVERVIEW_ZOOM, pitch: 0, bearing: 0, duration: GLIDE_MS });
          clearTimeout(cameraTimer);
          cameraTimer = setTimeout(camera, stage.reduced ? 0 : GLIDE_MS + 40);
        } else if (map.isMoving() && move === "dive") {
          clearTimeout(cameraTimer);
          cameraTimer = setTimeout(camera, 0);
        } else {
          camera();
        }
      });
    },
    dispose: () => clearTimeout(cameraTimer),
  };
}
