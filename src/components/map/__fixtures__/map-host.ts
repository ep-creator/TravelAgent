/**
 * O mapa sem navegador: um MapLibre de mentira que anota, em ordem, tudo o que a tela pede a ele, e o mínimo da página
 * em volta (tamanho da janela, slots, observadores, tema). O relógio é o simulado do Vitest: nada anda sozinho.
 * Não desenha nada: aparência, gesto e globo de verdade se conferem no navegador.
 */
import { act } from "react";
import { vi } from "vitest";
import { createHost, type HostNode } from "../../trip/__fixtures__/react-host";

type Rect = { top: number; left: number; width: number; height: number };
type Listener = (e?: unknown) => void;
type Camera = { center?: [number, number]; zoom?: number; bearing?: number; pitch?: number; duration?: number };
type PageNode = HostNode & { getBoundingClientRect(): Rect; classList: { contains(c: string): boolean }; dataset: Record<string, string>; className: string; rect?: Rect; isConnected?: boolean };

const short = (v: unknown) => JSON.stringify(v, (_, x: unknown) => (typeof x === "number" ? Math.round(x * 1e4) / 1e4 : x));

function listeners() {
  const map = new Map<string, Set<Listener>>();
  return {
    add: (type: string, f: Listener) => void (map.get(type) ?? map.set(type, new Set()).get(type)!).add(f),
    remove: (type: string, f: Listener) => void map.get(type)?.delete(f),
    fire: (type: string, e?: unknown) => [...(map.get(type) ?? [])].forEach((f) => f(e)),
    count: (type: string) => map.get(type)?.size ?? 0,
  };
}

/** Dá a um nó o que o mapa usa de um elemento: classes, dados, tamanho e o miolo dos marcadores. */
function asElement(node: HostNode): PageNode {
  const classes = new Set<string>();
  const el = node as PageNode;
  const px = (v: unknown) => Number.parseFloat(String(v ?? 0)) || 0;
  Object.defineProperties(el, {
    classList: { value: { contains: (c: string) => classes.has(c), remove: (c: string) => void classes.delete(c), toggle: (c: string, on: boolean) => void (on ? classes.add(c) : classes.delete(c)) } },
    className: { set: (v: string) => v.split(" ").forEach((c) => classes.add(c)), get: () => [...classes].join(" ") },
    dataset: { value: {} },
    isConnected: { value: true, writable: true },
    innerHTML: {
      set: (html: string) => {
        for (const m of html.matchAll(/<span(?: class="([^"]+)")?><\/span>/g)) {
          const span = node.ownerDocument!.createElement("span") as PageNode;
          if (m[1]) span.className = m[1];
          node.appendChild(span);
        }
      },
    },
    querySelector: { value: (sel: string) => node.findAll((n) => (n as PageNode).classList.contains(sel.slice(1)))[0] ?? null },
    getBoundingClientRect: {
      value: () => {
        const s = node.style as unknown as Record<string, unknown>;
        return el.rect ?? { top: px(s.top), left: px(s.left), width: px(s.width), height: px(s.height) };
      },
    },
  });
  return el;
}

/**
 * Monta a página. `log` recebe as chamadas ao mapa; `import("maplibre-gl")` precisa estar trocado por `maplibre` com
 * `vi.mock`. O mapa só "carrega" quando o teste chama `load`.
 */
export async function createMapHost({ width = 1440, height = 900, reduced = false, dark = false } = {}) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const log: string[] = [];
  const note = (name: string, ...args: unknown[]) => void log.push([name, ...args.filter((a) => a !== undefined).map(short)].join(" "));
  const slots = new Map<string, PageNode>();
  const observers = new Set<{ targets: Set<unknown>; run: () => void }>();
  const windowEvents = listeners();
  const documentEvents = listeners();
  const media = listeners();
  const maps: FakeMap[] = [];
  const markers = new Set<FakeMarker>();
  const frames = new Set<unknown>();
  let source: { setData: (d: unknown) => void } | undefined;

  class FakeMap {
    events = listeners();
    onces = new Map<string, Listener[]>();
    at = { center: [0, 0] as [number, number], zoom: 0, bearing: 0, pitch: 0 };
    arrive: ReturnType<typeof setTimeout> | undefined;
    target: Camera = {};
    enabled = new Set<string>();
    constructor(readonly options: Camera & { container: unknown; style: unknown }) {
      const { container, style, ...rest } = options;
      void container;
      note("novo mapa", rest, styleName(style));
      this.set(options);
      maps.push(this);
    }
    private handler = (name: string) => ({ enable: () => void this.enabled.add(name), disable: () => void this.enabled.delete(name) });
    dragPan = this.handler("dragPan");
    scrollZoom = this.handler("scrollZoom");
    doubleClickZoom = this.handler("doubleClickZoom");
    touchZoomRotate = this.handler("touchZoomRotate");
    dragRotate = this.handler("dragRotate");
    touchPitch = this.handler("touchPitch");
    keyboard = this.handler("keyboard");
    private set({ center, zoom, bearing, pitch }: Camera) {
      for (const [k, v] of Object.entries({ center, zoom, bearing, pitch })) if (v !== undefined) Object.assign(this.at, { [k]: v });
    }
    private land() {
      clearTimeout(this.arrive);
      this.arrive = undefined;
      this.set(this.target);
      this.fire("moveend");
    }
    /** Como o MapLibre: um movimento novo encerra o anterior (que avisa `moveend`) e, ao chegar, avisa de novo. */
    private go(to: Camera) {
      if (this.arrive) this.land();
      this.target = to;
      if (to.duration === 0) return this.land();
      this.arrive = setTimeout(() => this.land(), to.duration ?? 500);
    }
    easeTo(o: Camera) { note("easeTo", o); this.go(o); }
    flyTo(o: Camera) { note("flyTo", o); this.go(o); }
    jumpTo(o: Camera) { note("jumpTo", o); this.go({ ...o, duration: 0 }); }
    fitBounds(b: unknown, o: Camera) { note("fitBounds", b, o); this.go({ duration: o.duration, pitch: o.pitch, bearing: o.bearing }); }
    setPadding(p: unknown) { note("setPadding", p); }
    setZoom(z: number) { note("setZoom", z); this.go({ zoom: z, duration: 0 }); }
    setCenter(c: [number, number]) { note("setCenter", c); this.at.center = c; }
    setBearing(b: number) { note("setBearing", b); this.at.bearing = b; }
    getCenter() { return { lng: this.at.center[0], lat: this.at.center[1] }; }
    getBearing() { return this.at.bearing; }
    isMoving() { return this.arrive !== undefined; }
    resize() { note("resize"); }
    setStyle(s: unknown) { note("setStyle", styleName(s)); }
    setLayerZoomRange(...a: unknown[]) { note("setLayerZoomRange", ...a); }
    setPaintProperty(...a: unknown[]) { note("setPaintProperty", ...a); }
    getSource(id: string) { return id === "ta-route" ? source : undefined; }
    on(type: string, f: Listener) { this.events.add(type, f); }
    once(type: string, f: Listener) { this.onces.set(type, [...(this.onces.get(type) ?? []), f]); }
    fire(type: string, e?: unknown) {
      const once = this.onces.get(type) ?? [];
      this.onces.delete(type);
      this.events.fire(type, e);
      once.forEach((f) => f(e));
    }
    remove() { note("remove"); clearTimeout(this.arrive); this.arrive = undefined; }
  }

  class FakeMarker {
    at: unknown;
    constructor(readonly options: { element: PageNode; anchor: string; offset: unknown }) {}
    setLngLat(at: unknown) { this.at = at; return this; }
    addTo(map: FakeMap) { if (!map) throw new Error("marcador sem mapa"); markers.add(this); return this; }
    getElement() { return this.options.element; }
    remove() { markers.delete(this); }
  }

  const styleName = (s: unknown) => {
    const all = JSON.stringify(s);
    return `${all.includes("#0F1D42") ? "escuro" : "claro"} ${all.includes("name:en") ? "en" : "pt"}`;
  };

  const stub = (name: string, value: unknown) => {
    if (name === "document") {
      const doc = value as HostNode & Record<string, unknown>;
      const create = doc.createElement.bind(doc);
      Object.assign(doc, {
        createElement: (tag: string) => asElement(create(tag)),
        getElementById: (id: string) => slots.get(id) ?? null,
        documentElement: { dataset: {} },
        hidden: false,
        addEventListener: documentEvents.add,
        removeEventListener: documentEvents.remove,
      });
    }
    if (name === "window") {
      Object.assign(value as object, {
        innerWidth: width,
        innerHeight: height,
        devicePixelRatio: 1,
        addEventListener: windowEvents.add,
        removeEventListener: windowEvents.remove,
        matchMedia: (q: string) => ({ matches: q.includes("reduced-motion") ? reduced : dark, addEventListener: media.add, removeEventListener: media.remove }),
      });
    }
    vi.stubGlobal(name, value);
  };
  vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => {
    const id = setTimeout(() => (frames.delete(id), f(performance.now())), 16);
    frames.add(id);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => (frames.delete(id), clearTimeout(id)));
  vi.stubGlobal("ResizeObserver", class {
    me: { targets: Set<unknown>; run: () => void };
    constructor(run: () => void) { this.me = { targets: new Set(), run }; }
    observe(el: unknown) { this.me.targets.add(el); observers.add(this.me); }
    disconnect() { observers.delete(this.me); }
  });

  const host = await createHost(stub);
  const box = () => host.container.childNodes[0] as PageNode | undefined;
  return {
    ...host,
    log,
    /** O que o módulo `maplibre-gl` exporta. */
    maplibre: { Map: FakeMap, Marker: FakeMarker, setWorkerUrl: (url: string) => note("worker", url) },
    map: () => maps.at(-1)!,
    maps,
    /** As chamadas desde a última leitura; o giro, quadro a quadro, vira uma linha só. */
    calls() {
      const seen = log.splice(0);
      return seen.filter((l, i) => !(/^set(Center|Bearing) /.test(l) && seen[i - 1]?.split(" ")[0] === l.split(" ")[0])).map((l) => (/^set(Center|Bearing) /.test(l) ? `${l.split(" ")[0]}…` : l));
    },
    /** Espera o `import("maplibre-gl")` da tela. */
    settle: () => act(async () => void (await vi.dynamicImportSettled())),
    /** O estilo chegou: a rota já tem onde ser desenhada. */
    load() {
      source = { setData: (d) => note("rota", lineOf(d)) };
      maps.at(-1)!.fire("load");
    },
    run: (ms: number) => void vi.advanceTimersByTime(ms),
    box,
    boxRect: () => box()!.getBoundingClientRect(),
    gliding: () => box()!.classList.contains("is-gliding"),
    /** Põe (ou tira) um elemento reservado para o mapa na página. */
    slot(id: string, rect: Rect | null) {
      if (!rect) return void slots.delete(id);
      const el = slots.get(id) ?? (host.container.ownerDocument!.createElement("div") as PageNode);
      el.rect = rect;
      slots.set(id, el);
    },
    /** O tamanho de alguma coisa observada mudou. */
    resized: (what: "quadro" | "slot") => [...observers].filter((o) => o.targets.has(box()) === (what === "quadro")).forEach((o) => o.run()),
    resizeWindow(w: number, h: number) {
      Object.assign(window, { innerWidth: w, innerHeight: h });
      windowEvents.fire("resize");
    },
    scroll: () => windowEvents.fire("scroll"),
    hide(hidden: boolean) {
      Object.assign(document, { hidden });
      documentEvents.fire("visibilitychange");
    },
    markerElements: () => [...markers].map((m) => m.getElement()),
    pins: () => [...markers].map(({ at, options: { element: el, anchor } }) => `${[...el.childNodes].map((n) => n.textContent).join("|")} ${short(at)}${el.classList.contains("is-active") ? " ativo" : ""}${el.classList.contains("ta-pin") ? "" : ` ${el.className} ${anchor}`}`),
    /** O que ainda está ligado: depois de desmontar, tem de ser zero. */
    leftovers: () => ({ observers: observers.size, resize: windowEvents.count("resize"), scroll: windowEvents.count("scroll"), visibility: documentEvents.count("visibilitychange"), theme: media.count("change"), markers: markers.size, frames: frames.size, timers: vi.getTimerCount() }),
  };
}

const lineOf = (d: unknown) => {
  const f = d as { features?: { geometry: { coordinates: unknown } }[]; geometry?: { coordinates: unknown } };
  return f.geometry ? { traço: f.geometry.coordinates } : (f.features?.[0]?.geometry.coordinates ?? "vazia");
};
