/**
 * As escritas da viagem pela tela: salvar, desfazer, conflito de versão, correção da revisão e fim de resposta da
 * agente. A TripView roda inteira no React de verdade; as telas filhas viram espiões que só guardam as props que
 * receberam, e cada pedido à rede fica parado até o teste responder.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnEffect } from "@/lib/chat/turn";
import { getDict } from "@/lib/i18n/dict";
import type { TripOp } from "@/lib/trip/engine/ops";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import type { Trip } from "@/lib/trip/schema";
import { createHost, propsOf } from "./__fixtures__/react-host";
import type { DayList } from "./DayList";
import type { DayTimeline } from "./DayTimeline";
import type { TripHeader } from "./header/TripHeader";
import type { Logistics } from "./Logistics";
import type { SwapPanel } from "./SwapPanel";
import type { TripChat } from "./TripChat";

type PropsOf<C extends (props: never) => unknown> = Parameters<C>[0];
type Screen = {
  header: PropsOf<typeof TripHeader>;
  days: PropsOf<typeof DayList>;
  timeline: PropsOf<typeof DayTimeline>;
  logistics: PropsOf<typeof Logistics>;
  swap: PropsOf<typeof SwapPanel>;
  chat: PropsOf<typeof TripChat>;
  map: { zoomTo?: string };
};

/** As últimas props de cada tela filha. `replace`: para onde a página mandou a pessoa. */
const spies = vi.hoisted(() => {
  const screen: Record<string, unknown> = {};
  const child = (name: string) =>
    function Spy(props: { printMode?: boolean; readOnly?: boolean }) {
      // a versão de impressão repete os mesmos componentes: só interessa a da tela
      if (!props.printMode && !(name === "logistics" && props.readOnly)) screen[name] = props;
      return null;
    };
  return { screen, child, replace: [] as string[], router: { replace: (url: string) => void spies.replace.push(url) } };
});
const screen = spies.screen as Screen;

vi.mock("next/navigation", () => ({ useRouter: () => spies.router }));
vi.mock("@/lib/map/view", () => ({ useMapMode: (mode: unknown) => void (spies.screen.map = mode) }));
vi.mock("./header/TripHeader", () => ({ TripHeader: spies.child("header") }));
vi.mock("./DayList", async (original) => ({ ...(await original<object>()), DayList: spies.child("days") }));
vi.mock("./DayTimeline", () => ({ DayTimeline: spies.child("timeline") }));
vi.mock("./Logistics", () => ({ Logistics: spies.child("logistics") }));
vi.mock("./Overview", () => ({ Overview: spies.child("overview") }));
vi.mock("./SwapPanel", () => ({ SwapPanel: spies.child("swap") }));
vi.mock("./TripChat", () => ({ TripChat: spies.child("chat") }));

const pt = getDict("pt");
const tx = pt.trip;
const VERSION = 7;
const OPS = "/api/trips/abcdefghij/ops";
const UNDO = "/api/trips/abcdefghij/undo";
const TRIP = "/api/trips/abcdefghij";
const REVIEW = "/api/trips/abcdefghij/review";
const OP: TripOp = { kind: "removeItem", day: 1, index: 0 };
const trip = (version: number, title: string, over: Partial<Trip> = {}): Trip => ({ ...lodgingTrip(), stage: "ready", version, title, ...over });

type Pending = { url: string; method: string; body: unknown; resolve: (res: Response) => void; reject: (e: Error) => void };
/** Pedidos feitos (todos) e os que ainda esperam resposta. */
let calls: Pending[] = [];
let waiting: Pending[] = [];
/** O que `GET /review` devolve (responde sozinho: a tela o busca ao abrir). */
let reviewBody: unknown = {};
let host: Awaited<ReturnType<typeof createHost>>;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const ndjson = (...events: unknown[]) => new Response(events.map((e) => JSON.stringify(e) + "\n").join(""));

/** Deixa promessas, streams e atualizações do React assentarem (os prazos dos avisos são do relógio simulado). */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  });
/** Faz algo na tela sem esperar a resposta do servidor. */
const start = async (f: () => unknown) => {
  await act(async () => void f());
  await settle();
};
/** Responde o pedido mais antigo em espera, conferindo qual é. */
const reply = async (url: string, res: Response | Error) => {
  const p = waiting.shift();
  expect(p?.url).toBe(url);
  if (res instanceof Error) p!.reject(res);
  else p!.resolve(res);
  await settle();
};
const callsTo = (url: string) => calls.filter((c) => c.url === url);
const later = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

const toastNode = () => host.container.findAll((n) => n.attributes.get("class")?.startsWith("toast ") ?? false)[0];
const toast = () => toastNode()?.findAll((n) => n.nodeName === "SPAN")[0].textContent;
const undoButton = () => toastNode()?.findAll((n) => n.nodeName === "BUTTON")[0];
const clickUndo = () => start(() => (propsOf(undoButton()!).onClick as () => void)());
const title = () => screen.header.trip.title;
const busy = () => screen.header.busy;
const edit = (doneMsg: string | ((next: Trip) => string) = "Salvo.", opts?: { long?: boolean }) => start(() => screen.logistics.onEdit!(OP, doneMsg, opts));
/** Salva e responde com a viagem seguinte: deixa na tela um aviso com "Desfazer". */
const saveOk = async (next: Trip) => {
  await edit();
  await reply(OPS, ndjson({ type: "progress", message: "1" }, { type: "done", trip: next }));
};
const openChat = async () => {
  await start(() => screen.header.onToggleChat());
  await act(() => vi.dynamicImportSettled());
  await settle();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  calls = [];
  waiting = [];
  reviewBody = {};
  spies.replace.length = 0;
  for (const k of Object.keys(spies.screen)) delete spies.screen[k];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const call: Pending = { url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined, resolve, reject };
    calls.push(call);
    if (url === REVIEW && call.method === "GET") resolve(json(reviewBody));
    else if (url === `${REVIEW}/dismiss`) resolve(json({}));
    else waiting.push(call);
    return promise;
  });
  host = await createHost((name, value) => vi.stubGlobal(name, value));
});
afterEach(async () => {
  await host.unmount();
  // nenhum pedido pode sobrar sem o teste saber
  expect(waiting.map((w) => w.url)).toEqual([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = async (initial = trip(VERSION, "Antes")) => {
  const { TripView } = await import("./TripView");
  await host.render(<TripView initialTrip={initial} />);
  await settle();
};

describe("salvar", () => {
  it("envia a operação com a versão da tela, troca a viagem e oferece desfazer", async () => {
    await open();
    await edit((next) => `Salvo: ${next.title}`);
    expect(callsTo(OPS)).toMatchObject([{ method: "POST", body: { baseVersion: VERSION, ops: [OP] } }]);
    expect(busy()).toBe(true);
    expect(toast()).toBeUndefined();

    await reply(OPS, ndjson({ type: "progress", message: "1" }, { type: "done", trip: trip(8, "Depois") }));
    expect(title()).toBe("Depois");
    expect(busy()).toBe(false);
    expect(toast()).toBe("Salvo: Depois");
    expect(undoButton()?.textContent).toBe(tx.undo);
    await later(5499);
    expect(toast()).toBe("Salvo: Depois");
    await later(1);
    expect(toast()).toBeUndefined();

    // a escrita seguinte já parte da versão gravada
    await edit();
    expect(callsTo(OPS)[1].body).toMatchObject({ baseVersion: 8 });
    await reply(OPS, ndjson({ type: "done", trip: trip(9, "Mais") }));
    expect(title()).toBe("Mais");
  });

  it("viagem sem versão (antiga) envia 0", async () => {
    await open(trip(VERSION, "Antiga", { version: undefined }));
    await edit();
    expect(callsTo(OPS)[0].body).toMatchObject({ baseVersion: 0 });
    await reply(OPS, ndjson({ type: "done", trip: trip(1, "Depois") }));
  });

  it("um segundo clique durante a escrita é barrado, na edição e no desfazer", async () => {
    await open();
    await saveOk(trip(8, "Depois"));
    // dois cliques no mesmo instante, antes de a tela redesenhar com os botões desligados
    const results: unknown[] = [];
    await start(() => {
      const { onEdit } = screen.logistics;
      void Promise.resolve(onEdit!(OP, "Salvo.")).then((r) => results.push(["1º", r]));
      void Promise.resolve(onEdit!(OP, "Salvo.")).then((r) => results.push(["2º", r]));
    });
    expect(results).toEqual([["2º", false]]);
    await clickUndo();
    expect(propsOf(undoButton()!).disabled).toBe(true);
    expect(callsTo(OPS)).toHaveLength(2);
    expect(callsTo(UNDO)).toHaveLength(0);

    await reply(OPS, ndjson({ type: "done", trip: trip(9, "Mais") }));
    expect(results).toEqual([["2º", false], ["1º", true]]);
    expect(propsOf(undoButton()!).disabled).toBe(false);
  });

  it("a trava é a mesma da conversa: uma barra a outra", async () => {
    await open();
    await openChat();
    await edit();
    expect(screen.chat.writeLock.begin()).toBe(false);
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Depois") }));

    await start(() => expect(screen.chat.writeLock.begin()).toBe(true));
    expect(busy()).toBe(true);
    await edit();
    expect(callsTo(OPS)).toHaveLength(1);
    await start(() => screen.chat.writeLock.end());
    expect(busy()).toBe(false);
  });

  it("renomear não oferece desfazer e o aviso fica 3,5 s", async () => {
    await open();
    await start(() => screen.header.onRename("Novo"));
    expect(callsTo(OPS)[0].body).toEqual({ baseVersion: VERSION, ops: [{ kind: "renameTrip", title: "Novo" }] });
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Novo") }));
    expect(toast()).toBe(tx.renamed);
    expect(undoButton()).toBeUndefined();
    await later(3499);
    expect(toast()).toBe(tx.renamed);
    await later(1);
    expect(toast()).toBeUndefined();
  });

  it("operação demorada mostra o andamento, sem prazo, e pula o contador genérico do lote", async () => {
    await open();
    await edit("Pronto.", { long: true });
    expect(toast()).toBe(pt.logistics.working);
    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const writer = stream.writable.getWriter();
    const send = (event: unknown) => start(() => writer.write(new TextEncoder().encode(JSON.stringify(event) + "\n")));
    await reply(OPS, new Response(stream.readable));
    await send({ type: "progress", message: "Operação 1 de 1…" });
    expect(toast()).toBe(pt.logistics.working);
    await send({ type: "progress", message: "Escrevendo os dias…" });
    await later(60_000);
    expect(toast()).toBe("Escrevendo os dias…");
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(true);
    await send({ type: "done", trip: trip(8, "Depois") });
    // o "done" ainda não é o fim: a trava só solta quando o servidor fecha a resposta
    expect(title()).toBe("Antes");
    expect(busy()).toBe(true);
    await start(() => writer.close());
    expect(toast()).toBe("Pronto.");
    expect(busy()).toBe(false);
  });

  it("a edição volta o mapa ao dia inteiro; a que falha não mexe nele", async () => {
    await open();
    await start(() => screen.days.onPick(1));
    Object.assign(window, { innerWidth: 1440 });
    await start(() => screen.timeline.onPick!("lugar"));
    expect(screen.map.zoomTo).toBe("lugar");
    await start(() => screen.timeline.onRemove!(0));
    await reply(OPS, json({}, 500));
    expect(screen.map.zoomTo).toBe("lugar");
    await start(() => screen.timeline.onRemove!(0));
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Depois") }));
    expect(screen.map.zoomTo).toBeUndefined();
  });

  it("só a escrita gravada faz a conversa reler o histórico", async () => {
    await open();
    await openChat();
    const before = screen.chat.historyKey!;
    await edit();
    await reply(OPS, json({}, 500));
    expect(screen.chat.historyKey).toBe(before);
    await saveOk(trip(8, "Depois"));
    expect(screen.chat.historyKey).toBe(before + 1);
    await clickUndo();
    await reply(UNDO, json({ trip: trip(9, "Antes") }));
    expect(screen.chat.historyKey).toBe(before + 2);
  });
});

describe("erro comum ao salvar", () => {
  const cases: [string, () => Response | Error, string][] = [
    ["recusa do servidor com mensagem", () => json({ error: "Esse hotel não existe." }, 422), "Esse hotel não existe."],
    ["recusa sem mensagem", () => new Response("<html>", { status: 502 }), tx.saveFailed],
    ["rede caída", () => new TypeError("Failed to fetch"), tx.connectionLost],
    ["erro no meio da resposta", () => ndjson({ type: "progress", message: "1" }, { type: "error", error: "Não deu." }), "Não deu."],
    ["erro genérico da resposta", () => ndjson({ type: "error", message: "Algo deu errado." }), "Algo deu errado."],
    ["erro sem texto", () => ndjson({ type: "error" }), tx.saveFailed],
    ["resposta que acaba sem dizer que gravou", () => ndjson({ type: "progress", message: "1" }), tx.saveFailed],
    ["conexão que cai no meio da resposta", () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("network error")) })), tx.connectionLost],
  ];
  it.each(cases)("%s: mantém a viagem, avisa e libera a trava", async (_, res, message) => {
    await open();
    await edit();
    await reply(OPS, res());
    expect(title()).toBe("Antes");
    expect(toast()).toBe(message);
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(false);
    // não recarrega: a viagem da tela continua sendo a de antes
    expect(callsTo(TRIP)).toHaveLength(0);
    await later(3999);
    expect(toast()).toBe(message);
    await later(1);
    expect(toast()).toBeUndefined();

    await edit();
    expect(callsTo(OPS)[1].body).toMatchObject({ baseVersion: VERSION });
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Depois") }));
    expect(title()).toBe("Depois");
  });
});

describe("conflito de versão ao salvar", () => {
  const cases: [string, () => Response, string][] = [
    ["status 409", () => json({ error: "Mudou em outra aba." }, 409), "Mudou em outra aba."],
    ["status 409 sem texto", () => json({}, 409), tx.conflictFallback],
    ["evento no meio da resposta", () => ndjson({ type: "progress", message: "1" }, { type: "error", error: "Mudou em outra aba.", conflict: true }), "Mudou em outra aba."],
    ["evento sem texto", () => ndjson({ type: "error", conflict: true }), tx.conflictFallback],
  ];
  it.each(cases)("%s: recarrega a viagem e só então avisa e solta a trava", async (_, res, message) => {
    await open();
    await edit();
    await reply(OPS, res());
    expect(callsTo(TRIP)).toMatchObject([{ method: "GET" }]);
    expect(toast()).toBeUndefined();
    expect(title()).toBe("Antes");
    expect(busy()).toBe(true);
    await edit();
    expect(callsTo(OPS)).toHaveLength(1);

    await reply(TRIP, json(trip(12, "Da outra aba")));
    expect(title()).toBe("Da outra aba");
    expect(toast()).toBe(message);
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(false);
    await later(5999);
    expect(toast()).toBe(message);
    await later(1);
    expect(toast()).toBeUndefined();

    await edit();
    expect(callsTo(OPS)[1].body).toMatchObject({ baseVersion: 12 });
    await reply(OPS, ndjson({ type: "done", trip: trip(13, "Depois") }));
  });

  it.each<[string, () => Response | Error]>([
    ["o servidor recusa", () => json({}, 500)],
    ["a rede cai", () => new Error("Failed to fetch")],
  ])("falha ao recarregar (%s): diz isso, mantém a viagem e libera a trava", async (_, res) => {
    await open();
    await edit();
    await reply(OPS, json({ error: "Mudou em outra aba." }, 409));
    await reply(TRIP, res());
    expect(title()).toBe("Antes");
    expect(toast()).toBe(tx.conflictReloadFailed);
    expect(busy()).toBe(false);
    await later(7999);
    expect(toast()).toBe(tx.conflictReloadFailed);
    await later(1);
    expect(toast()).toBeUndefined();
  });
});

describe("troca de atividade", () => {
  const openSwap = async () => {
    await open();
    await start(() => screen.days.onPick(1));
    await start(() => screen.timeline.onSwap!(0));
    await act(() => vi.dynamicImportSettled());
    await settle();
    delete spies.screen.swap;
    await start(() => screen.header.onToggleMap());
    expect(screen.swap).toBeDefined();
  };
  /** O painel continua na tela? (redesenha a página e vê se ele se desenhou de novo) */
  const swapOpen = async () => {
    delete spies.screen.swap;
    await start(() => screen.header.onToggleMap());
    return screen.swap !== undefined;
  };
  const apply = () => start(() => screen.swap.onApply({ placeId: "P1" } as never));

  it("fecha quando trocou", async () => {
    await openSwap();
    await apply();
    expect(callsTo(OPS)[0].body).toEqual({ baseVersion: VERSION, ops: [{ kind: "swapStop", day: 1, index: 0, placeId: "P1" }] });
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Depois") }));
    expect(await swapOpen()).toBe(false);
  });

  it("fecha no conflito (a posição pode não valer mais)", async () => {
    await openSwap();
    await apply();
    await reply(OPS, json({}, 409));
    await reply(TRIP, json(trip(12, "Da outra aba")));
    expect(await swapOpen()).toBe(false);
  });

  it("fica aberto em outra falha", async () => {
    await openSwap();
    await apply();
    await reply(OPS, json({}, 500));
    expect(await swapOpen()).toBe(true);
  });

  it("fica aberto em outra falha mesmo depois de um conflito antigo", async () => {
    await openSwap();
    await start(() => screen.timeline.onRemove!(0));
    await reply(OPS, json({}, 409));
    await reply(TRIP, json(trip(12, "Da outra aba")));
    await apply();
    await reply(OPS, json({}, 500));
    expect(await swapOpen()).toBe(true);
  });
});

describe("desfazer", () => {
  const ready = async () => {
    await open();
    await saveOk(trip(8, "Depois"));
  };

  it("só avisa quando o servidor confirmou, e mostra a viagem que ele devolveu", async () => {
    await ready();
    await clickUndo();
    expect(callsTo(UNDO)).toMatchObject([{ method: "POST", body: { baseVersion: 8 } }]);
    expect(toast()).toBe("Salvo.");
    expect(title()).toBe("Depois");
    expect(busy()).toBe(true);
    await reply(UNDO, json({ trip: trip(9, "Antes") }));
    expect(title()).toBe("Antes");
    expect(toast()).toBe(tx.undone);
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(false);
    await later(3499);
    expect(toast()).toBe(tx.undone);
    await later(1);
    expect(toast()).toBeUndefined();
  });

  it("dois cliques no mesmo instante mandam um pedido só", async () => {
    await ready();
    const click = propsOf(undoButton()!).onClick as () => void;
    await start(() => (click(), click()));
    await edit();
    expect(callsTo(UNDO)).toHaveLength(1);
    expect(callsTo(OPS)).toHaveLength(1);
    await reply(UNDO, json({ trip: trip(9, "Antes") }));
  });

  it("conflito: recarrega a viagem e só então avisa; não diz que desfez", async () => {
    await ready();
    await clickUndo();
    await reply(UNDO, json({ error: "Mudou em outra aba." }, 409));
    expect(toast()).toBe("Salvo.");
    expect(busy()).toBe(true);
    await reply(TRIP, json(trip(12, "Da outra aba")));
    expect(title()).toBe("Da outra aba");
    expect(toast()).toBe("Mudou em outra aba.");
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(false);
  });

  it("conflito com falha ao recarregar diz isso", async () => {
    await ready();
    await clickUndo();
    await reply(UNDO, json({}, 409));
    await reply(TRIP, json({}, 500));
    expect(title()).toBe("Depois");
    expect(toast()).toBe(tx.conflictReloadFailed);
    expect(busy()).toBe(false);
  });

  it.each<[string, () => Response | Error, string]>([
    ["nada a desfazer", () => json({ error: "Não há o que desfazer." }, 400), "Não há o que desfazer."],
    ["recusa sem mensagem", () => new Response("<html>", { status: 502 }), tx.undoFailed],
    ["confirmação sem a viagem", () => json({}), tx.undoFailed],
    ["rede caída", () => new TypeError("Failed to fetch"), tx.connectionLost],
  ])("%s: mantém a viagem, avisa e libera a trava", async (_, res, message) => {
    await ready();
    await clickUndo();
    await reply(UNDO, res());
    expect(title()).toBe("Depois");
    expect(toast()).toBe(message);
    expect(undoButton()).toBeUndefined();
    expect(busy()).toBe(false);
    expect(callsTo(TRIP)).toHaveLength(0);
    await saveOk(trip(9, "Mais"));
    expect(title()).toBe("Mais");
  });
});

describe("viagem que volta a rascunho leva à conversa", () => {
  const draft = () => trip(9, "Rascunho", { stage: "frame" });
  const left = () => {
    expect(spies.replace).toEqual(["/chat/abcdefghij"]);
    // a página fica como estava até sair
    expect(title()).not.toBe("Rascunho");
    expect(busy()).toBe(false);
  };

  it("ao desfazer", async () => {
    await open();
    await saveOk(trip(8, "Depois"));
    await clickUndo();
    await reply(UNDO, json({ trip: draft() }));
    left();
    expect(toast()).not.toBe(tx.undone);
  });

  it("ao salvar", async () => {
    await open();
    await edit();
    await reply(OPS, ndjson({ type: "done", trip: draft() }));
    left();
    expect(toast()).toBeUndefined();
  });

  it("ao recarregar num conflito", async () => {
    await open();
    await edit();
    await reply(OPS, json({ error: "Mudou em outra aba." }, 409));
    await reply(TRIP, json(draft()));
    left();
    expect(toast()).toBe("Mudou em outra aba.");
  });

  it("ao abrir: nada é desenhado", async () => {
    await open(draft());
    expect(spies.replace).toEqual(["/chat/abcdefghij"]);
    expect(host.container.textContent).toBe("");
    expect(screen.header).toBeUndefined();
  });
});

describe("correção da revisão", () => {
  const REVIEWED = 5;
  const finding = { id: "dia-um", category: "other", severity: "high", action: "fix", message: "Achado.", topic: "x", fix: [OP] };
  const second = { ...finding, id: "dia-dois" };
  const ready = async () => {
    reviewBody = { at: "2026-10-06T12:00:00.000Z", version: REVIEWED, findings: [finding, second] };
    await open();
    await openChat();
    expect(screen.chat.review.findings).toHaveLength(2);
  };
  const apply = () => start(() => screen.chat.review.apply(finding as never, [OP]));

  it("vai com a versão da revisão, não com a da tela, e fecha o achado", async () => {
    await ready();
    await apply();
    expect(callsTo(OPS)[0].body).toEqual({ baseVersion: REVIEWED, ops: [OP] });
    expect(toast()).toBe(pt.logistics.working);
    await reply(OPS, ndjson({ type: "done", trip: trip(8, "Corrigida") }));
    expect(title()).toBe("Corrigida");
    expect(toast()).toBe(pt.review.applied);
    expect(undoButton()).toBeDefined();
    expect(callsTo(`${REVIEW}/dismiss`)[0].body).toEqual({ id: "dia-um", resolved: true });
    expect(screen.chat.review.findings).toHaveLength(1);
  });

  it.each<[string, () => Response]>([
    ["status 409", () => json({ error: "Mudou em outra aba." }, 409)],
    ["evento no meio da resposta", () => ndjson({ type: "error", error: "Mudou em outra aba.", conflict: true })],
  ])("conflito (%s): recarrega uma vez, tem aviso próprio e não fecha o achado", async (_, res) => {
    await ready();
    await apply();
    await reply(OPS, res());
    expect(toast()).toBe(pt.logistics.working);
    expect(busy()).toBe(true);
    await reply(TRIP, json(trip(12, "Da outra aba")));
    expect(callsTo(TRIP)).toHaveLength(1);
    expect(title()).toBe("Da outra aba");
    expect(toast()).toBe(pt.review.changedSince);
    expect(busy()).toBe(false);
    expect(callsTo(`${REVIEW}/dismiss`)).toHaveLength(0);
    expect(screen.chat.review.findings).toHaveLength(2);
    await later(6999);
    expect(toast()).toBe(pt.review.changedSince);
    await later(1);
    expect(toast()).toBeUndefined();
  });

  it("conflito com falha ao recarregar mantém o aviso próprio e libera a trava", async () => {
    await ready();
    await apply();
    await reply(OPS, json({}, 409));
    await reply(TRIP, json({}, 500));
    expect(title()).toBe("Antes");
    expect(toast()).toBe(pt.review.changedSince);
    expect(busy()).toBe(false);
  });

  it("depois de um conflito as outras correções ficam para trás; depois de outra falha, não", async () => {
    reviewBody = { at: "2026-10-06T12:00:00.000Z", version: VERSION, findings: [finding] };
    await open();
    await openChat();
    expect(screen.chat.review.staleOps([OP])).toBe(false);
    await apply();
    await reply(OPS, json({ error: "Não deu." }, 500));
    expect(toast()).toBe("Não deu.");
    expect(screen.chat.review.staleOps([OP])).toBe(false);
    await apply();
    await reply(OPS, json({}, 409));
    await reply(TRIP, json(trip(VERSION, "Da outra aba")));
    expect(screen.chat.review.staleOps([OP])).toBe(true);
  });

  it("barrada por uma escrita em andamento não conta como conflito", async () => {
    reviewBody = { at: "2026-10-06T12:00:00.000Z", version: VERSION, findings: [finding] };
    await open();
    await openChat();
    // um conflito anterior não pode vazar para a tentativa seguinte
    await edit();
    await reply(OPS, json({}, 409));
    await reply(TRIP, json(trip(VERSION, "Da outra aba")));
    await start(() => screen.chat.writeLock.begin());
    await apply();
    expect(callsTo(OPS)).toHaveLength(1);
    expect(screen.chat.review.staleOps([OP])).toBe(false);
  });
});

describe("fim de uma resposta da agente", () => {
  const effect = (over: Partial<TurnEffect>): TurnEffect => ({ reload: false, last: null, labels: [], review: false, ...over });
  const turn = async (over: Partial<TurnEffect>) => {
    await open();
    await openChat();
    await start(() => screen.chat.onTurn(effect(over)));
  };

  it("mudança: recarrega a viagem e oferece desfazer", async () => {
    await turn({ reload: true, last: "change", labels: ["Hotel trocado.", "Regra nova."] });
    expect(toast()).toBeUndefined();
    await reply(TRIP, json(trip(8, "Da agente")));
    expect(title()).toBe("Da agente");
    expect(toast()).toBe("Hotel trocado. Regra nova.");
    expect(undoButton()).toBeDefined();
    await later(6499);
    expect(toast()).toBeDefined();
    await later(1);
    expect(toast()).toBeUndefined();
  });

  it("mudança sem rótulo usa o texto geral", async () => {
    await turn({ reload: true, last: "change" });
    await reply(TRIP, json(trip(8, "Da agente")));
    expect(toast()).toBe(pt.tripChat.changed);
  });

  it("desfeito pela agente: avisa sem oferecer outro desfazer", async () => {
    await turn({ reload: true, last: "undo" });
    await reply(TRIP, json(trip(8, "Da agente")));
    expect(toast()).toBe(tx.undone);
    expect(undoButton()).toBeUndefined();
  });

  it("resposta cortada: recarrega sem aviso", async () => {
    await turn({ reload: true });
    await reply(TRIP, json(trip(8, "Da agente")));
    expect(title()).toBe("Da agente");
    expect(toast()).toBeUndefined();
  });

  it("falha ao recarregar: diz isso e não oferece desfazer", async () => {
    await turn({ reload: true, last: "change", labels: ["Hotel trocado."] });
    await reply(TRIP, json({}, 500));
    expect(title()).toBe("Antes");
    expect(toast()).toBe(pt.tripChat.reloadFailed);
    expect(undoButton()).toBeUndefined();
    await later(7999);
    expect(toast()).toBeDefined();
    await later(1);
    expect(toast()).toBeUndefined();
  });

  it.each([
    ["com texto", "Mudou fora da conversa.", "Mudou fora da conversa."],
    ["sem texto", "", tx.conflictFallback],
  ])("conflito %s segue o caminho da página, mesmo com uma mudança gravada", async (_, conflict, message) => {
    await turn({ conflict, reload: true, last: "change", labels: ["Hotel trocado."] });
    await reply(TRIP, json(trip(12, "Da outra aba")));
    expect(title()).toBe("Da outra aba");
    expect(toast()).toBe(message);
    expect(undoButton()).toBeUndefined();
  });

  it("resposta que não mexeu na viagem não busca nada", async () => {
    await turn({});
    expect(callsTo(TRIP)).toHaveLength(0);
    expect(toast()).toBeUndefined();
  });

  it("achado fechado na conversa: relê os achados", async () => {
    await open();
    await openChat();
    expect(screen.chat.review.findings).toBeNull();
    reviewBody = { at: "2026-10-06T12:00:00.000Z", version: VERSION, findings: [] };
    await start(() => screen.chat.onTurn(effect({ review: true })));
    expect(screen.chat.review.findings).toEqual([]);
    expect(callsTo(TRIP)).toHaveLength(0);
  });
});
