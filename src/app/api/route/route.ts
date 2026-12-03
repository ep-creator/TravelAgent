import { fetchRoadRoute, type LngLat } from "@/lib/map/routing";

const MAX_WAYPOINTS = 15;

function parseCoords(raw: string | null): LngLat[] | null {
  if (!raw) return null;
  const parts = raw.split(";").filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_WAYPOINTS) return null;
  const out: LngLat[] = [];
  for (const part of parts) {
    const [lngS, latS, extra] = part.split(",");
    if (extra !== undefined) return null;
    const lng = Number(lngS);
    const lat = Number(latS);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
    out.push([lng, lat]);
  }
  return out;
}

/** Retorna a geometria rodoviária (OSRM) entre bases consecutivas para o mapa da viagem. */
export async function GET(req: Request) {
  const coordsParam = new URL(req.url).searchParams.get("coords");
  const waypoints = parseCoords(coordsParam);
  if (!waypoints) {
    return Response.json({ error: "Parâmetro coords inválido (use 2 a 15 pares lng,lat separados por ;)." }, { status: 400 });
  }
  const coordinates = await fetchRoadRoute(waypoints);
  return Response.json(
    { coordinates },
    { headers: { "cache-control": "public, max-age=86400" } },
  );
}
