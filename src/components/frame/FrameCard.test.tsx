/**
 * O cartão do esqueleto: o que cada parte diz e o que cada botão manda para a conversa. O cartão roda inteiro no React
 * de verdade; a aparência se confere no navegador.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { exampleFrame } from "@/lib/frame/__fixtures__/frame";
import { frameBudget } from "@/lib/frame/budget";
import { frameMessagesFor } from "@/lib/frame/client";
import type { FramePeek } from "@/lib/frame/map";
import type { TripFrame } from "@/lib/frame/schema";
import { LocaleProvider } from "@/lib/i18n/client";
import { getDict } from "@/lib/i18n/dict";
import type { Locale } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import { createHost, propsOf, type HostNode } from "../trip/__fixtures__/react-host";

const NO_PROFILE = { inferred: [] } as TravelerProfile;
let host: Awaited<ReturnType<typeof createHost>>;
let sent: string[];
let peeks: (FramePeek | null)[];

/** Lisboa com dois bairros e três hotéis, Porto com um; dois voos; carro no Porto. */
function richFrame(change?: (f: TripFrame) => void): TripFrame {
  const f = exampleFrame();
  const [lisboa] = f.bases;
  const sol = lisboa.areas[0].stays[0];
  lisboa.areas[0].stays = [
    { ...sol, rating: 4.5, reviews: 1320, total: { low: 1500, high: 2100 }, link: "https://example.com/sol", why: "Fica no plano.", latitude: 38.7, longitude: -9.2, amenities: ["wifi", "bar", "spa", "pátio", "cofre"] },
    { ...sol, name: "Pousada do Rossio", breakfast: false, amenities: [], source: "osm", nightly: undefined },
  ];
  lisboa.areas.push({ name: "Chiado", latitude: 38.712, longitude: -9.142, why: "cafés", stays: [{ ...sol, name: "Hotel do Chiado" }] });
  f.flights.options = [
    { label: "best", price: { low: 10000, high: 10000 }, airlines: ["TAP"], stops: 0, durationMin: 545, source: "google" },
    { label: "cheapest", price: { low: 7001, high: 8000 }, airlines: ["Azul"], stops: 1, durationMin: 800, source: "google", link: "https://example.com/azul" },
  ];
  f.flights.fetchedAt = "2026-10-05T12:00:00.000Z";
  f.car.perBase.porto = { use: true, why: "vale do Douro" };
  change?.(f);
  f.budget = frameBudget(f, NO_PROFILE);
  return f;
}

type Shown = { profile?: TravelerProfile; active?: boolean; locale?: Locale };
const show = async (frame: TripFrame, { profile = NO_PROFILE, active = true, locale = "pt" }: Shown = {}) => {
  const { FrameCard } = await import("./FrameCard");
  await host.render(
    <LocaleProvider locale={locale}>
      <FrameCard frame={frame} profile={profile} active={active} onSend={(t) => void sent.push(t)} onPeek={(p) => void peeks.push(p)} />
    </LocaleProvider>,
  );
};

const all = (name: string, root: HostNode = host.container) => root.findAll((n) => n.nodeName === name);
const text = (n: HostNode) => n.textContent.replace(/\s+/g, " ").trim();
/** O texto de uma seção do cartão, pelo título. */
const section = (title: string) => all("SECTION").find((s) => all("H4", s)[0].textContent === title)!;
const buttons = (root?: HostNode) => all("BUTTON", root).map(text);
const click = (label: string, root?: HostNode) => act(async () => (propsOf(all("BUTTON", root).find((b) => text(b) === label)!).onClick as () => void)());
const attr = (n: HostNode, name: string) => n.attributes.get(name);
const tabs = () => host.container.findAll((n) => attr(n, "role") === "tab");
const selected = () => tabs().findIndex((t) => attr(t, "aria-selected") === "true");

beforeEach(async () => {
  sent = [];
  peeks = [];
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T12:00:00Z") });
  host = await createHost((name, value) => vi.stubGlobal(name, value));
});
afterEach(async () => {
  await host.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("ordem e estado do cartão", () => {
  it("aberto: as seções na ordem, o título ligado ao cartão e o selo de rascunho", async () => {
    await show(richFrame());
    expect(all("H4").map(text)).toEqual(["Rota", "Voo", "Hospedagem", "Carro", "Orçamento parcial"]);
    const card = all("ARTICLE")[0];
    expect(attr(card, "aria-labelledby")).toBe(attr(all("H3", card)[0], "id"));
    expect(text(card)).toContain("Esqueleto da viagemv1rascunho");
    expect(text(card)).toContain("10 a 15 nov · 6 dias · 2 pessoas");
  });

  it("em inglês: títulos, datas e valores no idioma da tela", async () => {
    await show(richFrame((f) => (f.dates.example = true)), { locale: "en" });
    const tx = getDict("en").frame;
    expect(all("H4").map(text)).toEqual([tx.route, tx.flight, tx.lodging, tx.car, tx.partialBudget]);
    expect(text(host.container)).toContain(`Nov 10 to 15 ${tx.exampleDates} · ${tx.days(6)}`);
    expect(text(section(tx.flight))).toContain("nonstop · 9 h 05");
  });

  it("versão anterior: recolhida, com tudo à vista e nada para clicar além das abas", async () => {
    await show(richFrame(), { active: false });
    expect(all("ARTICLE")).toEqual([]);
    expect(text(all("SUMMARY")[0])).toBe("Esqueleto v1 · versão anterior");
    expect(all("H4").map(text)).toEqual(["Rota", "Voo", "Hospedagem", "Carro", "Orçamento parcial"]);
    expect(buttons()).toEqual(["Lisboa", "Porto"]);
  });

  it("as observações só aparecem quando existem", async () => {
    await show(richFrame());
    const before = all("UL").length;
    await show(richFrame((f) => (f.notes = ["Porto fica para a volta."])));
    expect(all("UL")).toHaveLength(before + 1);
    expect(text(host.container)).toContain("Porto fica para a volta.");
  });
});

describe("rota", () => {
  it("as cidades com as noites, a volta e cada trecho com duração e preço", async () => {
    await show(richFrame());
    expect(text(section("Rota"))).toContain("Recife → Lisboa (3 noites) → Porto (2 noites) → Recife");
    expect(all("LI", section("Rota")).map(text)).toEqual(["Recife → Lisboaaviãono voo abaixo", "Lisboa → Portotrem · ~3 hR$ 200–300 por pessoa Estimativa", "Porto → Recifeaviãono voo abaixo"]);
  });

  it("sem trechos, parte do aeroporto de origem; trecho sem preço não inventa um", async () => {
    await show(richFrame((f) => (f.legs = [])));
    expect(text(section("Rota"))).toBe("RotaREC → Lisboa (3 noites) → Porto (2 noites)");
    await show(richFrame((f) => (f.legs = [{ from: "Lisboa", to: "Porto", mode: "bus", source: "estimate", durationMin: 45 }])));
    expect(all("LI", section("Rota")).map(text)).toEqual(["Lisboa → Portoônibus · ~45 min"]);
  });
});

describe("voo", () => {
  it("mostra o preço por pessoa e o total, marca o escolhido e deixa escolher o outro", async () => {
    await show(richFrame());
    const [best, cheap] = all("LI", section("Voo"));
    expect(text(best)).toBe("Melhor · TAPdireto · 9 h 05~R$ 5.000 por pessoa ·R$ 10.000 ida e volta, todos Google, 5 out · ver vooescolhido");
    expect(text(cheap)).toContain("1 escala · 13 h 20~R$ 3.501–4.000 por pessoa ·R$ 7.001–8.000");
    expect(all("A", section("Voo")).map((a) => attr(a, "href"))).toEqual(["https://example.com/flights", "https://example.com/azul"]);
    await click("Escolher", cheap);
    expect(sent).toEqual([frameMessagesFor("pt").chooseFlight("cheapest")]);
  });

  it("sem duração: diz que ela não foi informada, em português e em inglês", async () => {
    const frame = richFrame((f) => (f.flights.options[0].durationMin = 0));
    await show(frame);
    expect(text(all("LI", section("Voo"))[0])).toContain("direto · duração não informada");
    await show(frame, { locale: "en" });
    expect(text(all("LI", section(getDict("en").frame.flight))[0])).toContain("nonstop · duration not given");
  });

  it("escolha fora da lista cai na primeira opção, e só duas aparecem", async () => {
    await show(richFrame((f) => ((f.flights.chosen = 9), f.flights.options.push({ ...f.flights.options[0], label: "best", airlines: ["Terceira"] }))));
    const rows = all("LI", section("Voo"));
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain("escolhido");
    expect(buttons(rows[1])).toEqual(["Escolher"]);
  });

  it("preço estimado não traz companhia nem duração; a faixa típica, o nível e a nota aparecem", async () => {
    await show(richFrame((f) => {
      f.flights.options = [{ ...f.flights.options[0], source: "estimate" }];
      Object.assign(f.flights, { level: "high", typicalRange: { low: 5000, high: 9000 }, note: "Preço de ontem." });
    }));
    const t = text(section("Voo"));
    expect(t).toContain("Recife (REC) ⇄ Lisboa (LIS)preço altoFaixa típica no Google: R$ 5.000–9.000 (~R$ 2.500–4.500/pessoa)");
    expect(t).toContain("Melhorestimativa de preço");
    expect(t).not.toContain("TAP");
    expect(t.endsWith("Preço de ontem.")).toBe(true);
  });

  it("uma pessoa só: sem a conta por pessoa", async () => {
    await show(richFrame((f) => ((f.people.adults = 1), (f.flights.typicalRange = { low: 5000, high: 9000 }))));
    expect(text(host.container)).not.toContain("~R$");
    expect(text(section("Orçamento parcial"))).not.toContain("Por pessoa");
  });

  it("sem opções: diz que não achou, com o link da busca, e o orçamento avisa que o voo ficou de fora", async () => {
    await show(richFrame((f) => (f.flights.options = [])));
    expect(text(section("Voo"))).toBe("VooRecife (REC) ⇄ Lisboa (LIS)A busca não trouxe opções de voo. Ver no Google Voos");
    expect(text(section("Orçamento parcial"))).toContain("O voo não entrou na soma: a busca não trouxe opção.");
    await show(richFrame((f) => Object.assign(f.flights, { options: [], note: "Busca fora do ar.", searchUrl: undefined })));
    expect(text(section("Voo"))).toBe("VooRecife (REC) ⇄ Lisboa (LIS)Busca fora do ar.");
  });
});

describe("hospedagem", () => {
  it("as abas trocam de cidade e ficam ligadas ao painel", async () => {
    await show(richFrame());
    const panel = () => host.container.findAll((n) => attr(n, "role") === "tabpanel")[0];
    expect(tabs().map(text)).toEqual(["Lisboa", "Porto"]);
    expect(selected()).toBe(0);
    expect(tabs().map((t) => attr(t, "aria-controls"))).toEqual([attr(panel(), "id"), attr(panel(), "id")]);
    await click("Porto");
    expect(selected()).toBe(1);
    expect(attr(panel(), "aria-labelledby")).toBe(attr(tabs()[1], "id"));
    expect(text(panel())).toContain("Pousada da Ribeira");
    expect(text(panel())).not.toContain("Hotel Baixa Sol");
  });

  it("a cidade aberta continua aberta quando o esqueleto muda e quando o cartão vira versão anterior", async () => {
    await show(richFrame());
    await click("Porto");
    await show(richFrame((f) => (f.version = 2)));
    expect(selected()).toBe(1);
    await show(richFrame(), { active: false });
    expect(selected()).toBe(1);
    // com menos cidades, cai na última; ao voltarem, a escolha ainda vale
    await show(richFrame((f) => void f.bases.pop()));
    expect(tabs()).toEqual([]);
    expect(text(section("Hospedagem"))).toContain("Hotel Baixa Sol");
    await show(richFrame());
    expect(selected()).toBe(1);
  });

  it("uma cidade só: sem abas nem painel de aba; sem bairros, diz que não tem", async () => {
    await show(richFrame((f) => (f.bases = [{ ...f.bases[0], areas: [] }])));
    expect(host.container.findAll((n) => ["tablist", "tab", "tabpanel"].includes(attr(n, "role") ?? ""))).toEqual([]);
    expect(text(section("Hospedagem"))).toBe("HospedagemSem bairros sugeridos para Lisboa.");
  });

  it("cada hotel com nota, diária, total, até quatro comodidades e o motivo", async () => {
    await show(richFrame());
    const rows = host.container.findAll((n) => n.attributes.has("data-area-block")).flatMap((b) => all("LI", b));
    expect(rows.map(text)).toEqual([
      "Hotel Baixa Sol4,5 (1.320)R$ 500–700 a diária GoogleR$ 1.500–2.100 no total Googlecafé incluso · wifi · bar · spa · pátioFica no plano.escolhido",
      "Pousada do RossioEscolher",
      "Hotel do ChiadoR$ 500–700 a diária Googlecafé incluso · wifiEscolher",
    ]);
    expect(all("A", rows[0]).map((a) => attr(a, "href"))).toEqual(["https://example.com/sol"]);
  });

  it("escolher bairro e hotel manda a frase com o nome, o bairro e a cidade", async () => {
    const f = richFrame();
    await show(f);
    const [baixa, chiado] = host.container.findAll((n) => n.attributes.has("data-area-block"));
    expect(text(baixa)).toContain("bairro escolhido");
    const m = frameMessagesFor("pt");
    const [lisboa] = f.bases;
    await click("Ficar aqui", chiado);
    await click("Escolher", baixa);
    await click("Escolher", chiado);
    expect(sent).toEqual([m.chooseArea(lisboa, lisboa.areas[1]), m.chooseStay(lisboa, lisboa.areas[0], lisboa.areas[0].stays[1]), m.chooseStay(lisboa, lisboa.areas[1], lisboa.areas[1].stays[0])]);
  });

  it("mouse e teclado espiam no mapa; o hotel sem coordenadas mostra o bairro; o foco dentro do bairro não desfaz", async () => {
    await show(richFrame());
    const [baixa] = host.container.findAll((n) => n.attributes.has("data-area-block"));
    const head = propsOf(baixa.childNodes[0]) as Record<string, (e?: unknown) => void>;
    const [sol, rossio] = all("LI", baixa).map((n) => propsOf(n) as Record<string, (e?: unknown) => void>);
    head.onMouseEnter();
    head.onMouseLeave();
    sol.onFocus();
    rossio.onMouseEnter();
    expect(peeks).toEqual([
      { id: "lisboa:Baixa", name: "Baixa", latitude: 38.71, longitude: -9.13 },
      null,
      { id: "lisboa:Baixa:Hotel Baixa Sol", name: "Hotel Baixa Sol", latitude: 38.7, longitude: -9.2 },
      { id: "lisboa:Baixa:Pousada do Rossio", name: "Pousada do Rossio", latitude: 38.71, longitude: -9.13 },
    ]);
    peeks.length = 0;
    const blur = (inside: boolean) => sol.onBlur({ currentTarget: { closest: (s: string) => (s === "[data-area-block]" ? { contains: () => inside } : null) }, relatedTarget: {} });
    blur(true);
    expect(peeks).toEqual([]);
    blur(false);
    expect(peeks).toEqual([null]);
  });
});

describe("carro e orçamento", () => {
  it("o carro de cada cidade, com o motivo", async () => {
    await show(richFrame((f) => void delete f.car.perBase.lisboa));
    expect(all("LI", section("Carro")).map(text)).toEqual(["Lisboa: sem carro", "Porto: com carro · vale do Douro"]);
  });

  it("uma linha por custo, o total e a conta por pessoa; a data só no voo", async () => {
    const f = richFrame();
    await show(f);
    const money = section("Orçamento parcial");
    expect(all("DT", money).map(text)).toEqual(["Voo", "Trechos", "Hospedagem", "Carro", "Comida", "Transporte local", "Total", "Por pessoa (estimado)"]);
    const dd = all("DD", money).map(text);
    expect(dd[0]).toBe("R$ 10.000 Google, 5 out");
    expect(dd.slice(1, 6).join(" ")).not.toContain("5 out");
    const { low, high } = f.budget.total;
    const br = (n: number) => n.toLocaleString("pt-BR");
    expect(dd.slice(6)).toEqual([`R$ ${br(low)}–${br(high)}`, `~R$ ${br(Math.round(low / 2))}–${br(Math.round(high / 2))}`]);
  });

  it("compara com o orçamento do perfil: acima, abaixo, dentro ou nada", async () => {
    const f = richFrame();
    const { low, high } = f.budget.total;
    const withBudget = (amount: number) => ({ inferred: [], budget: { amount, currency: "BRL" } }) as unknown as TravelerProfile;
    const last = () => text(section("Orçamento parcial"));
    await show(f, { profile: withBudget(low - 100) });
    expect(last()).toContain("Acima do seu orçamento em R$ 100.");
    await show(f, { profile: withBudget(high + 100) });
    expect(last()).toContain("Abaixo do seu orçamento em R$ 100.");
    await show(f, { profile: withBudget(low) });
    expect(last()).toContain("Dentro do seu orçamento.");
    await show(f);
    expect(last()).not.toContain("seu orçamento");
  });
});

describe("ações do cartão", () => {
  it.each(["pt", "en"] as const)("aprovar, gastar menos e menos trocas mandam a frase em %s", async (locale) => {
    await show(richFrame(), { locale });
    const m = frameMessagesFor(locale);
    await click(getDict(locale).frame.approve);
    await click(m.cheaper);
    await click(m.fewerMoves);
    expect(sent).toEqual([m.approve, m.cheaper, m.fewerMoves]);
  });

  it("aprovado: sai o botão de aprovar, mas o esqueleto continua editável", async () => {
    await show(richFrame((f) => (f.status = "approved")));
    expect(text(host.container)).toContain("Esqueleto da viagemv1aprovado");
    expect(text(host.container)).toContain("Esqueleto aprovado.");
    expect(buttons()).toEqual(["Escolher", "Lisboa", "Porto", "Escolher", "Ficar aqui", "Escolher", "Quero gastar menos.", "Quero menos trocas de hotel."]);
  });

  it("com uma cidade só, não oferece menos trocas de hotel", async () => {
    await show(richFrame((f) => void f.bases.pop()));
    expect(buttons().slice(-2)).toEqual(["Aprovar esqueleto", "Quero gastar menos."]);
  });
});
