import type { Locale } from "@/lib/i18n/locale";
import { HORIZON_CENTER } from "@/lib/map/geometry";
import { getMapView, subscribeMapView } from "@/lib/map/view";
import { subscribeTheme } from "@/lib/theme";
import { horizonRect } from "./horizon-view";
import { createIdleSpin } from "./idle-spin";
import { createFrame } from "./map-frame";
import { createLook } from "./map-look";
import { createMarkers } from "./map-markers";
import { createRouteLine } from "./route-line";
import { createViews } from "./show-view";
import type { Stage } from "./stage";

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Mount = {
  /** o quadro que desliza pela página */
  box: HTMLElement;
  /** onde o MapLibre desenha, dentro do quadro */
  canvasBox: HTMLElement;
  getLocale: () => Locale;
  /** a biblioteca não carregou ou a placa de vídeo não deixou criar o mapa */
  onFail: () => void;
};

/**
 * Cria o mapa e o liga à página: a visão que as telas pedem, o tema, a janela, a rolagem e a aba escondida.
 * Devolve `restyle` (o idioma mudou) e `dispose` (desliga tudo).
 */
export function mountMap({ box, canvasBox, getLocale, onFail }: Mount) {
  const stage: Stage = { box, reduced: prefersReducedMotion(), maplibre: null, map: null, applied: null, disposed: false };
  const frame = createFrame(stage);
  const spin = createIdleSpin(stage);
  const markers = createMarkers(stage);
  const route = createRouteLine(stage);
  const views = createViews(stage, { frame, spin, markers, route });
  const look = createLook(stage, route, getLocale);
  let unsubTheme = () => {};

  const create = async () => {
    try {
      stage.maplibre = await import("maplibre-gl");
    } catch {
      return onFail();
    }
    if (stage.disposed) return;
    // O worker do MapLibre é servido de /public (copiado por scripts/copy-maplibre-worker.mjs).
    stage.maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

    const { rect, zoom } = horizonRect();
    frame.setRect(rect, false);
    try {
      stage.map = new stage.maplibre.Map({
        container: canvasBox, // o MapLibre força position:relative no container; quem é fixed é o box de fora
        style: look.style(),
        center: HORIZON_CENTER,
        zoom,
        pixelRatio: Math.min(window.devicePixelRatio || 1, window.innerWidth < 768 ? 1.25 : 1.5),
        attributionControl: { compact: true },
        dragRotate: true,
        pitchWithRotate: true,
        maxPitch: 70,
        renderWorldCopies: false,
        fadeDuration: 150,
      });
    } catch {
      return onFail();
    }
    const { map } = stage;

    map.on("load", () => {
      views.show(getMapView(), true);
      box.dataset.ready = "true";
      spin.start();
    });
    look.watchErrors(map);
    map.on("mousedown", spin.pause);
    map.on("touchstart", spin.pause);
    map.on("wheel", spin.pause);
    frame.followBox();
    unsubTheme = subscribeTheme(look.restyle);
    spin.start();
  };
  void create();

  const onVisibilityChange = () => {
    if (document.hidden) spin.stop();
    else spin.start();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  const unsubView = subscribeMapView(() => views.show(getMapView()));
  window.addEventListener("resize", views.onResize);
  window.addEventListener("scroll", views.onScroll, { passive: true });

  return {
    restyle: look.restyle,
    dispose() {
      stage.disposed = true;
      spin.dispose();
      route.dispose();
      frame.dispose();
      views.dispose();
      unsubView();
      unsubTheme();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", views.onResize);
      window.removeEventListener("scroll", views.onScroll);
      markers.dispose();
      stage.map?.remove();
    },
  };
}
