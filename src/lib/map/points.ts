export type MapPoint = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  /** texto curto no pino, ex.: "1" */
  label?: string;
  /** pino avulso (ex.: o bairro espiado no cartão): aparece no mapa, mas não entra no traçado */
  offRoute?: boolean;
};

type Coord = [number, number];

const onRoute = (points: MapPoint[]) => points.filter((p) => !p.offRoute);

export function routeToGeoJSON(all: MapPoint[]): GeoJSON.FeatureCollection {
  const points = onRoute(all);
  if (points.length < 2) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: points.map((p) => [p.longitude, p.latitude]) },
      },
    ],
  };
}

export function boundsOf(points: MapPoint[]): [Coord, Coord] | null {
  if (!points.length) return null;
  const lngs = points.map((p) => p.longitude);
  const lats = points.map((p) => p.latitude);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

/** Os primeiros `t` (0–1) do comprimento de uma linha — usado para "desenhar" a rota. */
export function partialLine(coords: Coord[], t: number): Coord[] {
  if (t <= 0 || coords.length < 2) return coords.slice(0, 1);
  if (t >= 1) return coords;
  const seg = coords.slice(1).map((c, i) => Math.hypot(c[0] - coords[i][0], c[1] - coords[i][1]));
  let remaining = seg.reduce((a, b) => a + b, 0) * t;
  const out: Coord[] = [coords[0]];
  for (let i = 0; i < seg.length; i++) {
    if (remaining >= seg[i]) {
      out.push(coords[i + 1]);
      remaining -= seg[i];
      continue;
    }
    const f = remaining / seg[i];
    const [a, b] = [coords[i], coords[i + 1]];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    break;
  }
  return out;
}

/** A rota desenhada (`drawn`, [lng, lat]) já é a destes pontos? Então não precisa redesenhar. */
export function sameRoute(drawn: Coord[], all: MapPoint[]): boolean {
  const points = onRoute(all);
  return drawn.length === points.length && drawn.length > 0 && points.every((p, i) => drawn[i][0] === p.longitude && drawn[i][1] === p.latitude);
}

/**
 * O que fazer com os pinos já no mapa (por id): remover os que saíram e, na ordem dos pontos, um pino por id —
 * criado ou reaproveitado. O reaproveitado tem de ir para as coordenadas novas (ex.: o hotel "stay" muda com a base).
 */
export function planPins(have: Set<string>, points: MapPoint[]): { remove: string[]; pins: { point: MapPoint; index: number; reuse: boolean }[] } {
  const want = new Set(points.map((p) => p.id));
  const seen = new Set<string>();
  const pins: { point: MapPoint; index: number; reuse: boolean }[] = [];
  points.forEach((point, index) => {
    if (seen.has(point.id)) return;
    seen.add(point.id);
    pins.push({ point, index, reuse: have.has(point.id) });
  });
  return { remove: [...have].filter((id) => !want.has(id)), pins };
}
