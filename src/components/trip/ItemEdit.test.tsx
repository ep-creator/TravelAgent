/**
 * O formulário de uma atividade, da digitação à resposta do servidor: só fecha quando gravou, e o que a pessoa digitou
 * sobrevive a qualquer falha. A página e a linha do tempo rodam inteiras no React de verdade; cada pedido à rede fica
 * parado até o teste responder.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/i18n/client";
import { getDict } from "@/lib/i18n/dict";
import type { Locale } from "@/lib/i18n/locale";
import type { Item, Trip } from "@/lib/trip/schema";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import { createHost, propsOf, type HostNode } from "./__fixtures__/react-host";

const spies = vi.hoisted(() => ({ pickDay: (() => {}) as (n: number) => void }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace() {} }) }));
vi.mock("@/lib/map/view", () => ({ useMapMode() {} }));
vi.mock("./header/TripHeader", () => ({ TripHeader: () => null }));
vi.mock("./DayList", async (original) => ({
  ...(await original<object>()),
  DayList: ({ onPick }: { onPick: (n: number) => void }) => ((spies.pickDay = onPick), null),
}));
vi.mock("./Logistics", () => ({ Logistics: () => null }));
vi.mock("./Overview", () => ({ Overview: () => null }));

const OPS = "/api/trips/abcdefghij/ops";
const TRIP = "/api/trips/abcdefghij";
const item = (title: string, over: Partial<Item> = {}): Item => ({ slot: "morning", placeId: null, title, note: `Nota de ${title}`, walkMinFromPrev: null, role: "anchor", ...over });
const CASTELO = item("Castelo");
const MIRANTE = item("Mirante", { slot: "afternoon", tip: "Vá cedo", durationMin: 60 });
const trip = (version: number, items: Item[] = [CASTELO, MIRANTE]): Trip => {
  const t = lodgingTrip();
  return { ...t, stage: "ready", version, days: t.days.map((d) => (d.n === 1 ? { ...d, items } : d)) };
};

type Pending = { url: string; body: { baseVersion: number; ops: unknown[] }; resolve: (r: Response) => void; reject: (e: Error) => void };
let calls: Pending[] = [];
let waiting: Pending[] = [];
let host: Awaited<ReturnType<typeof createHost>>;

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  });
const start = async (f: () => unknown) => {
  await act(async () => void f());
  await settle();
};
const reply = async (url: string, res: Response | Error) => {
  const p = waiting.shift();
  expect(p?.url).toBe(url);
  if (res instanceof Error) p!.reject(res);
  else p!.resolve(res);
  await settle();
};
const saved = (next: Trip) => new Response(JSON.stringify({ type: "done", trip: next }) + "\n");
const conflict = () => Response.json({ error: "Mudou em outra aba." }, { status: 409 });
const sent = () => calls.filter((c) => c.url === OPS).map((c) => c.body);

const screen = () => host.container.findAll((n) => n.attributes.get("id") === "panel-roteiro")[0];
const tag = (root: HostNode, name: string) => root.findAll((n) => n.nodeName === name);
const button = (root: HostNode, label: string) => tag(root, "BUTTON").find((b) => b.textContent === label || b.attributes.get("aria-label") === label);
const click = (root: HostNode, label: string) => start(() => (propsOf(button(root, label)!).onClick as () => void)());
const forms = () => tag(screen(), "FORM");
const form = () => forms()[0];
const input = (id: string, f = form()) => f.findAll((n) => n.attributes.get("id")?.startsWith(`edit-${id}`) ?? false)[0];
const field = (id: string, f = form()) => propsOf(input(id, f));
const labelled = (label: string, f = form()) => propsOf(f.findAll((n) => n.attributes.get("aria-label") === label)[0]);
const change = (props: Record<string, unknown>, value: string) => start(() => (props.onChange as (e: unknown) => void)({ target: { value } }));
const submit = (f = form()) => (propsOf(f).onSubmit as (e: unknown) => void)({ preventDefault() {} });
const save = () => start(() => submit());
const escape = () => start(() => (propsOf(form()).onKeyDown as (e: unknown) => void)({ key: "Escape" }));
const notice = () => form().findAll((n) => n.attributes.get("role") === "alert")[0]?.textContent ?? "";
const row = (title: string) => tag(screen(), "LI").find((li) => li.textContent.includes(title) && !tag(li, "FORM").length)!;
const toast = () => host.container.findAll((n) => n.attributes.get("class")?.startsWith("toast ") ?? false)[0]?.textContent;

const pt = getDict("pt");
const open = async (initial = trip(7), locale: Locale = "pt") => {
  const { TripView } = await import("./TripView");
  await host.render(
    <LocaleProvider locale={locale}>
      <TripView initialTrip={initial} chat={false} />
    </LocaleProvider>,
  );
  await start(() => spies.pickDay(1));
};
/** Abre o Mirante para editar e digita um título e uma nota. */
const typed = async (locale: Locale = "pt") => {
  await open(trip(7), locale);
  await click(row("Mirante"), getDict(locale).item.edit);
  await change(field("title"), "Mirante ao pôr do sol");
  await change(field("note"), "Levar casaco");
};
const keepsText = () => {
  expect(field("title").value).toBe("Mirante ao pôr do sol");
  expect(field("note").value).toBe("Levar casaco");
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  calls = [];
  waiting = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const call = { url, body: init.body ? JSON.parse(String(init.body)) : undefined, resolve, reject };
    calls.push(call);
    waiting.push(call);
    return promise;
  });
  host = await createHost((name, value) => vi.stubGlobal(name, value));
});
afterEach(async () => {
  await host.unmount();
  expect(waiting.map((w) => w.url)).toEqual([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("salvar uma atividade", () => {
  it("o formulário espera a resposta e só fecha quando gravou", async () => {
    await typed();
    await save();
    expect(sent()).toEqual([
      {
        baseVersion: 7,
        ops: [{ kind: "updateItem", day: 1, index: 1, patch: { title: "Mirante ao pôr do sol", note: "Levar casaco", tip: "Vá cedo", slot: "afternoon", time: null, durationMin: 60 } }],
      },
    ]);
    keepsText();
    expect(button(form(), pt.item.saving)).toBeDefined();

    await reply(OPS, saved(trip(8, [CASTELO, { ...MIRANTE, title: "Mirante ao pôr do sol", note: "Levar casaco" }])));
    expect(forms()).toHaveLength(0);
    expect(row("Mirante ao pôr do sol")).toBeDefined();
    expect(toast()).toContain(pt.trip.itemSaved);
  });

  it("enquanto salva, não dá para mudar, cancelar nem fechar com Esc", async () => {
    await typed();
    await save();
    expect(field("title").readOnly).toBe(true);
    expect(propsOf(button(form(), pt.item.cancel)!).disabled).toBe(true);
    await escape();
    keepsText();
    await reply(OPS, new TypeError("Failed to fetch"));
    expect(field("title").readOnly).toBe(false);
    await escape();
    expect(forms()).toHaveLength(0);
  });

  it("dois cliques no mesmo instante enviam uma vez só, e o segundo não fecha o formulário", async () => {
    await typed();
    const f = form();
    await start(() => (submit(f), submit(f)));
    expect(sent()).toHaveLength(1);
    keepsText();
    // o segundo clique também não destrava o formulário antes da resposta do primeiro
    expect(button(form(), pt.item.saving)).toBeDefined();
    expect(field("title").readOnly).toBe(true);
    await save();
    expect(sent()).toHaveLength(1);
    await reply(OPS, Response.json({}, { status: 500 }));
    keepsText();
  });

  it.each<[string, () => Response | Error, (l: Locale) => string]>([
    ["rede caída", () => new TypeError("Failed to fetch"), (l) => getDict(l).trip.connectionLost],
    ["recusa do servidor", () => Response.json({ error: "Não deu agora." }, { status: 422 }), () => "Não deu agora."],
    ["erro do servidor sem texto", () => new Response("<html>", { status: 502 }), (l) => getDict(l).trip.saveFailed],
  ])("%s: continua aberto com o texto, avisa no idioma da pessoa e deixa tentar de novo", async (_, res, message) => {
    for (const locale of ["pt", "en"] as const) {
      calls = [];
      await host.unmount();
      host = await createHost((name, value) => vi.stubGlobal(name, value));
      await typed(locale);
      await save();
      await reply(OPS, res());
      keepsText();
      expect(toast()).toBe(message(locale));
      await save();
      expect(sent()).toHaveLength(2);
      expect(sent()[1]).toEqual(sent()[0]);
      await reply(OPS, saved(trip(8)));
      expect(forms()).toHaveLength(0);
    }
  });

  it("mexer em outra atividade com o formulário aberto não apaga o texto", async () => {
    await typed();
    await click(row("Castelo"), pt.item.remove);
    await reply(OPS, saved(trip(8, [MIRANTE])));
    keepsText();
    await save();
    expect(sent()[1]).toMatchObject({ baseVersion: 8, ops: [{ index: 0 }] });
    await reply(OPS, saved(trip(9)));
  });

  it("mover para outro dia também só fecha quando gravou", async () => {
    await open();
    await click(row("Mirante"), pt.item.edit);
    await change(labelled(pt.item.moveToDay), "3");
    await save();
    expect(sent()[0].ops).toEqual([{ kind: "moveToDay", fromDay: 1, index: 1, toDay: 3, slot: "afternoon" }]);
    await reply(OPS, new TypeError("Failed to fetch"));
    expect(labelled(pt.item.moveToDay).value).toBe(3);
    await save();
    await reply(OPS, saved(trip(8, [CASTELO])));
    expect(forms()).toHaveLength(0);
  });
});

describe("texto e dia juntos", () => {
  const both = {
    baseVersion: 7,
    ops: [
      { kind: "updateItem", day: 1, index: 1, patch: { title: "Mirante ao pôr do sol", note: "Levar casaco", tip: "Vá cedo", slot: "evening", time: null, durationMin: 60 } },
      { kind: "moveToDay", fromDay: 1, index: 1, toDay: 3, slot: "evening" },
    ],
  };
  const typedBoth = async () => {
    await typed();
    await change(labelled(pt.item.slot), "evening");
    await change(labelled(pt.item.moveToDay), "3");
  };

  it("vão num pedido só, e o aviso diz os dois e oferece desfazer", async () => {
    await typedBoth();
    await save();
    expect(sent()).toEqual([both]);
    await reply(OPS, saved(trip(8, [CASTELO])));
    expect(forms()).toHaveLength(0);
    expect(toast()).toContain(pt.trip.savedAndMoved(3));
    expect(toast()).toContain(pt.trip.undo);
  });

  it("falhou: o texto e o dia continuam no formulário, e tentar de novo manda os dois", async () => {
    await typedBoth();
    await save();
    await reply(OPS, new TypeError("Failed to fetch"));
    keepsText();
    expect(labelled(pt.item.moveToDay).value).toBe(3);
    await save();
    expect(sent()[1]).toEqual(both);
    await reply(OPS, saved(trip(8, [CASTELO])));
  });

  it("a atividade mudou de posição em outra aba: os dois acertam a mesma atividade", async () => {
    await typedBoth();
    await save();
    await reply(OPS, conflict());
    await reply(TRIP, Response.json(trip(12, [MIRANTE, CASTELO])));
    await save();
    expect(sent()[1]).toMatchObject({ baseVersion: 12, ops: [{ kind: "updateItem", index: 0 }, { kind: "moveToDay", index: 0 }] });
    await reply(OPS, saved(trip(13, [CASTELO])));
  });
});

describe("horário ou duração que não servem", () => {
  const problem = (id: string) => {
    const described = field(id)["aria-describedby"];
    return described ? form().findAll((n) => n.attributes.get("id") === described)[0]?.textContent : undefined;
  };
  const focused = () => host.container.ownerDocument!.focused?.attributes.get("id");

  it.each(["pt", "en"] as const)("%s: duração curta não é enviada; o campo diz o problema e recebe o foco", async (locale) => {
    const tx = getDict(locale).item;
    await typed(locale);
    await change(field("dur"), "3");
    await save();
    expect(sent()).toEqual([]);
    expect(problem("dur")).toBe(tx.durationInvalid(5, 720));
    expect(field("dur")["aria-invalid"]).toBe(true);
    expect(field("dur").value).toBe("3");
    expect(focused()).toBe(input("dur").attributes.get("id"));
    keepsText();
  });

  it("letras na duração continuam à vista e são avisadas: o campo é de texto, porque o de número as descarta calado", async () => {
    await typed();
    expect(field("dur")).toMatchObject({ type: "text", inputMode: "decimal" });
    await change(field("dur"), "abc");
    await save();
    expect(sent()).toEqual([]);
    expect(field("dur").value).toBe("abc");
    expect(problem("dur")).toBe(pt.item.durationInvalid(5, 720));
  });

  it("horário incompleto, que o navegador entrega vazio, também é avisado", async () => {
    await typed();
    input("time").validity.badInput = true;
    await save();
    expect(sent()).toEqual([]);
    expect(problem("time")).toBe(pt.item.timeInvalid);
    expect(focused()).toBe(input("time").attributes.get("id"));
  });

  it("os dois errados: os dois avisos, e o foco no primeiro", async () => {
    await typed();
    input("time").validity.badInput = true;
    await change(field("dur"), "721");
    await save();
    expect(problem("time")).toBe(pt.item.timeInvalid);
    expect(problem("dur")).toBe(pt.item.durationInvalid(5, 720));
    expect(focused()).toBe(input("time").attributes.get("id"));
  });

  it("mexer no campo tira o aviso, e o valor certo é salvo", async () => {
    await typed();
    await change(field("dur"), "3");
    await save();
    await change(field("dur"), "30");
    expect(problem("dur")).toBeUndefined();
    expect(field("dur")["aria-invalid"]).toBeFalsy();
    await save();
    expect(sent()[0].ops).toMatchObject([{ patch: { durationMin: 30 } }]);
    await reply(OPS, saved(trip(8)));
  });

  it("campo vazio continua valendo e limpa o valor", async () => {
    await typed();
    await change(field("dur"), "");
    await save();
    expect(sent()[0].ops).toMatchObject([{ patch: { durationMin: null, time: null } }]);
    await reply(OPS, saved(trip(8)));
  });

  it("mudando só o dia, o valor que não serve também segura o envio", async () => {
    await open();
    await click(row("Mirante"), pt.item.edit);
    await change(field("dur"), "3");
    await change(labelled(pt.item.moveToDay), "3");
    await save();
    expect(sent()).toEqual([]);
    expect(problem("dur")).toBe(pt.item.durationInvalid(5, 720));
  });
});

describe("conflito ao salvar uma atividade", () => {
  /** Digita, salva e recebe o conflito com a viagem que está gravada agora. */
  const clash = async (items: Item[]) => {
    await typed();
    await save();
    await reply(OPS, conflict());
    await reply(TRIP, Response.json(trip(12, items)));
    expect(toast()).toBe("Mudou em outra aba.");
  };
  const patchOf = (n: number) => sent()[n].ops[0] as { index: number; patch: Record<string, unknown> };

  it("a outra aba não mexeu nesta atividade: o texto fica e salvar de novo grava", async () => {
    await clash([{ ...CASTELO, note: "Fechado" }, MIRANTE]);
    keepsText();
    expect(notice()).toBe("");
    await save();
    expect(sent()[1].baseVersion).toBe(12);
    expect(patchOf(1)).toMatchObject({ index: 1, patch: { title: "Mirante ao pôr do sol", note: "Levar casaco" } });
    await reply(OPS, saved(trip(13)));
    expect(forms()).toHaveLength(0);
  });

  it("a atividade mudou de posição: salvar de novo acerta a mesma atividade", async () => {
    await clash([MIRANTE, item("Museu"), CASTELO]);
    keepsText();
    await save();
    expect(patchOf(1).index).toBe(0);
    await reply(OPS, saved(trip(13)));
  });

  it("a outra aba mudou o mesmo campo: mostra o valor de lá antes de a pessoa trocar", async () => {
    await clash([CASTELO, { ...MIRANTE, title: "Mirante novo", note: "Comprar ingresso" }]);
    keepsText();
    expect(notice()).toContain("Mirante novo");
    expect(notice()).toContain("Comprar ingresso");
    await save();
    await reply(OPS, saved(trip(13)));
    expect(forms()).toHaveLength(0);
  });

  it("a outra aba mudou um campo que a pessoa não tocou: o formulário adota o valor de lá", async () => {
    await clash([CASTELO, { ...MIRANTE, slot: "morning", tip: "Leve água", durationMin: 90 }]);
    keepsText();
    expect(notice()).toBe("");
    expect(labelled(pt.item.tip).value).toBe("Leve água");
    await save();
    expect(patchOf(1).patch).toMatchObject({ slot: "morning", tip: "Leve água", durationMin: 90, note: "Levar casaco" });
    await reply(OPS, saved(trip(13)));
  });

  it("a atividade saiu do dia: o texto continua à vista, mas não é salvo por cima de outra", async () => {
    await clash([CASTELO, item("Museu", { placeId: "outro" })]);
    keepsText();
    expect(notice()).toBe(pt.item.gone);
    expect(propsOf(button(form(), pt.item.save)!).disabled).toBe(true);
    await save();
    expect(sent()).toHaveLength(1);
    expect(row("Museu")).toBeDefined();
    await click(form(), pt.item.cancel);
    expect(forms()).toHaveLength(0);
  });

  it("não deu para carregar a versão nova: o texto fica", async () => {
    await typed();
    await save();
    await reply(OPS, conflict());
    await reply(TRIP, new TypeError("Failed to fetch"));
    keepsText();
    expect(toast()).toBe(pt.trip.conflictReloadFailed);
  });
});
