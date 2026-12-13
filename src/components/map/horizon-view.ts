import { HORIZON_CENTER, horizonGeometry, peekCamera, peekZoom } from "@/lib/map/geometry";
import type { MapView } from "@/lib/map/view";
import { GLIDE_MS } from "./map-frame";
import type { MapParts, ViewChange } from "./map-parts";
import { ease, type Coord, type Stage } from "./stage";

const RESIZE_SETTLE_MS = 150;

/** O quadro e o zoom do horizonte no tamanho atual da janela. */
export function horizonRect() {
  const g = horizonGeometry(window.innerWidth, window.innerHeight);
  return { rect: { top: g.top, left: 0, width: window.innerWidth, height: g.height }, zoom: g.zoom, g };
}

/** A tela inicial: o arco do globo girando no rodapé, que vira até o lugar espiado num atalho. */
export function createHorizonView(stage: Stage, { frame, spin, markers, route }: MapParts) {
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Ease de volta do espiar em andamento (limpo no moveend). */
  let leavingPeek = false;

  /** Globo em repouso na longitude atual: norte para cima, latitude de repouso, zoom do horizonte. */
  const restCamera = (zoom: number) => ({ center: [stage.map!.getCenter().lng, HORIZON_CENTER[1]] as Coord, zoom, bearing: 0 });

  return {
    show(v: Extract<MapView, { mode: "horizon" }>, { prev, modeChanged, first }: ViewChange) {
      const map = stage.map!;
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      markers.setPins([]);
      markers.setFocus();
      route.draw(undefined, false);
      const { rect, zoom, g } = horizonRect();
      frame.setRect(rect, !first && modeChanged);
      // gira pela geometria do arco: o ponto cai na faixa visível (no sul, de cabeça para baixo).
      // Sem faixa visível (telas baixas), peekCamera devolve null e o espiar fica desligado.
      const cam = v.peek ? peekCamera(v.peek, g, window.innerHeight) : null;
      if (v.peek && cam) {
        spin.stop();
        markers.setPeek(v.peek);
        ease(stage, { center: cam.center, bearing: cam.bearing, zoom: peekZoom(g, cam.center), duration: 750 });
        return;
      }
      markers.setPeek();
      if (modeChanged) ease(stage, { center: HORIZON_CENTER, zoom, bearing: 0, pitch: 0, duration: first ? 0 : GLIDE_MS });
      else if (prev?.mode === "horizon" && prev.peek) {
        // ao sair do espiar: norte para cima e de volta à latitude de repouso, onde o giro continua
        leavingPeek = true;
        map.once("moveend", () => (leavingPeek = false));
        ease(stage, { ...restCamera(zoom), duration: GLIDE_MS });
      }
      spin.start();
    },
    /** A janela mudou de tamanho. `showAgain` refaz a visão atual do zero. */
    resize(showAgain: (v: MapView) => void) {
      const { map, applied } = stage;
      if (!map || applied?.mode !== "horizon") return;
      const { rect, zoom } = horizonRect();
      frame.setRect(rect, false);
      clearTimeout(resizeTimer);
      if (applied.peek) {
        // o giro do espiar depende do tamanho da tela; junta os eventos para não reiniciar o ease a cada um
        resizeTimer = setTimeout(() => stage.applied?.mode === "horizon" && showAgain(stage.applied), RESIZE_SETTLE_MS);
        return;
      }
      // globo girado ou saída do espiar em andamento: repõe o repouso; senão, só o zoom (preserva o arrasto)
      if (map.getBearing() !== 0 || leavingPeek) map.jumpTo(restCamera(zoom));
      else map.setZoom(zoom);
    },
    dispose: () => clearTimeout(resizeTimer),
  };
}
