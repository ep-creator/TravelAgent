/**
 * O mapa único: o que ele pede ao MapLibre, em que ordem, e o que desliga ao sair. O MapLibre é de mentira e anota as
 * chamadas; a página e o relógio são simulados. Globo, gestos e aparência se conferem no navegador.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "@/lib/i18n/locale";
import { horizonGeometry, peekCamera } from "@/lib/map/geometry";
import type { MapPoint } from "@/lib/map/points";
import type { MapView } from "@/lib/map/view";
import { createMapHost } from "./__fixtures__/map-host";

type Panel = Extract<MapView, { mode: "panel" }>;
type Host = Awaited<ReturnType<typeof createMapHost>>;
let host: Host;
// a primeira montagem carrega o React inteiro: com a máquina ocupada, passa dos 5 s de praxe
vi.setConfig({ testTimeout: 20_000 });

const LEFT = { top: 70, left: 600, width: 800, height: 800 };
const point = (id: string, longitude: number, latitude: number, over: Partial<MapPoint> = {}): MapPoint => ({ id, name: `Lugar ${id}`, longitude, latitude, label: id, ...over });
const A = point("A", -9.14, 38.72);
const B = point("B", -8.61, 41.15);
const PORTUGAL = { name: "Portugal", latitude: 39.5, longitude: -8 };
const C = point("C", -7.93, 37.02);
const panel = (over: Partial<Panel> = {}): Panel => ({ mode: "panel", slot: "quadro quadro-celular", points: [A, B], ...over });
const PAD = '"padding":{"top":48,"bottom":48,"left":48,"right":48}';
const AB = "[[-9.14,38.72],[-8.61,41.15]]";
/** O enquadramento dos pinos A e B; de cima ou inclinado (3D). */
const fit = (view3d = false, box = AB) => `fitBounds ${box} {${PAD},"maxZoom":15.5,"pitch":${view3d ? 52 : 0},"bearing":${view3d ? -15 : 0},"duration":650}`;
const camera = () => host.calls().filter((c) => /^(easeTo|flyTo|jumpTo|fitBounds|setZoom|setCenter|setBearing)/.test(c));
const line = () => host.calls().filter((c) => c.startsWith("rota"));

/** Monta o mapa numa página nova (módulos novos: a visão e o cache de rotas começam do zero). */
async function open(first?: MapView, { locale = "pt" as Locale, load = true, broken = false, leave = false, ...page }: { locale?: Locale; load?: boolean; broken?: boolean; leave?: boolean } & Parameters<typeof createMapHost>[0] = {}) {
  vi.resetModules();
  host = await createMapHost(page);
  const maplibre = broken ? { ...host.maplibre, Map: class { constructor() { throw new Error("sem WebGL"); } } } : host.maplibre;
  const arrives = Promise.withResolvers<void>();
  vi.doMock("maplibre-gl", () => arrives.promise.then(() => maplibre));
  host.slot("quadro", LEFT);
  const view = await import("@/lib/map/view");
  const { setTheme } = await import("@/lib/theme");
  const { MapStage } = await import("./MapStage");
  const { LocaleProvider } = await import("@/lib/i18n/client");
  const ui = (l: Locale) => (
    <LocaleProvider locale={l}>
      <MapStage />
    </LocaleProvider>
  );
  if (first) view.setMapView(first);
  await host.render(ui(locale));
  if (leave) await host.unmount();
  arrives.resolve();
  await host.settle();
  if (load && host.maps.length) host.load();
  return { show: view.setMapView, setTheme, speak: (l: Locale) => host.render(ui(l)) };
}
/** Abre já num painel, com a câmera parada e o registro limpo. */
async function openPanel(view: Panel = panel(), page: Parameters<typeof open>[1] = {}) {
  const stage = await open(view, page);
  host.run(2500);
  host.calls();
  return stage;
}

afterEach(async () => {
  await host.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("montar e desmontar", () => {
  it("cria um mapa só, no horizonte, e só aparece quando o estilo carrega", async () => {
    const { show } = await open(undefined, { load: false });
    const g = horizonGeometry(1440, 900);
    expect(host.boxRect()).toEqual({ top: g.top, left: 0, width: 1440, height: g.height });
    const calls = host.calls();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe('worker "/maplibre/maplibre-gl-worker.mjs"');
    expect(calls[1]).toMatch(/^novo mapa \{"center":\[-30,18\].*"claro pt"$/);
    expect(host.box()!.dataset.ready).toBeUndefined();
    host.load();
    expect(host.box()!.dataset.ready).toBe("true");
    show(panel());
    show({ mode: "horizon" });
    show(panel({ points: [C] }));
    host.run(3000);
    expect(host.maps).toHaveLength(1);
  });

  it("ao sair, nada fica ligado: ouvintes, observadores, quadros, prazos, marcadores e o mapa", async () => {
    const { show } = await openPanel(panel({ focus: PORTUGAL }));
    show(panel({ points: [A, B, C], route: true, activeId: "A", view3d: true }));
    host.scroll();
    expect(host.leftovers()).toMatchObject({ observers: 2, resize: 1, scroll: 1, visibility: 1, theme: 1, markers: 3, frames: 2 });
    await host.unmount();
    expect(host.leftovers()).toEqual({ observers: 0, resize: 0, scroll: 0, visibility: 0, theme: 0, markers: 0, frames: 0, timers: 0 });
    expect(host.calls().at(-1)).toBe("remove");
    show({ mode: "horizon" });
    host.run(5000);
    expect(host.calls()).toEqual([]);
  });

  it("quem sai antes de o MapLibre chegar não deixa mapa para trás", async () => {
    await open(undefined, { leave: true });
    expect(host.maps).toEqual([]);
    expect(host.calls()).toEqual([]);
    expect(host.leftovers()).toMatchObject({ observers: 0, resize: 0, scroll: 0, visibility: 0, theme: 0, frames: 0, timers: 0 });
  });

  it("sem placa de vídeo, o quadro some e a página segue", async () => {
    await open(undefined, { broken: true });
    expect(host.container.childNodes).toEqual([]);
  });
});

describe("horizonte (tela inicial)", () => {
  it("gira devagar, e para com a aba escondida ou com o mapa sendo arrastado", async () => {
    await open();
    host.calls();
    host.run(1000);
    expect(camera()).toEqual(["setCenter…"]);
    expect(host.map().at.center[0]).toBeCloseTo(-27.5, 0);
    host.hide(true);
    host.run(1000);
    expect(camera()).toEqual([]);
    host.hide(false);
    host.run(100);
    expect(camera()).toEqual(["setCenter…"]);
    host.map().fire("mousedown");
    host.run(4000);
    expect(camera()).toEqual([]);
    host.run(200);
    expect(camera()).toEqual(["setCenter…"]);
  });

  it("espia um lugar: para o giro, marca o ponto e, ao sair, volta ao repouso e torna a girar", async () => {
    const { show } = await open();
    host.calls();
    const roma = { name: "Roma", latitude: 41.9, longitude: 12.5 };
    show({ mode: "horizon", peek: roma });
    const { center } = peekCamera(roma, horizonGeometry(1440, 900), 900)!;
    expect(camera()).toEqual([expect.stringMatching(/^easeTo .*"bearing":0.*"duration":750\}$/)]);
    host.run(1000);
    expect(camera()).toEqual([]);
    expect(host.map().at.center).toEqual(center);
    expect(host.pins()).toEqual([" [12.5,41.9] ta-peek center"]);
    show({ mode: "horizon" });
    expect(camera()).toEqual([expect.stringMatching(/^easeTo \{"center":\[12.5,18\].*"bearing":0,"duration":480\}$/)]);
    expect(host.pins()).toEqual([]);
    host.run(600);
    expect(camera()).toEqual(["setCenter…"]);
  });

  it("janela nova: ajusta só o zoom; no meio da volta do espiar, pula direto para o repouso; espiando, refaz uma vez só", async () => {
    const { show } = await open();
    host.calls();
    host.resizeWindow(1400, 900);
    expect(camera()).toEqual([expect.stringMatching(/^setZoom /)]);
    expect(host.boxRect().width).toBe(1400);
    const roma = { name: "Roma", latitude: 41.9, longitude: 12.5 };
    show({ mode: "horizon", peek: roma });
    host.run(1000);
    host.calls();
    host.resizeWindow(1300, 900);
    host.resizeWindow(1200, 900);
    expect(camera()).toEqual([]);
    host.run(200);
    expect(camera()).toEqual([expect.stringMatching(/^easeTo .*"duration":750\}$/)]);
    host.run(1000);
    show({ mode: "horizon" });
    host.run(100);
    host.calls();
    host.resizeWindow(1440, 900);
    expect(camera()).toEqual([expect.stringMatching(/^jumpTo .*"bearing":0\}$/)]);
  });

  it("no horizonte só se arrasta; no painel, todos os gestos", async () => {
    const { show } = await open();
    expect([...host.map().enabled]).toEqual(["dragPan"]);
    show(panel());
    expect(host.map().enabled.size).toBe(7);
    show({ mode: "horizon" });
    expect([...host.map().enabled]).toEqual(["dragPan"]);
  });
});

describe("do horizonte ao painel", () => {
  it("o quadro desliza até o lugar reservado enquanto o globo se afasta; só então mergulha e enquadra os pinos", async () => {
    const { show } = await open();
    host.calls();
    show(panel({ focus: PORTUGAL }));
    expect(host.boxRect()).toEqual(LEFT);
    expect(host.gliding()).toBe(true);
    expect(camera()).toEqual(['easeTo {"zoom":1.6,"pitch":0,"bearing":0,"duration":480}']);
    host.run(500);
    expect(camera()).toEqual([]);
    host.run(40);
    expect(host.gliding()).toBe(false);
    expect(camera()).toEqual([`flyTo {"center":[-8,39.5],"zoom":11.5,"pitch":0,"bearing":0,${PAD},"duration":1500,"curve":1.4,"essential":true}`]);
    host.run(1500);
    expect(camera()).toEqual([fit()]);
  });

  it("o destino usa o zoom próprio e ganha o nome no mapa enquanto não há pinos", async () => {
    const { show } = await openPanel(panel({ points: [], focus: { ...PORTUGAL, zoom: 5 } }));
    expect(host.map().at.zoom).toBe(5);
    expect(host.pins()).toEqual(["|Portugal [-8,39.5] ta-marker left"]);
    show(panel({ focus: { ...PORTUGAL, zoom: 5 } }));
    expect(host.pins()).toEqual(["A|Lugar A [-9.14,38.72]", "B|Lugar B [-8.61,41.15]"]);
    expect(camera()).toEqual([fit()]);
  });

  it("espera a página montar o lugar reservado; se a visão mudou nesse meio-tempo, a antiga não vale", async () => {
    const { show } = await open();
    host.slot("quadro", null);
    host.calls();
    show(panel({ focus: PORTUGAL }));
    host.run(300);
    expect(host.pins()).toEqual([]);
    show(panel({ points: [C] }));
    host.run(100);
    host.slot("quadro", LEFT);
    host.run(700);
    expect(host.pins()).toEqual(["C|Lugar C [-7.93,37.02]"]);
    expect(camera().some((c) => c.startsWith("flyTo"))).toBe(false);
  });

  it("com o movimento reduzido, tudo pula direto, sem girar nem deslizar", async () => {
    const { show } = await open(undefined, { reduced: true });
    host.run(500);
    host.calls();
    show(panel({ focus: PORTUGAL, route: true }));
    expect(host.gliding()).toBe(false);
    host.run(50);
    expect(host.calls().filter((c) => !/^(setPadding|resize)/.test(c))).toEqual([
      `rota ${AB}`,
      'jumpTo {"zoom":1.6,"pitch":0,"bearing":0,"duration":480}',
      `jumpTo {"center":[-8,39.5],"zoom":11.5,"pitch":0,"bearing":0,${PAD}}`,
      fit().replace('"duration":650', '"duration":0'),
    ]);
  });
});

describe("pinos e câmera no painel", () => {
  it("troca os pinos: tira os que saíram, muda de lugar os que ficaram, marca o ativo e atualiza o texto", async () => {
    const { show } = await openPanel();
    const [a, b] = host.markerElements();
    show(panel({ points: [{ ...A, longitude: -9, name: "Outro nome", label: "7" }, C], activeId: "C" }));
    expect(host.pins()).toEqual(["7|Outro nome [-9,38.72]", "C|Lugar C [-7.93,37.02] ativo"]);
    const now = host.markerElements();
    expect(now[0]).toBe(a);
    expect(now).not.toContain(b);
    expect(now[0].attributes.get("aria-label")).toBe("Outro nome");
  });

  it("um ponto só: aproxima nele em vez de enquadrar", async () => {
    const { show } = await openPanel();
    show(panel({ points: [C] }));
    expect(camera()).toEqual([`easeTo {"center":[-7.93,37.02],"zoom":15,"pitch":0,"bearing":0,${PAD},"duration":650}`]);
  });

  it("aproxima na parada, não refaz o voo por outro motivo e, ao sair, volta a enquadrar o dia", async () => {
    const { show } = await openPanel();
    show(panel({ zoomTo: "B" }));
    expect(camera()).toEqual([`flyTo {"center":[-8.61,41.15],"zoom":16,"pitch":0,${PAD},"duration":850,"essential":true}`]);
    expect(host.pins()[1]).toContain("ativo");
    show(panel({ zoomTo: "B", activeId: "A" }));
    expect(camera()).toEqual([]);
    show(panel());
    expect(camera()).toEqual([fit()]);
  });

  it("o ativo só centraliza; em 3D inclina, voa e fica girando em volta até alguém mexer", async () => {
    const { show } = await openPanel();
    show(panel({ activeId: "A" }));
    expect(camera()).toEqual([`easeTo {"center":[-9.14,38.72],${PAD},"duration":550}`]);
    show(panel({ view3d: true }));
    expect(camera()).toEqual([fit(true)]);
    host.run(1000);
    show(panel({ view3d: true, activeId: "B" }));
    expect(camera()).toEqual([`flyTo {"center":[-8.61,41.15],"zoom":16.5,"pitch":60,${PAD},"duration":700,"essential":true}`]);
    host.run(690);
    expect(camera()).toEqual([]);
    const before = host.map().getBearing();
    host.run(1000);
    expect(camera()).toEqual(["setBearing…"]);
    expect(host.map().getBearing() - before).toBeCloseTo(9.7, 0);
    host.map().fire("wheel");
    host.run(6000);
    expect(camera()).toEqual([]);
  });

  it("mexer no mapa durante o voo, ou trocar de visão, impede a órbita", async () => {
    const { show } = await openPanel(panel({ view3d: true }));
    show(panel({ view3d: true, activeId: "A" }));
    host.run(300);
    host.map().fire("touchstart");
    host.run(1000);
    expect(camera()).toHaveLength(1);
    show(panel({ view3d: true, activeId: "B" }));
    host.run(300);
    show(panel({ view3d: true }));
    host.run(5000);
    expect(camera().filter((c) => c.startsWith("setBearing"))).toEqual([]);
  });

  it("o caderno por cima do mapa conta no enquadramento só na tela larga", async () => {
    const { show } = await openPanel();
    show(panel({ points: [A, B, C], padRight: 380 }));
    expect(camera()[0]).toContain('"right":428');
    host.resizeWindow(800, 900);
    show(panel({ padRight: 380 }));
    expect(camera()[0]).toContain('"right":48}');
  });
});

describe("acompanhar a página", () => {
  it("rolar, redimensionar e mudar o slot de tamanho reposicionam o quadro uma vez por quadro, sem deslizar nem mexer na câmera", async () => {
    await openPanel();
    const moves: (() => void)[] = [() => host.scroll(), () => host.resizeWindow(1430, 900), () => host.resized("slot")];
    for (const [i, move] of moves.entries()) {
      host.slot("quadro", { ...LEFT, top: 100 + i });
      move();
      move();
      expect(host.boxRect().top).not.toBe(100 + i);
      host.run(20);
      expect(host.boxRect().top).toBe(100 + i);
      expect(host.gliding()).toBe(false);
      expect(host.calls()).toEqual(["resize"]);
    }
  });

  it("passa para o outro lugar reservado quando o primeiro some; sem nenhum, fica onde está", async () => {
    await openPanel();
    host.slot("quadro", null);
    host.slot("quadro-celular", { top: 60, left: 0, width: 390, height: 200 });
    host.scroll();
    host.run(20);
    expect(host.boxRect()).toEqual({ top: 60, left: 0, width: 390, height: 200 });
    host.slot("quadro-celular", { top: 5, left: 0, width: 0, height: 0 });
    host.resized("slot");
    host.run(20);
    expect(host.boxRect().width).toBe(390);
  });

  it("durante o deslize, o desenho acompanha o tamanho do quadro", async () => {
    const { show } = await open();
    show(panel());
    host.calls();
    host.resized("quadro");
    host.resized("quadro");
    host.run(20);
    expect(host.calls()).toEqual(["resize"]);
  });
});

describe("rota do dia", () => {
  it("desenha aos poucos, não refaz a mesma, ignora o pino avulso e some quando pedem", async () => {
    const { show } = await openPanel();
    show(panel({ route: true }));
    host.run(1000);
    const drawn = line();
    expect(drawn.length).toBeGreaterThan(20);
    expect(drawn.at(-1)).toBe(`rota {"traço":${AB}}`);
    show(panel({ route: true, activeId: "A", points: [A, B, { ...C, offRoute: true }] }));
    host.run(1000);
    expect(line()).toEqual([]);
    show(panel({ route: false }));
    expect(line()).toEqual(['rota "vazia"']);
  });

  const ROAD = [[-9.14, 38.72], [-8.9, 40], [-8.61, 41.15]];
  const roads = (reply: (url: string, signal: AbortSignal) => Promise<Response>) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string, { signal }: { signal: AbortSignal }) => (asked.push(decodeURIComponent(url)), reply(url, signal)));
    return asked;
  };
  const answered = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };

  it("por estradas: mostra a reta enquanto busca, troca pela estrada e guarda para a próxima vez", async () => {
    const { show } = await openPanel();
    const asked = roads(async () => Response.json({ coordinates: ROAD }));
    show(panel({ route: true, routeMode: "road" }));
    expect(line()).toEqual([`rota ${AB}`]);
    expect(asked).toEqual(["/api/route?coords=-9.14,38.72;-8.61,41.15"]);
    await answered();
    host.run(1000);
    expect(line().at(-1)).toBe(`rota {"traço":${JSON.stringify(ROAD)}}`);
    show(panel({ points: [C] }));
    show(panel({ route: true, routeMode: "road" }));
    host.run(1000);
    expect(asked).toHaveLength(1);
    expect(line().at(-1)).toBe(`rota {"traço":${JSON.stringify(ROAD)}}`);
  });

  it("a busca que falha ou vem vazia deixa a reta; a que ficou velha é cancelada e não entra no mapa nem no cache", async () => {
    const { show } = await openPanel();
    const replies: ((r: Response) => void)[] = [];
    const signals: AbortSignal[] = [];
    const asked = roads((_url, signal) => (signals.push(signal), new Promise((r) => void replies.push(r))));
    show(panel({ route: true, routeMode: "road" }));
    show(panel({ route: true, routeMode: "road", points: [A, C] }));
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    host.calls();
    replies[0](Response.json({ coordinates: ROAD }));
    replies[1](Response.json({}, { status: 502 }));
    await answered();
    host.run(1000);
    expect(line()).toEqual([]);
    show(panel({ route: true, routeMode: "road" }));
    expect(asked).toHaveLength(3);
    replies[2](Response.json({ coordinates: [] }));
    await answered();
    host.run(1000);
    expect(line()).toEqual([`rota ${AB}`]);
  });
});

describe("tema, idioma e falta de rede", () => {
  it("trocar o tema ou o idioma refaz o estilo no mesmo mapa e devolve a rota", async () => {
    const { setTheme, speak } = await openPanel(panel({ route: true }));
    setTheme("dark");
    expect(host.calls()).toEqual(['setStyle "escuro pt"']);
    host.map().fire("idle");
    expect(host.calls()).toEqual([`rota ${AB}`]);
    await speak("en");
    await speak("en");
    expect(host.calls()).toEqual(['setStyle "escuro en"']);
    expect(host.maps).toHaveLength(1);
  });

  it("sem os detalhes da cidade, mantém o contorno dos continentes em qualquer zoom, uma vez só, e de novo após trocar o tema", async () => {
    const { setTheme } = await openPanel();
    const offline = (bg: string) => ['setLayerZoomRange "land-low" 0 24', 'setLayerZoomRange "coast-low" 0 24', 'setPaintProperty "land-low" "fill-opacity" 1', 'setPaintProperty "coast-low" "line-opacity" 1', `setPaintProperty "background" "background-color" "${bg}"`];
    host.map().fire("error", { sourceId: "openmaptiles" });
    host.map().fire("error", { error: { message: "falha em tiles.openfreemap.org" } });
    expect(host.calls()).toEqual(offline("#E9E1D2"));
    setTheme("dark");
    host.calls();
    host.map().fire("idle");
    expect(host.calls()).toEqual(offline("#1D1B16"));
  });

  it("outro erro do mapa só vai para o console", async () => {
    await openPanel();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    host.map().fire("error", { error: { message: "outra coisa" } });
    expect(warn).toHaveBeenCalledWith("[mapa]", "outra coisa");
    expect(host.calls()).toEqual([]);
    warn.mockRestore();
  });
});
