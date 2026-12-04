"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MLMap, Marker } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { HORIZON_CENTER, horizonGeometry, peekCamera, peekZoom } from "@/lib/map/geometry";
import { cameraMove, DAY_BEARING, DAY_PITCH, ORBIT_PITCH, ORBIT_ZOOM, STOP_ZOOM } from "@/lib/map/camera";
import { findSlot, isUsableRect } from "@/lib/map/slot";
import { boundsOf, partialLine, planPins, routeToGeoJSON, type MapPoint } from "@/lib/map/points";
import { editorialStyle } from "@/lib/map/style";
import { useLocale, useT } from "@/lib/i18n/client";
import { getMapView, subscribeMapView, type MapFocus, type MapView } from "@/lib/map/view";
import { currentTheme, subscribeTheme } from "@/lib/theme";

const SPIN_DEG_PER_SEC = 2.5;
const ORBIT_DEG_PER_SEC = 10;
const GLIDE_MS = 480;
const RESIZE_SETTLE_MS = 150;
const ROUTE_DRAW_MS = 750;
const CITY_ZOOM = 11.5;
const OVERVIEW_ZOOM = 1.6;
const MAX_ROAD_CACHE = 50;
const roadRouteCache = new Map<string, Coord[]>();

function setRoadCache(key: string, coords: Coord[]) {
  if (roadRouteCache.size >= MAX_ROAD_CACHE) {
    const oldest = roadRouteCache.keys().next().value;
    if (oldest !== undefined) roadRouteCache.delete(oldest);
  }
  roadRouteCache.set(key, coords);
}

type Rect = { top: number; left: number; width: number; height: number };
type Coord = [number, number];

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Um único mapa MapLibre para o app todo (fica no layout e sobrevive à navegação).
 * - Na tela inicial, é o arco do globo girando no horizonte.
 * - Nas outras telas, desliza até o elemento `#slot` que a página reservou e, de lá,
 *   mergulha até o destino, mostra pinos e desenha a rota do dia.
 */
export function MapStage() {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const locale = useLocale();
  const t = useT();
  // o mapa é criado uma vez (no layout); o idioma dos rótulos vem desta ref e muda via restyleRef
  const localeRef = useRef(locale);
  const restyleRef = useRef<() => void>(() => {});

  useEffect(() => {
    const box = boxRef.current;
    const canvasBox = canvasRef.current;
    if (!box || !canvasBox) return;

    const reduced = prefersReducedMotion();
    let maplibre: typeof import("maplibre-gl") | null = null;
    let map: MLMap | null = null;
    let disposed = false;
    let raf = 0;
    let lastFrame = 0;
    let pausedUntil = 0;
    let applied: MapView | null = null;
    let tilesFailed = false;
    let slotObserver: ResizeObserver | null = null;
    let slotWait = 0;
    let routeAnim = 0;
    let routeCoords: Coord[] = [];
    let lastRouteKey = "";
    let routeAbort: AbortController | null = null;
    let orbiting = false;
    let orbitGen = 0;
    let glideTimer: ReturnType<typeof setTimeout> | undefined;
    let cameraTimer: ReturnType<typeof setTimeout> | undefined;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let pauseTimer: ReturnType<typeof setTimeout> | undefined;
    /** Ease de volta do espiar em andamento (limpo no moveend). */
    let leavingPeek = false;
    const pins = new Map<string, Marker>();
    let focusMarker: Marker | null = null;
    let peekMarker: Marker | null = null;
    let boxObserver: ResizeObserver | null = null;
    let unsubTheme = () => {};

    // ---------- posição do quadro ----------

    // só redimensiona o canvas com o quadro num tamanho utilizável (0×0 quebra o globo)
    const safeResize = () => {
      if (map && isUsableRect(box.getBoundingClientRect())) map.resize();
    };

    const setRect = (r: Rect, animate: boolean) => {
      if (!isUsableRect(r)) return;
      box.classList.toggle("is-gliding", animate && !reduced);
      Object.assign(box.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
      clearTimeout(glideTimer);
      glideTimer = setTimeout(() => box.classList.remove("is-gliding"), GLIDE_MS + 50);
      // sem deslize, o canvas precisa do tamanho novo AGORA: a câmera enquadra logo em seguida
      if (!animate || reduced) safeResize();
    };

    const horizonRect = () => {
      const g = horizonGeometry(window.innerWidth, window.innerHeight);
      return { rect: { top: g.top, left: 0, width: window.innerWidth, height: g.height }, zoom: g.zoom, g };
    };

    const slotRect = (slot: HTMLElement): Rect => {
      const r = slot.getBoundingClientRect();
      return { top: r.top, left: r.left, width: r.width, height: r.height };
    };

    /**
     * Espera a página montar o elemento do slot (a navegação acontece depois do setMapView).
     * `slot` pode listar vários ids separados por espaço: vale o primeiro visível
     * (ex.: o painel lateral no computador, a faixa do topo no celular).
     */
    const withSlot = (slot: string, cb: (el: HTMLElement) => void) => {
      cancelAnimationFrame(slotWait);
      let tries = 0;
      const look = () => {
        const el = findSlot(slot, document);
        if (el) return cb(el);
        if (++tries < 180) slotWait = requestAnimationFrame(look);
      };
      look();
    };

    // ---------- acompanhar o slot ----------
    // O quadro é `fixed`; o slot mora na página. Ao rolar, redimensionar, cruzar o ponto de
    // quebra (painel ↔ faixa do celular) ou trocar de página com o mesmo slot, procura de novo
    // o slot visível e reposiciona o quadro. Um caminho só para todos esses casos.
    let watched: HTMLElement | null = null;
    let trackRaf = 0;
    const track = () => {
      cancelAnimationFrame(trackRaf);
      trackRaf = requestAnimationFrame(() => {
        const v = applied;
        if (!map || !v || v.mode !== "panel") return;
        const el = findSlot(v.slot, document);
        if (!el) return; // escondido por enquanto (aba em segundo plano, impressão): mantém onde está
        if (el !== watched) watchSlot(el);
        setRect(slotRect(el), false);
      });
    };
    const watchSlot = (el: HTMLElement) => {
      slotObserver?.disconnect();
      watched = el;
      slotObserver = new ResizeObserver(track);
      slotObserver.observe(el);
    };

    // ---------- giro ocioso (RAF sob demanda) ----------

    const shouldSpin = () => {
      const v = getMapView();
      if (reduced) return false;
      if (v.mode === "horizon") return !v.peek;
      return !v.focus && !v.points?.length;
    };

    const needsLoop = () => !disposed && !document.hidden && !reduced && ((orbiting && applied?.mode === "panel" && !!applied.view3d) || shouldSpin());

    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      lastFrame = 0;
    };

    const startLoop = () => {
      if (raf || !map || !needsLoop()) return;
      const now = performance.now();
      if (now < pausedUntil) {
        clearTimeout(pauseTimer);
        pauseTimer = setTimeout(startLoop, Math.max(0, pausedUntil - now) + 20);
        return;
      }
      lastFrame = now;
      raf = requestAnimationFrame(spin);
    };

    const spin = (t: number) => {
      raf = 0;
      if (!map || !needsLoop()) return;
      if (t < pausedUntil) {
        clearTimeout(pauseTimer);
        pauseTimer = setTimeout(startLoop, Math.max(0, pausedUntil - t) + 20);
        return;
      }
      const dt = lastFrame ? Math.min(t - lastFrame, 100) / 1000 : 0;
      lastFrame = t;
      if (orbiting && applied?.mode === "panel" && applied.view3d && !reduced) {
        if (!map.isMoving()) {
          map.setBearing((map.getBearing() + ORBIT_DEG_PER_SEC * dt) % 360);
        }
        raf = requestAnimationFrame(spin);
        return;
      }
      if (!shouldSpin()) return;
      if (!map.isMoving()) {
        const c = map.getCenter();
        map.setCenter([c.lng + SPIN_DEG_PER_SEC * dt, c.lat]);
      }
      raf = requestAnimationFrame(spin);
    };

    // ---------- marcadores ----------

    const makeMarker = (el: HTMLElement, at: MapFocus, anchor: "left" | "center" = "center") =>
      new maplibre!.Marker({ element: el, anchor, offset: anchor === "left" ? [-8, 0] : [0, 0] })
        .setLngLat([at.longitude, at.latitude])
        .addTo(map!);

    const setFocusMarker = (f?: MapFocus) => {
      focusMarker?.remove();
      focusMarker = null;
      if (!f || !map || !maplibre) return;
      const el = document.createElement("div");
      el.className = "ta-marker";
      el.innerHTML = `<span class="ta-marker-dot"></span><span class="ta-marker-label"></span>`;
      (el.querySelector(".ta-marker-label") as HTMLElement).textContent = f.name;
      focusMarker = makeMarker(el, f, "left");
    };

    const setPeekMarker = (f?: MapFocus) => {
      peekMarker?.remove();
      peekMarker = null;
      if (!f || !map || !maplibre) return;
      const el = document.createElement("div");
      el.className = "ta-peek";
      el.innerHTML = `<span></span>`;
      peekMarker = makeMarker(el, f);
    };

    const setPins = (points: MapPoint[], activeId?: string) => {
      if (!map || !maplibre) return;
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
    };

    // ---------- rota ----------

    const routeSource = () => map?.getSource("ta-route") as GeoJSONSource | undefined;

    const animateCoords = (coords: Coord[], line: GeoJSON.FeatureCollection) => {
      routeCoords = coords;
      const src = routeSource();
      if (!src) return;
      if (coords.length < 2 || reduced) return src.setData(line);
      const start = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - start) / ROUTE_DRAW_MS);
        const eased = 1 - Math.pow(1 - k, 3);
        src.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: partialLine(coords, eased) } });
        if (k < 1) routeAnim = requestAnimationFrame(step);
      };
      routeAnim = requestAnimationFrame(step);
    };

    const drawRoute = (points: MapPoint[] | undefined, show: boolean, mode: "straight" | "road" = "straight") => {
      const onRoutePts = (points ?? []).filter((p) => !p.offRoute);
      const key = show && onRoutePts.length >= 2
        ? `${mode}:${onRoutePts.map((p) => `${p.longitude.toFixed(4)},${p.latitude.toFixed(4)}`).join(";")}`
        : "";
      if (key === lastRouteKey) return;
      lastRouteKey = key;
      cancelAnimationFrame(routeAnim);
      routeAbort?.abort();
      routeAbort = null;

      const straightLine = show && onRoutePts.length >= 2 ? routeToGeoJSON(onRoutePts) : routeToGeoJSON([]);
      const straightCoords = ((straightLine.features[0]?.geometry as GeoJSON.LineString | undefined)?.coordinates as Coord[]) ?? [];
      if (!show || onRoutePts.length < 2) {
        routeCoords = [];
        routeSource()?.setData(straightLine);
        return;
      }

      if (mode === "road") {
        const coordsParam = onRoutePts.map((p) => `${p.longitude},${p.latitude}`).join(";");
        const cached = roadRouteCache.get(coordsParam);
        if (cached && cached.length >= 2) {
          const roadLine: GeoJSON.FeatureCollection = {
            type: "FeatureCollection",
            features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: cached } }],
          };
          animateCoords(cached, roadLine);
          return;
        }
        // Desenha a linha reta imediatamente enquanto busca a rota real por estradas
        routeCoords = straightCoords;
        routeSource()?.setData(straightLine);
        const controller = new AbortController();
        routeAbort = controller;
        fetch(`/api/route?coords=${encodeURIComponent(coordsParam)}`, { signal: controller.signal })
          .then((r) => (r.ok ? (r.json() as Promise<{ coordinates?: Coord[] }>) : null))
          .then((data) => {
            if (controller.signal.aborted || lastRouteKey !== key || !data?.coordinates || data.coordinates.length < 2) return;
            setRoadCache(coordsParam, data.coordinates);
            const roadLine: GeoJSON.FeatureCollection = {
              type: "FeatureCollection",
              features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: data.coordinates } }],
            };
            animateCoords(data.coordinates, roadLine);
          })
          .catch(() => {});
        return;
      }

      animateCoords(straightCoords, straightLine);
    };

    // ---------- câmera ----------

    const setInteractive = (on: boolean) => {
      if (!map) return;
      [map.dragPan, map.scrollZoom, map.doubleClickZoom, map.touchZoomRotate, map.dragRotate, map.touchPitch, map.keyboard].forEach((h) =>
        on ? h.enable() : h.disable(),
      );
      if (!on) map.dragPan.enable(); // no horizonte, arrastar gira o globo; a rolagem da página continua livre
    };

    /** Globo em repouso na longitude atual: norte para cima, latitude de repouso, zoom do horizonte. */
    const restCamera = (zoom: number) => ({ center: [map!.getCenter().lng, HORIZON_CENTER[1]] as Coord, zoom, bearing: 0 });

    const ease = (opts: Parameters<MLMap["easeTo"]>[0]) =>
      reduced ? map!.jumpTo(opts as Parameters<MLMap["jumpTo"]>[0]) : map!.easeTo(opts);

    const applyView = (v: MapView, opts: { first?: boolean } = {}) => {
      if (!map) return;
      const prev = applied;
      applied = v;
      orbiting = false;
      orbitGen++;
      const modeChanged = !prev || prev.mode !== v.mode || (prev.mode === "panel" && v.mode === "panel" && prev.slot !== v.slot);
      slotObserver?.disconnect();
      slotObserver = null;

      if (v.mode === "horizon") {
        setInteractive(false);
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        setPins([]);
        setFocusMarker();
        drawRoute(undefined, false);
        const { rect, zoom, g } = horizonRect();
        setRect(rect, !opts.first && modeChanged);
        // gira pela geometria do arco: o ponto cai na faixa visível (no sul, de cabeça para baixo).
        // Sem faixa visível (telas baixas), peekCamera devolve null e o espiar fica desligado.
        const cam = v.peek ? peekCamera(v.peek, g, window.innerHeight) : null;
        if (v.peek && cam) {
          stopLoop();
          setPeekMarker(v.peek);
          ease({ center: cam.center, bearing: cam.bearing, zoom: peekZoom(g, cam.center), duration: 750 });
        } else {
          setPeekMarker();
          if (modeChanged) ease({ center: HORIZON_CENTER, zoom, bearing: 0, pitch: 0, duration: opts.first ? 0 : GLIDE_MS });
          else if (prev?.mode === "horizon" && prev.peek) {
            // ao sair do espiar: norte para cima e de volta à latitude de repouso, onde o giro continua
            leavingPeek = true;
            map.once("moveend", () => (leavingPeek = false));
            ease({ ...restCamera(zoom), duration: GLIDE_MS });
          }
          startLoop();
        }
        return;
      }

      setPeekMarker();
      setInteractive(true);
      withSlot(v.slot, (slot) => {
        if (!map || applied !== v) return;
        setRect(slotRect(slot), modeChanged && !opts.first);
        watchSlot(slot);

        // espaço coberto pelo caderno: as câmeras recebem esse padding explicitamente
        const wide = window.innerWidth >= 1024;
        const pad = { top: 48, bottom: 48, left: 48, right: (wide ? v.padRight ?? 0 : 0) + 48 };
        map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        const points = v.points ?? [];
        setPins(points, v.zoomTo ?? v.activeId);
        setFocusMarker(points.length ? undefined : v.focus);
        drawRoute(points, !!v.route, v.routeMode);

        const b = boundsOf(points);
        const dayPitch = v.view3d ? DAY_PITCH : 0;
        const dayBearing = v.view3d ? DAY_BEARING : 0;
        const fit = () => {
          if (!map || !b || applied !== v) return;
          const single = b[0][0] === b[1][0] && b[0][1] === b[1][1];
          if (single) ease({ center: b[0], zoom: v.view3d ? 14.2 : 15, pitch: dayPitch, bearing: dayBearing, padding: pad, duration: 650 });
          else map.fitBounds(b, { padding: pad, maxZoom: 15.5, pitch: dayPitch, bearing: dayBearing, duration: reduced ? 0 : 650 });
        };
        const move = cameraMove(prev, v, modeChanged);
        const newFocus = move === "dive";

        // Câmera só depois que o quadro termina de deslizar: senão ela enquadra o tamanho antigo.
        const camera = () => {
          if (!map || applied !== v) return;
          const at = (id?: string) => points.find((p) => p.id === id);
          switch (move) {
            case "dive": {
              // do globo inteiro até o destino, num mergulho contínuo; depois enquadra os pinos
              if (!v.focus) return;
              const target: Coord = [v.focus.longitude, v.focus.latitude];
              const zoom = v.focus.zoom ?? CITY_ZOOM;
              if (reduced) {
                map.jumpTo({ center: target, zoom, pitch: 0, bearing: 0, padding: pad });
                fit();
              } else {
                const diveDuration = window.innerWidth < 768 ? 950 : 1500;
                map.flyTo({ center: target, zoom, pitch: 0, bearing: 0, padding: pad, duration: diveDuration, curve: 1.4, essential: true });
                if (b) map.once("moveend", fit);
              }
              return;
            }
            case "zoomTo":
            case "orbit": {
              // aproxima na atividade (e no modo 3D do dia inclina e inicia órbita lenta 360°)
              const targetId = move === "zoomTo" ? v.zoomTo : v.activeId;
              const a = at(targetId);
              if (!a) return;
              const opts = {
                center: [a.longitude, a.latitude] as Coord,
                zoom: v.view3d ? ORBIT_ZOOM : STOP_ZOOM,
                pitch: v.view3d ? ORBIT_PITCH : 0,
                padding: pad,
              };
              if (reduced) {
                map.jumpTo(opts);
              } else {
                const gen = ++orbitGen;
                if (v.view3d) {
                  map.once("moveend", () => {
                    if (orbitGen === gen && applied === v && !reduced && performance.now() >= pausedUntil) {
                      orbiting = true;
                      startLoop();
                    }
                  });
                }
                map.flyTo({ ...opts, duration: move === "orbit" ? 700 : 850, essential: true });
              }
              return;
            }
            case "fit":
              return fit();
            case "center": {
              const a = at(v.activeId);
              if (a) ease({ center: [a.longitude, a.latitude], padding: pad, duration: 550 });
              return;
            }
          }
        };

        startLoop();
        if (modeChanged && !opts.first) {
          // enquanto desliza: afasta para o globo inteiro; ao chegar, mergulha/enquadra
          ease({ zoom: OVERVIEW_ZOOM, pitch: 0, bearing: 0, duration: GLIDE_MS });
          clearTimeout(cameraTimer);
          cameraTimer = setTimeout(camera, reduced ? 0 : GLIDE_MS + 40);
        } else if (map.isMoving() && newFocus) {
          clearTimeout(cameraTimer);
          cameraTimer = setTimeout(camera, 0);
        } else {
          camera();
        }
      });
    };

    // ---------- montagem ----------

    (async () => {
      try {
        maplibre = await import("maplibre-gl");
      } catch {
        return setFailed(true);
      }
      if (disposed) return;
      // O worker do MapLibre é servido de /public (copiado por scripts/copy-maplibre-worker.mjs).
      maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

      const { rect, zoom } = horizonRect();
      setRect(rect, false);
      try {
        map = new maplibre.Map({
          container: canvasBox, // o MapLibre força position:relative no container; quem é fixed é o box de fora
          style: editorialStyle(currentTheme(), localeRef.current),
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
        return setFailed(true);
      }

      map.on("load", () => {
        applyView(getMapView(), { first: true });
        box.dataset.ready = "true";
        startLoop();
      });

      // Sem os tiles da cidade (rede bloqueada, serviço fora), mantém o contorno dos
      // continentes em todos os zooms: o mapa nunca fica em branco.
      const offline = () => {
        if (!map || tilesFailed) return;
        tilesFailed = true;
        for (const id of ["land-low", "coast-low"]) map.setLayerZoomRange(id, 0, 24);
        map.setPaintProperty("land-low", "fill-opacity", 1);
        map.setPaintProperty("coast-low", "line-opacity", 1);
        map.setPaintProperty("background", "background-color", currentTheme() === "dark" ? "#1D1B16" : "#E9E1D2");
      };
      map.on("error", (e) => {
        const err = e as unknown as { sourceId?: string; error?: { message?: string } };
        if (err.sourceId === "openmaptiles" || /openfreemap/.test(err.error?.message ?? "")) offline();
        else console.warn("[mapa]", err.error?.message ?? e);
      });
      const pause = () => {
        pausedUntil = performance.now() + 4000;
        orbiting = false;
        stopLoop();
        if (needsLoop()) {
          clearTimeout(pauseTimer);
          pauseTimer = setTimeout(startLoop, 4020);
        }
      };
      map.on("mousedown", pause);
      map.on("touchstart", pause);
      map.on("wheel", pause);

      // o quadro muda de tamanho durante o deslize: o canvas acompanha
      let resizeRaf = 0;
      boxObserver = new ResizeObserver(() => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(safeResize);
      });
      boxObserver.observe(box);

      const restyle = () => {
        if (!map) return;
        const wasOffline = tilesFailed;
        map.setStyle(editorialStyle(currentTheme(), localeRef.current));
        map.once("idle", () => {
          tilesFailed = false;
          if (wasOffline) offline();
          if (routeCoords.length) routeSource()?.setData(routeToGeoJSON(routeCoords.map(([lng, lat]) => ({ id: "", name: "", latitude: lat, longitude: lng }))));
        });
      };
      restyleRef.current = restyle;
      unsubTheme = subscribeTheme(restyle);

      startLoop();
    })();

    const onVisibilityChange = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const unsubView = subscribeMapView(() => applyView(getMapView()));
    const onResize = () => {
      if (applied?.mode === "panel") return track();
      if (!map || applied?.mode !== "horizon") return;
      const { rect, zoom } = horizonRect();
      setRect(rect, false);
      clearTimeout(resizeTimer);
      if (applied.peek) {
        // o giro do espiar depende do tamanho da tela; junta os eventos para não reiniciar o ease a cada um
        resizeTimer = setTimeout(() => applied?.mode === "horizon" && applyView(applied), RESIZE_SETTLE_MS);
        return;
      }
      // globo girado ou saída do espiar em andamento: repõe o repouso; senão, só o zoom (preserva o arrasto)
      if (map.getBearing() !== 0 || leavingPeek) map.jumpTo(restCamera(zoom));
      else map.setZoom(zoom);
    };
    window.addEventListener("resize", onResize);
    const onScroll = () => {
      if (applied?.mode === "panel") track();
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      disposed = true;
      stopLoop();
      cancelAnimationFrame(slotWait);
      cancelAnimationFrame(routeAnim);
      routeAbort?.abort();
      clearTimeout(glideTimer);
      clearTimeout(cameraTimer);
      clearTimeout(resizeTimer);
      clearTimeout(pauseTimer);
      slotObserver?.disconnect();
      boxObserver?.disconnect();
      unsubView();
      unsubTheme();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(trackRaf);
      pins.forEach((m) => m.remove());
      focusMarker?.remove();
      peekMarker?.remove();
      map?.remove();
    };
  }, []);

  // trocar o idioma (botão PT/EN) refaz o estilo com os rótulos no outro idioma
  useEffect(() => {
    if (localeRef.current === locale) return;
    localeRef.current = locale;
    restyleRef.current();
  }, [locale]);

  if (failed) return null;
  return (
    <div ref={boxRef} className="map-stage" aria-label={t.map.label} role="region">
      <div ref={canvasRef} style={{ position: "absolute", inset: 0 }} />
    </div>
  );
}
