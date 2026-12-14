import type { StyleSpecification, ExpressionSpecification } from "maplibre-gl";
import type { Locale } from "@/lib/i18n/locale";
import type { Theme } from "@/lib/theme";

/**
 * Estilo "Editorial" do mapa: um só estilo do globo até a rua.
 * - Zoom baixo: contorno de continentes local (Natural Earth 110m via world-atlas) + paralelos e meridianos.
 *   Não depende de rede, então o globo aparece mesmo se os tiles falharem.
 * - Zoom alto: tiles vetoriais do OpenFreeMap (dados OpenStreetMap / OpenMapTiles), sem chave de API.
 */

// O MapLibre não lê variável CSS. `route`, `routeCasing`, `label` e `labelMuted` são os valores de
// --route, --bg, --ink e --muted em globals.css; a rota é conferida em globals.test.ts.
const PALETTE = {
  light: {
    sphere: "#E3E7EC",
    landLow: "#D9D2C5",
    coast: "rgba(10,21,51,0.78)",
    graticule: "rgba(10,21,51,0.14)",
    land: "#F2EDE4",
    water: "#CBD5E0",
    park: "#DCE2D5",
    residential: "rgba(10,21,51,0.035)",
    building: "rgba(10,21,51,0.07)",
    building3d: "#DDD6C8",
    roadMinor: "rgba(10,21,51,0.15)",
    roadMajor: "rgba(10,21,51,0.30)",
    boundary: "rgba(10,21,51,0.34)",
    label: "#0A1533",
    labelMuted: "#4E5E73",
    waterLabel: "#1E3D6E",
    halo: "rgba(245,241,234,0.9)",
    route: "#C66C27",
    routeCasing: "#F5F1EA",
  },
  dark: {
    sphere: "#0F1D42",
    landLow: "#1B325E",
    coast: "rgba(235,174,126,0.58)",
    graticule: "rgba(130,148,168,0.14)",
    land: "#0D1938",
    water: "#162A52",
    park: "#142744",
    residential: "rgba(242,236,227,0.03)",
    building: "rgba(242,236,227,0.06)",
    building3d: "#182950",
    roadMinor: "rgba(130,148,168,0.14)",
    roadMajor: "rgba(130,148,168,0.28)",
    boundary: "rgba(235,174,126,0.30)",
    label: "#F2ECE3",
    labelMuted: "#8E9FB3",
    waterLabel: "#9CB2CC",
    halo: "rgba(10,21,51,0.9)",
    route: "#EBAE7E",
    routeCasing: "#0A1533",
  },
} as const;

/** Nome no idioma do app, com o nome local de reserva. */
const nameIn = (locale: Locale): ExpressionSpecification => ["coalesce", ["get", `name:${locale}`], ["get", "name"]];
const zoom: ExpressionSpecification = ["zoom"];

/** Paralelos e meridianos a cada 15°, como linhas GeoJSON. */
export function graticule(step = 15): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (let lat = -75; lat <= 75; lat += step) {
    const coords: [number, number][] = [];
    for (let lng = -180; lng <= 180; lng += 3) coords.push([lng, lat]);
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });
  }
  for (let lng = -180; lng < 180; lng += step) {
    const coords: [number, number][] = [];
    for (let lat = -85; lat <= 85; lat += 3) coords.push([lng, lat]);
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });
  }
  return { type: "FeatureCollection", features };
}

export function editorialStyle(theme: Theme, locale: Locale = "pt"): StyleSpecification {
  const c = PALETTE[theme];
  const name = nameIn(locale);
  return {
    version: 8,
    projection: { type: "globe" },
    sky: theme === "dark" ? { "sky-color": "#1E3D6E", "atmosphere-blend": 0.35 } : { "atmosphere-blend": 0 },
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      // maxzoom baixo: acima disso os tiles são ampliados, sem recortar o mundo inteiro de novo
      // a cada zoom (no modo sem rede esses contornos aparecem até na escala da cidade)
      land: { type: "geojson", data: "/geo/land-110m.geojson", attribution: "Natural Earth", maxzoom: 6 },
      graticule: { type: "geojson", data: graticule(), maxzoom: 5 },
      // rota do dia (preenchida pelo MapStage)
      "ta-route": { type: "geojson", data: { type: "FeatureCollection", features: [] } },
      openmaptiles: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution:
          `<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank">OpenMapTiles</a> ${locale === "en" ? "Data from" : "Dados de"} <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>`,
      },
    },
    layers: [
      // fundo: "oceano" no globo, vira "terra" quando os tiles da cidade assumem
      {
        id: "background",
        type: "background",
        paint: { "background-color": ["interpolate", ["linear"], zoom, 4, c.sphere, 5.5, c.land] },
      },
      {
        id: "water",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "water",
        minzoom: 4,
        filter: ["!=", ["get", "brunnel"], "tunnel"],
        paint: { "fill-color": c.water, "fill-opacity": ["interpolate", ["linear"], zoom, 4, 0, 5.5, 1] },
      },
      {
        id: "park",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "park",
        minzoom: 8,
        paint: { "fill-color": c.park },
      },
      {
        id: "residential",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "landuse",
        minzoom: 10,
        filter: ["==", ["get", "class"], "residential"],
        paint: { "fill-color": c.residential },
      },
      {
        id: "waterway",
        type: "line",
        source: "openmaptiles",
        "source-layer": "waterway",
        minzoom: 8,
        paint: { "line-color": c.water, "line-width": ["interpolate", ["linear"], zoom, 8, 1, 14, 4] },
      },
      {
        id: "building",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 14,
        paint: { "fill-color": c.building },
      },
      {
        id: "building-3d",
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": c.building3d,
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 12],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.78,
        },
      },
      {
        id: "road-minor",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 11,
        filter: ["match", ["get", "class"], ["minor", "service", "tertiary"], true, false],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": c.roadMinor, "line-width": ["interpolate", ["exponential", 1.5], zoom, 11, 0.5, 18, 8] },
      },
      {
        id: "road-major",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 6,
        filter: ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary"], true, false],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": c.roadMajor, "line-width": ["interpolate", ["exponential", 1.5], zoom, 6, 0.5, 18, 12] },
      },
      {
        id: "boundary-country",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        minzoom: 4,
        filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]],
        paint: { "line-color": c.boundary, "line-width": 1, "line-dasharray": [3, 2] },
      },
      // globo "gravura": continentes locais + grade, somem conforme a cidade aparece
      {
        id: "graticule",
        type: "line",
        source: "graticule",
        maxzoom: 6,
        paint: { "line-color": c.graticule, "line-width": 1, "line-opacity": ["interpolate", ["linear"], zoom, 3, 1, 4.5, 0] },
      },
      {
        id: "land-low",
        type: "fill",
        source: "land",
        maxzoom: 7,
        paint: { "fill-color": c.landLow, "fill-opacity": ["interpolate", ["linear"], zoom, 4, 1, 5.5, 0] },
      },
      {
        id: "coast-low",
        type: "line",
        source: "land",
        maxzoom: 7,
        paint: {
          "line-color": c.coast,
          "line-width": ["interpolate", ["linear"], zoom, 1, 0.8, 4, 1.2],
          "line-opacity": ["interpolate", ["linear"], zoom, 4, 1, 5.5, 0],
        },
      },
      // rota do dia: um traço de "papel" por baixo e a linha tracejada do mar por cima
      {
        id: "route-casing",
        type: "line",
        source: "ta-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": c.routeCasing, "line-width": 7, "line-opacity": 0.9 },
      },
      {
        id: "route",
        type: "line",
        source: "ta-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": c.route, "line-width": 2.5, "line-dasharray": [2, 1.6] },
      },
      // rótulos
      {
        id: "water-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "water_name",
        minzoom: 8,
        layout: { "text-field": name, "text-font": ["Noto Sans Italic"], "text-size": 13, "text-letter-spacing": 0.1 },
        paint: { "text-color": c.waterLabel, "text-halo-color": c.halo, "text-halo-width": 1.2 },
      },
      {
        id: "place-neighbourhood",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        minzoom: 12,
        filter: ["match", ["get", "class"], ["suburb", "neighbourhood", "quarter"], true, false],
        layout: {
          "text-field": name,
          "text-font": ["Noto Sans Regular"],
          "text-size": 12,
          "text-transform": "uppercase",
          "text-letter-spacing": 0.12,
          "text-max-width": 8,
        },
        paint: { "text-color": c.labelMuted, "text-halo-color": c.halo, "text-halo-width": 1.2 },
      },
      {
        id: "place-town",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        minzoom: 7,
        filter: ["match", ["get", "class"], ["town", "village"], true, false],
        layout: { "text-field": name, "text-font": ["Noto Sans Regular"], "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": c.label, "text-halo-color": c.halo, "text-halo-width": 1.2 },
      },
      {
        id: "place-city",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        minzoom: 4.5,
        filter: ["==", ["get", "class"], "city"],
        layout: {
          "text-field": name,
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], zoom, 5, 12, 12, 18],
          "text-max-width": 8,
        },
        paint: { "text-color": c.label, "text-halo-color": c.halo, "text-halo-width": 1.4 },
      },
    ],
  };
}
