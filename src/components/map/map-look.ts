import type { Map as MLMap } from "maplibre-gl";
import type { Locale } from "@/lib/i18n/locale";
import { editorialStyle } from "@/lib/map/style";
import { currentTheme } from "@/lib/theme";
import type { RouteLine } from "./route-line";
import type { Stage } from "./stage";

/** A aparência do mapa: o estilo no tema e no idioma da tela, e o que mostrar quando os detalhes da cidade não chegam. */
export function createLook(stage: Stage, route: RouteLine, getLocale: () => Locale) {
  let tilesFailed = false;

  const style = () => editorialStyle(currentTheme(), getLocale());

  // Sem os tiles da cidade (rede bloqueada, serviço fora), mantém o contorno dos
  // continentes em todos os zooms: o mapa nunca fica em branco.
  const offline = () => {
    const { map } = stage;
    if (!map || tilesFailed) return;
    tilesFailed = true;
    for (const id of ["land-low", "coast-low"]) map.setLayerZoomRange(id, 0, 24);
    map.setPaintProperty("land-low", "fill-opacity", 1);
    map.setPaintProperty("coast-low", "line-opacity", 1);
    map.setPaintProperty("background", "background-color", currentTheme() === "dark" ? "#1D1B16" : "#E9E1D2");
  };

  return {
    style,
    watchErrors(map: MLMap) {
      map.on("error", (e) => {
        const err = e as unknown as { sourceId?: string; error?: { message?: string } };
        if (err.sourceId === "openmaptiles" || /openfreemap/.test(err.error?.message ?? "")) offline();
        else console.warn("[mapa]", err.error?.message ?? e);
      });
    },
    /** O tema ou o idioma mudou: refaz o estilo no mesmo mapa e, quando ele assenta, devolve o contorno e a rota. */
    restyle() {
      const { map } = stage;
      if (!map) return;
      const wasOffline = tilesFailed;
      map.setStyle(style());
      map.once("idle", () => {
        tilesFailed = false;
        if (wasOffline) offline();
        route.restore();
      });
    },
  };
}
