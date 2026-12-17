/**
 * A Logística: o que cada bloco mostra, quem pode mudar o quê e qual operação cada controle pede. A tela roda inteira
 * no React de verdade; quem salva é um espião que responde quando o teste manda. A aparência se confere no navegador.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TripFrame } from "@/lib/frame/schema";
import { LocaleProvider } from "@/lib/i18n/client";
import { getDict } from "@/lib/i18n/dict";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import { lodgingTrip } from "@/lib/trip/engine/__fixtures__/trip";
import type { TripOp } from "@/lib/trip/engine/ops";
import type { Trip } from "@/lib/trip/schema";
import { createHost, propsOf, type HostNode } from "./__fixtures__/react-host";
import type { Logistics as LogisticsType } from "./Logistics";
import type { DoneMsg } from "./logistics/LodgingControls";

type Props = Parameters<typeof LogisticsType>[0];
type Saved = { op: TripOp; done: DoneMsg; opts?: { long?: boolean }; finish: (ok: boolean) => Promise<void> };
let host: Awaited<ReturnType<typeof createHost>>;
let saved: Saved[];

/** Lisboa (três hotéis, sem carro) e Porto (com carro), duas regras escritas e um fato da pessoa. */
function trip(change?: (f: TripFrame, p: TravelerProfile) => void): Trip {
  const t = lodgingTrip();
  const profile = {
    ...t.profile,
    rules: [{ id: "r1", source: "ui", text: "Nada de trilhas", kind: "free" }, { id: "r2", source: "ui", text: "Pelo menos 3 noites em cada cidade", kind: "minNightsPerBase", value: 3 }],
    facts: [{ id: "f1", text: "Passaporte brasileiro", at: "2026-10-05T12:00:00.000Z", source: "chat" }],
  } as unknown as TravelerProfile;
  t.frame!.car.perBase.porto = { use: true, why: "vale do Douro" };
  change?.(t.frame!, profile);
  return { ...t, stage: "ready", profile };
}

const onEdit: Props["onEdit"] = (op, done, opts) =>
  new Promise<boolean>((resolve) => void saved.push({ op, done, opts, finish: (ok) => act(async () => resolve(ok)) }));

const show = async (props: Partial<Props> & { trip: Trip }, locale: Locale = "pt") => {
  const { Logistics } = await import("./Logistics");
  await host.render(
    <LocaleProvider locale={locale}>
      <Logistics {...props} />
    </LocaleProvider>,
  );
};
const edit = (over: Partial<Props> = {}) => show({ trip: trip(), onEdit, ...over });

const all = (name: string, root: HostNode = host.container) => root.findAll((n) => n.nodeName === name);
const attr = (n: HostNode, name: string) => n.attributes.get(name);
const text = (n: HostNode) => n.textContent.replace(/\s+/g, " ").trim();
const titles = () => all("H3").map(text);
const block = (title: string) => all("SECTION").find((s) => all("H3", s)[0].textContent === title)!;
const button = (label: string) => {
  const found = all("BUTTON").filter((b) => attr(b, "aria-label") === label || text(b) === label);
  if (found.length !== 1) throw new Error(`${found.length} botões "${label}"`);
  return found[0];
};
const off = (n: HostNode) => !!propsOf(n).disabled;
const click = (label: string) => act(async () => (propsOf(button(label)).onClick as () => void)());
const ruleForm = () => all("FORM", block(getDict("pt").rules.title))[0];
const ruleInput = () => all("INPUT", ruleForm())[0];
const type = (value: string) => act(async () => (propsOf(ruleInput()).onChange as (e: unknown) => void)({ target: { value } }));
const submit = () => act(async () => (propsOf(ruleForm()).onSubmit as (e: unknown) => void)({ preventDefault() {} }));
/** Os controles que salvam e estão ligados agora (a busca de hotel não salva nada). */
const enabled = () => [...all("BUTTON"), ...all("SELECT")].filter((n) => !off(n) && propsOf(n).type !== "submit").length;

const pt = getDict("pt");
const tx = pt.logistics;

beforeEach(async () => {
  saved = [];
  host = await createHost((name, value) => vi.stubGlobal(name, value));
});
afterEach(async () => {
  await host.unmount();
  vi.unstubAllGlobals();
});

describe("blocos", () => {
  it.each(["pt", "en"] as const)("na ordem, com a revisão antes dos alertas (%s)", async (locale) => {
    await show({ trip: trip(), onEdit, review: <h3>REVISÃO</h3> }, locale);
    const t = getDict(locale);
    expect(titles()).toEqual(["REVISÃO", t.checks.title, t.rules.title, t.frame.flight, t.frame.lines.legs, t.frame.lodging, t.frame.car]);
    expect(text(all("H2")[0])).toBe(t.logistics.title);
  });

  it("viagem sem esqueleto não tem Logística", async () => {
    await show({ trip: { ...trip(), frame: undefined }, onEdit });
    expect(host.container.childNodes).toEqual([]);
  });

  it("sem alertas nem regras, para quem só lê, os dois blocos somem; quem edita pode escrever a primeira regra", async () => {
    const bare = trip((f, p) => {
      Object.assign(p, { rules: [], facts: [], lodging: undefined });
      f.car.perBase.porto = { use: false, why: "" };
    });
    await show({ trip: bare, readOnly: true });
    expect(titles()).toEqual([pt.frame.flight, pt.frame.lines.legs, pt.frame.lodging, pt.frame.car]);
    await show({ trip: bare, onEdit });
    expect(titles()[0]).toBe(pt.rules.title);
    expect(text(block(pt.rules.title))).toContain(pt.rules.empty);
  });

  it("o alerta diz a gravidade para o leitor de tela e de que dia é", async () => {
    await show({ trip: trip((f) => void (f.bases[0].areas[0].stays[0].breakfast = false)), readOnly: true });
    const rows = all("LI", block(pt.checks.title)).map(text);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(Object.values(pt.checks.severity).some((s) => r.startsWith(`${s}: `))).toBe(true);
  });
});

describe("só leitura", () => {
  it.each([
    ["readOnly", { readOnly: true, onEdit, review: <h3>REVISÃO</h3>, reviewCounts: new Map([["porto", 2]]), onOpenReview: () => {} }],
    ["sem quem salve", {}],
  ])("%s: nenhum controle, e os fatos da pessoa não aparecem", async (_, props) => {
    await show({ trip: trip(), ...props });
    for (const tag of ["BUTTON", "INPUT", "SELECT", "FORM", "DETAILS"]) expect(all(tag)).toEqual([]);
    expect(text(host.container)).not.toContain("Passaporte");
    expect(text(host.container)).not.toContain("REVISÃO");
    expect(text(block(pt.rules.title))).toContain("Nada de trilhas");
  });
});

describe("regras e fatos", () => {
  it("lista as escritas e as automáticas, marcadas, e os fatos só para quem edita", async () => {
    await edit();
    const rows = all("LI", block(pt.rules.title)).map(text);
    expect(rows[0]).toBe("Nada de trilhasRemover");
    expect(rows.some((r) => r.includes(pt.rules.auto))).toBe(true);
    expect(rows.at(-1)).toBe("Passaporte brasileiroRemover");
  });

  it("o campo tem rótulo, dica ligada e limite; vazio ou só com espaços não adiciona", async () => {
    await edit();
    const input = ruleInput();
    expect(attr(all("LABEL", ruleForm())[0], "for")).toBe(attr(input, "id"));
    expect(attr(input, "aria-describedby")).toBe(attr(all("P", ruleForm())[0], "id"));
    expect(propsOf(input).maxLength).toBe(200);
    expect(off(button(pt.rules.add))).toBe(true);
    await type("   ");
    expect(off(button(pt.rules.add))).toBe(true);
    await submit();
    expect(saved).toEqual([]);
  });

  it("adicionar manda o texto sem espaços em volta e só limpa o campo quando salvou", async () => {
    await edit();
    await type("  Sem ônibus ");
    await submit();
    expect(saved[0]).toMatchObject({ op: { kind: "addRule", rule: { kind: "free", text: "Sem ônibus" } }, done: pt.rules.added });
    await saved[0].finish(false);
    expect(propsOf(ruleInput()).value).toBe("  Sem ônibus ");
    await submit();
    await saved[1].finish(true);
    expect(propsOf(ruleInput()).value).toBe("");
  });

  it("remover pede a regra ou o fato certo", async () => {
    await edit();
    await click(`${pt.rules.remove}: Nada de trilhas`);
    expect(saved[0]).toMatchObject({ op: { kind: "removeRule", id: "r1" }, done: pt.rules.removed });
    await saved[0].finish(true);
    await click(`${pt.facts.remove}: Passaporte brasileiro`);
    expect(saved[1]).toMatchObject({ op: { kind: "removeFact", id: "f1" }, done: pt.facts.removed });
  });
});

describe("uma mudança por vez", () => {
  it("enquanto uma roda, todos os controles desligam e outro clique não manda nada; depois religam, mesmo se falhou", async () => {
    await edit();
    const before = enabled();
    await click(`${pt.rules.remove}: Nada de trilhas`);
    expect(enabled()).toBe(0);
    await click(tx.car("Lisboa"));
    expect(saved).toHaveLength(1);
    await saved[0].finish(false);
    expect(enabled()).toBe(before);
  });

  it("outra escrita da viagem em andamento desliga tudo, mas o que se digita fica", async () => {
    await edit();
    await type("Sem ônibus");
    await edit({ busy: true });
    expect(enabled()).toBe(0);
    await submit();
    expect(saved).toEqual([]);
    expect(propsOf(ruleInput()).value).toBe("Sem ônibus");
  });

  it("o campo e a trava continuam valendo quando a viagem salva volta diferente", async () => {
    await edit();
    await type("Sem ônibus");
    await click(tx.car("Lisboa"));
    await edit({ trip: trip((f) => (f.car.perBase.lisboa = { use: true, why: "" })) });
    expect(enabled()).toBe(0);
    await saved[0].finish(true);
    expect(enabled()).toBeGreaterThan(0);
    expect(propsOf(ruleInput()).value).toBe("Sem ônibus");
  });
});

describe("voo", () => {
  it("sem duração: o escolhido e a outra opção dizem que ela não foi informada, em português e em inglês", async () => {
    const t = trip((f) => f.flights.options.forEach((o) => (o.durationMin = 0)));
    await edit({ trip: t });
    expect(text(block(pt.frame.flight))).toContain("direto · duração não informada");
    expect(text(block(pt.frame.flight))).toContain("Azul · 1 escala · duração não informada");
    await show({ trip: t, onEdit }, "en");
    const en = text(block(getDict("en").frame.flight));
    expect(en).toContain("nonstop · duration not given");
    expect(en).toContain("Azul · 1 stop · duration not given");
  });

  it("o escolhido com preço por pessoa, total e link; o outro se escolhe pela posição na lista", async () => {
    await edit();
    const t = text(block(pt.frame.flight));
    expect(t).toContain("O melhor · Recife (REC) ⇄ Lisboa (LIS) · TAPdireto · 9 h~R$ 5.000 por pessoa ·R$ 10.000 ida e volta, todos Google · Ver voo");
    expect(attr(all("A", block(pt.frame.flight))[0], "href")).toBe("https://example.com/flights");
    expect(t).toContain("O mais barato · Azul · 1 escala · 13 h 20R$ 7.000");
    await click(`${tx.choose}: ${tx.flightLabel.cheapest}`);
    expect(saved[0]).toMatchObject({ op: { kind: "setFlight", option: 1 }, done: tx.done.flight });
  });

  it("faixa típica e nota; preço estimado sem companhia; uma pessoa só, sem a conta por pessoa", async () => {
    const change = (f: TripFrame) => Object.assign(f.flights, { typicalRange: { low: 5000, high: 9000 }, note: "Preço de ontem.", options: [{ ...f.flights.options[0], source: "estimate" }] });
    await show({ trip: trip(change), readOnly: true });
    expect(text(block(pt.frame.flight))).toContain("Faixa típica no Google: R$ 5.000–9.000 (~R$ 2.500–4.500/pessoa)Preço de ontem.");
    expect(text(block(pt.frame.flight))).toContain("estimativa de preço");
    await show({ trip: trip((f) => (change(f), (f.people.adults = 1))), readOnly: true });
    expect(text(block(pt.frame.flight))).not.toContain("~");
  });

  it("sem opção: diz que não achou, com o link da busca", async () => {
    await show({ trip: trip((f) => (f.flights.options = [])), readOnly: true });
    expect(text(block(pt.frame.flight))).toBe(`${pt.frame.flight}${pt.frame.noFlights} ${pt.frame.googleFlights}`);
  });
});

describe("trechos", () => {
  it("cada um com o meio, a duração e o preço; sem preço, diz por quê", async () => {
    await show({ trip: trip((f) => void f.legs.push({ from: "Porto", to: "Braga", mode: "bus", source: "estimate" })), readOnly: true });
    expect(all("LI", block(pt.frame.lines.legs)).map(text)).toEqual([
      "Recife →para LisboaAviãoNo voo acima",
      "Lisboa →para PortoTrem · ~3 hR$ 200–300 por pessoa Estimativa",
      "Porto →para RecifeAviãoNo voo acima",
      "Porto →para BragaÔnibusSem custo estimado",
    ]);
  });

  it("tempo que veio do Google sai sem o ~", async () => {
    await show({ trip: trip((f) => void (f.legs[1].source = "google")), readOnly: true });
    expect(all("LI", block(pt.frame.lines.legs)).map(text)[1]).toBe("Lisboa →para PortoTrem · 3 hR$ 200–300 por pessoa Google");
  });
});

describe("hospedagem", () => {
  const rows = () => {
    const list = block(pt.frame.lodging).childNodes[1];
    return list.childNodes;
  };

  it("cada base com noites, bairro, hotel, diária e link", async () => {
    await show({ trip: trip((f) => Object.assign(f.bases[0].areas[0].stays[0], { why: "Fica no plano.", link: "https://example.com/sol" })), readOnly: true });
    expect(text(rows()[0])).toBe("Lisboa (3 noites)Bairro: BaixaHotel Baixa SolFica no plano.R$ 600 a diária Google · Ver hotel");
    expect(attr(all("A", rows()[0])[0], "href")).toBe("https://example.com/sol");
  });

  it("sem hotel escolhido, mostra a diária estimada e a busca no bairro com as datas", async () => {
    const noStay = (f: TripFrame) => void (f.bases[0].chosenStay = null);
    await show({ trip: trip(noStay), readOnly: true });
    expect(text(rows()[0])).toContain(`${tx.noHotel}R$ 400–600 a diária Estimativa · ${tx.seeStays}`);
    const href = () => decodeURIComponent(attr(all("A", rows()[0])[0], "href")!);
    expect(href()).toContain("Baixa");
    expect(href()).toContain("2026-11-10");
    // datas de exemplo não vão para a busca
    await show({ trip: trip((f) => (noStay(f), (f.dates.example = true))), readOnly: true });
    expect(href()).not.toContain("2026-11-10");
  });

  it("base com carro mostra o estacionamento do hotel; regra não cumprida ganha o aviso", async () => {
    await show({ trip: trip((_f, p) => void (p.lodging = { type: "hotel", breakfast: "required" })), readOnly: true });
    expect(text(rows()[0])).not.toContain("estacionamento");
    expect(text(rows()[1])).toContain(tx.parking.unknown);
    await show({ trip: trip((f, p) => ((p.lodging = { type: "hotel", breakfast: "required" }), (f.bases[0].chosenStay = 1))), readOnly: true });
    expect(text(rows()[0])).toContain(`Pousada do Rossio${pt.rules.unmet}`);
  });

  it("mais ou menos noites: operação demorada, com 'trabalhando' só na base mudada e o aviso dizendo quem cedeu a noite", async () => {
    await edit();
    await click(tx.moreNights("Porto"));
    expect(saved[0]).toMatchObject({ op: { kind: "setNights", base: "porto", nights: 3 }, opts: { long: true } });
    expect(text(rows()[1])).toContain(tx.working);
    expect(text(rows()[0])).not.toContain(tx.working);
    const next = trip((f) => ((f.bases[0].nights = 2), (f.bases[1].nights = 3)));
    expect((saved[0].done as (t: Trip) => string)(next)).toBe("Porto: 3 noites (Lisboa: 2).");
    await saved[0].finish(true);
    expect(text(rows()[1])).not.toContain(tx.working);
    await click(tx.fewerNights("Lisboa"));
    expect(saved[1].op).toEqual({ kind: "setNights", base: "lisboa", nights: 2 });
  });

  it("no limite de noites o botão desliga; com uma base só, o controle some", async () => {
    await edit({ trip: trip((f) => (f.bases[1].nights = 1)) });
    expect(off(button(tx.fewerNights("Porto")))).toBe(true);
    expect(off(button(tx.moreNights("Porto")))).toBe(false);
    expect(text(host.container)).toContain(tx.nights + "−");
    await edit({ trip: trip((f) => void f.bases.pop()) });
    expect(text(host.container)).not.toContain(tx.nights + "−");
  });

  it("os controles de hotel usam a mesma trava", async () => {
    await edit();
    await click(`${tx.choose}: Pousada do Rossio`);
    expect(saved[0]).toMatchObject({ op: { kind: "setHotel", base: "lisboa", area: 0, stay: 1 }, done: tx.done.hotel("Pousada do Rossio") });
    expect(enabled()).toBe(0);
  });

  it("o selo da revisão aparece só na base com pontos abertos e abre a dela, mesmo durante uma escrita", async () => {
    const opened: string[] = [];
    await edit({ reviewCounts: new Map([["porto", 2], ["lisboa", 0]]), onOpenReview: (id) => void opened.push(id), busy: true });
    await click(pt.review.baseCount(2));
    expect(opened).toEqual(["porto"]);
    await edit({ reviewCounts: new Map([["porto", 2]]) });
    expect(all("BUTTON").some((b) => attr(b, "aria-label") === pt.review.baseCount(2))).toBe(false);
  });
});

describe("carro", () => {
  it("mostra o preço por dia e o motivo onde há carro; o botão liga e desliga", async () => {
    await edit();
    const [lisboa, porto] = all("LI", block(pt.frame.car));
    expect([text(lisboa), text(porto)]).toEqual(["Lisboa: sem carro", "Porto: com carro · R$ 200–300 por dia Estimativa · vale do Douro"]);
    expect(attr(button(tx.car("Lisboa")), "aria-checked")).toBe("false");
    await click(tx.car("Lisboa"));
    expect(saved[0]).toMatchObject({ op: { kind: "setCar", base: "lisboa", use: true }, done: tx.done.carOn("Lisboa") });
    await saved[0].finish(true);
    await click(tx.car("Porto"));
    expect(saved[1]).toMatchObject({ op: { kind: "setCar", base: "porto", use: false }, done: tx.done.carOff("Porto") });
  });

  it("quem não dirige não vê o botão", async () => {
    await edit({ trip: trip((_f, p) => void (p.driving = "no")) });
    expect(all("BUTTON", block(pt.frame.car))).toEqual([]);
  });
});
