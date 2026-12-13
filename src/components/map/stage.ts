import type { Map as MLMap } from "maplibre-gl";
import type { MapView } from "@/lib/map/view";

export type Coord = [number, number];

/** O que as partes do mapa dividem enquanto ele está na tela. */
export type Stage = {
  /** o quadro: o elemento fixo que desliza pela página com o mapa dentro */
  box: HTMLElement;
  /** a pessoa pediu menos movimento: nada gira nem desliza, e a câmera pula direto */
  reduced: boolean;
  /** vazios até a biblioteca carregar e o mapa ser criado */
  maplibre: typeof import("maplibre-gl") | null;
  map: MLMap | null;
  /** a visão que está no mapa agora */
  applied: MapView | null;
  disposed: boolean;
};

/** Move a câmera com animação ou, com movimento reduzido, de uma vez. */
export const ease = ({ map, reduced }: Stage, opts: Parameters<MLMap["easeTo"]>[0]) =>
  reduced ? map!.jumpTo(opts as Parameters<MLMap["jumpTo"]>[0]) : map!.easeTo(opts);
