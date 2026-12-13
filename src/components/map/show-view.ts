import type { MapView } from "@/lib/map/view";
import { createHorizonView } from "./horizon-view";
import type { MapParts } from "./map-parts";
import { createPanelView } from "./panel-view";
import type { Stage } from "./stage";

/** Leva o mapa de uma visão a outra e o mantém no lugar quando a janela muda ou a página rola. */
export function createViews(stage: Stage, parts: MapParts) {
  const horizon = createHorizonView(stage, parts);
  const panel = createPanelView(stage, parts);

  const setInteractive = (on: boolean) => {
    const map = stage.map!;
    [map.dragPan, map.scrollZoom, map.doubleClickZoom, map.touchZoomRotate, map.dragRotate, map.touchPitch, map.keyboard].forEach((h) =>
      on ? h.enable() : h.disable(),
    );
    if (!on) map.dragPan.enable(); // no horizonte, arrastar gira o globo; a rolagem da página continua livre
  };

  const show = (v: MapView, first = false) => {
    if (!stage.map) return;
    const prev = stage.applied;
    stage.applied = v;
    parts.spin.cancelOrbit();
    parts.frame.unwatchSlot();
    setInteractive(v.mode === "panel");
    const modeChanged = !prev || prev.mode !== v.mode || (prev.mode === "panel" && v.mode === "panel" && prev.slot !== v.slot);
    if (v.mode === "horizon") horizon.show(v, { prev, modeChanged, first });
    else panel.show(v, { prev, modeChanged, first });
  };

  return {
    show,
    onResize() {
      if (stage.applied?.mode === "panel") parts.frame.track();
      else horizon.resize(show);
    },
    onScroll() {
      if (stage.applied?.mode === "panel") parts.frame.track();
    },
    dispose() {
      panel.dispose();
      horizon.dispose();
    },
  };
}
