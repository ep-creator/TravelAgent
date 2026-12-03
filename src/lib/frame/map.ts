import type { MapPoint } from "@/lib/map/points";
import type { MapView } from "@/lib/map/view";
import type { Stay } from "@/lib/sources/stays";
import type { Base, StayArea, TripFrame } from "./schema";

/** Um bairro ou hotel do cartão para onde o mapa espia. */
export type FramePeek = { id: string; name: string; latitude: number; longitude: number };

/**
 * O mapa do chat com esqueleto: as bases numeradas na ordem da viagem, ligadas pela rota.
 * Com `peek`, o ponto espiado entra fora do traçado e a câmera aproxima nele.
 */
export function frameMapView(frame: TripFrame, slot: string, peek?: FramePeek): Extract<MapView, { mode: "panel" }> {
  const points: MapPoint[] = frame.bases.map((b, i) => ({
    id: b.id,
    name: b.name,
    latitude: b.latitude,
    longitude: b.longitude,
    label: String(i + 1),
  }));
  if (peek) points.push({ ...peek, offRoute: true });
  return { mode: "panel", slot, points, route: true, routeMode: "road", ...(peek && { zoomTo: peek.id }) };
}

export function areaPeek(base: Base, area: StayArea): FramePeek {
  return { id: `${base.id}:${area.name}`, name: area.name, latitude: area.latitude, longitude: area.longitude };
}

/** Hotel sem as duas coordenadas espia o bairro dele. */
export function stayPeek(base: Base, area: StayArea, stay: Stay): FramePeek {
  const own = stay.latitude !== undefined && stay.longitude !== undefined;
  return {
    id: `${base.id}:${area.name}:${stay.name}`,
    name: stay.name,
    latitude: own ? stay.latitude! : area.latitude,
    longitude: own ? stay.longitude! : area.longitude,
  };
}

/**
 * No blur, o peek continua se o foco foi para outro elemento do mesmo bloco de bairro
 * (ex.: de "Ficar aqui" para o "Escolher" de um hotel dele): evita a câmera ir e voltar.
 */
export function keepsPeek(block: { contains(node: never): boolean } | null, next: unknown): boolean {
  return !!block && next != null && block.contains(next as never);
}
