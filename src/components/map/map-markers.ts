import type { Marker } from "maplibre-gl";
import { planPins, type MapPoint } from "@/lib/map/points";
import type { MapFocus } from "@/lib/map/view";
import type { Stage } from "./stage";

/** O que fica espetado no mapa: o nome do destino, o ponto espiado na tela inicial e os pinos numerados (estilos em globals.css). */
export function createMarkers(stage: Stage) {
  const pins = new Map<string, Marker>();
  let focusMarker: Marker | null = null;
  let peekMarker: Marker | null = null;

  const makeMarker = (el: HTMLElement, at: MapFocus, anchor: "left" | "center" = "center") =>
    new stage.maplibre!.Marker({ element: el, anchor, offset: anchor === "left" ? [-8, 0] : [0, 0] })
      .setLngLat([at.longitude, at.latitude])
      .addTo(stage.map!);

  return {
    /** O destino, com o nome ao lado; sem argumento, tira. */
    setFocus(f?: MapFocus) {
      focusMarker?.remove();
      focusMarker = null;
      if (!f || !stage.map || !stage.maplibre) return;
      const el = document.createElement("div");
      el.className = "ta-marker";
      el.innerHTML = `<span class="ta-marker-dot"></span><span class="ta-marker-label"></span>`;
      (el.querySelector(".ta-marker-label") as HTMLElement).textContent = f.name;
      focusMarker = makeMarker(el, f, "left");
    },
    /** O lugar espiado num atalho da tela inicial; sem argumento, tira. */
    setPeek(f?: MapFocus) {
      peekMarker?.remove();
      peekMarker = null;
      if (!f || !stage.map || !stage.maplibre) return;
      const el = document.createElement("div");
      el.className = "ta-peek";
      el.innerHTML = `<span></span>`;
      peekMarker = makeMarker(el, f);
    },
    setPins(points: MapPoint[], activeId?: string) {
      if (!stage.map || !stage.maplibre) return;
      const plan = planPins(new Set(pins.keys()), points);
      for (const id of plan.remove) {
        pins.get(id)?.remove();
        pins.delete(id);
      }
      for (const { point: p, index: i, reuse } of plan.pins) {
        let m = reuse ? pins.get(p.id) : undefined;
        if (m) {
          // mesmo id, outro lugar (ex.: o hotel do dia muda com a base): o pino vai junto
          m.setLngLat([p.longitude, p.latitude]);
        } else {
          const el = document.createElement("div");
          el.className = "ta-pin";
          el.style.setProperty("--i", String(i));
          el.innerHTML = `<span class="ta-pin-num"></span><span class="ta-pin-name"></span>`;
          m = makeMarker(el, p);
          pins.set(p.id, m);
        }
        const el = m.getElement();
        (el.querySelector(".ta-pin-num") as HTMLElement).textContent = p.label ?? "";
        (el.querySelector(".ta-pin-name") as HTMLElement).textContent = p.name;
        el.classList.toggle("is-active", p.id === activeId);
        el.setAttribute("aria-label", p.name);
      }
    },
    dispose() {
      pins.forEach((m) => m.remove());
      focusMarker?.remove();
      peekMarker?.remove();
    },
  };
}

export type Markers = ReturnType<typeof createMarkers>;
