import { describe, expect, it } from "vitest";
import { destinationKind, emptyProfile, frameInputs, MAX_RULES, ProfilePatchSchema, TravelerProfileSchema, type ProfilePatch } from "./profile";
import { droppedFacts, droppedRules, mergeProfile } from "./profile/merge";
import { missingForFrame, missingForItinerary, nextTopic, TOPIC_ORDER } from "./profile/missing";
import { lodgingLabel, partyLabel, TOPIC_LABEL, topicLabel, topicName, whenLabel } from "./profile/topic-labels";

const recife = { name: "Recife", country: "Brasil", latitude: -8.05, longitude: -34.88 };

describe("mergeProfile", () => {
  it("não estoura o teto de 30 regras nem de rulesOff", () => {
    const rules = Array.from({ length: 30 }, (_, i) => ({ id: `r${i + 1}`, text: "x", kind: "free" as const, source: "chat" as const }));
    const rulesOff = Array.from({ length: 30 }, (_, i) => `auto-parking-b${i}`);
    const base = { ...emptyProfile(), rules, rulesOff };
    const p = mergeProfile(base, { addRules: [{ text: "y", kind: "free" }], removeRules: ["auto-breakfast"] });
    expect(p.rules).toHaveLength(30);
    expect(p.rulesOff).toHaveLength(30);
  });

  it("preenche campos a partir de um perfil vazio", () => {
    const p = mergeProfile(emptyProfile(), { party: { type: "couple", size: 2 }, when: { month: "novembro", days: 5 } });
    expect(p.party).toEqual({ type: "couple", size: 2 });
    expect(p.when).toEqual({ month: "novembro", days: 5 });
    expect(p.inferred).toEqual([]);
  });

  it("mescla objetos aninhados sem apagar o que já existia", () => {
    const a = mergeProfile(emptyProfile(), { when: { month: "novembro" } });
    const b = mergeProfile(a, { when: { days: 5 } });
    expect(b.when).toEqual({ month: "novembro", days: 5 });
  });

  it("acumula listas sem duplicar", () => {
    const a = mergeProfile(emptyProfile(), { avoid: ["lugares lotados"], food: { likes: ["frutos do mar"] } });
    const b = mergeProfile(a, { avoid: ["lugares lotados", "baladas"], food: { likes: ["tapioca"] } });
    expect(b.avoid).toEqual(["lugares lotados", "baladas"]);
    expect(b.food?.likes).toEqual(["frutos do mar", "tapioca"]);
  });

  it("marca e desmarca campos deduzidos", () => {
    const a = mergeProfile(emptyProfile(), { pacing: "slow", inferredKeys: ["pacing"] });
    expect(a.inferred).toEqual(["pacing"]);
    const b = mergeProfile(a, { pacing: "balanced" }); // agora dito explicitamente
    expect(b.pacing).toBe("balanced");
    expect(b.inferred).toEqual([]);
  });

  it("substitui o destino inteiro e permite remover campos", () => {
    const a = mergeProfile(emptyProfile(), { destination: recife, origin: "São Paulo" });
    const b = mergeProfile(a, {
      destination: { name: "Olinda", latitude: -8.01, longitude: -34.85 },
      remove: ["origin"],
    });
    expect(b.destination).toEqual({ name: "Olinda", latitude: -8.01, longitude: -34.85 });
    expect(b.origin).toBeUndefined();
  });

  it("preserva destination.kind ao reenviar as mesmas coordenadas sem kind, mas não quando muda de lugar", () => {
    const alpes = { name: "Alpes Suíços", country: "Suíça", latitude: 46.661, longitude: 8.744, kind: "region" as const };
    const a = mergeProfile(emptyProfile(), { destination: alpes });
    const samePlace = mergeProfile(a, { destination: { name: "Alpes Suíços", latitude: 46.66, longitude: 8.74 } });
    expect(samePlace.destination?.kind).toBe("region");
    const moved = mergeProfile(a, { destination: { name: "Zurique", latitude: 47.37, longitude: 8.54 } });
    expect(moved.destination?.kind).toBeUndefined();
  });

  it("rejeita coordenadas inválidas", () => {
    expect(() =>
      mergeProfile(emptyProfile(), { destination: { name: "X", latitude: 200, longitude: 0 } }),
    ).toThrow();
  });
});

describe("missingForItinerary", () => {
  it("lista o que falta e considera datas de início/fim como duração", () => {
    expect(missingForItinerary(emptyProfile())).toEqual(["destination", "when", "party", "pacing", "origin", "budget", "interests", "lodging", "driving"]);
    const p = mergeProfile(emptyProfile(), {
      destination: recife,
      when: { startDate: "2026-11-04", endDate: "2026-11-08" },
      party: { type: "couple", size: 2 },
      pacing: "slow",
      origin: "Recife",
      budget: { level: "moderate" as const }, interests: ["museus"], lodging: { type: "hotel" as const, breakfast: "nice" as const }, driving: "no" as const,
    });
    expect(missingForItinerary(p)).toEqual([]);
  });

  it("exige época e origem além da duração", () => {
    const base = { destination: recife, party: { type: "couple" as const, size: 2 }, pacing: "slow" as const, budget: { level: "moderate" as const }, interests: ["museus"], lodging: { type: "hotel" as const, breakfast: "nice" as const }, driving: "no" as const };
    const semEpoca = mergeProfile(emptyProfile(), { ...base, when: { days: 14 } });
    expect(missingForItinerary(semEpoca)).toEqual(["when", "origin"]);
    const completo = mergeProfile(emptyProfile(), { ...base, when: { days: 14, month: "dezembro" }, origin: "Recife" });
    expect(missingForItinerary(completo)).toEqual([]);
    const comInicio = mergeProfile(emptyProfile(), { ...base, when: { days: 14, startDate: "2026-12-01" }, origin: "Recife" });
    expect(missingForItinerary(comInicio)).toEqual([]);
  });

  it("só o mês não basta", () => {
    const p = mergeProfile(emptyProfile(), { when: { month: "novembro" } });
    expect(missingForItinerary(p)).toContain("when");
  });
});

describe("nextTopic e notes", () => {
  const dest = { name: "Recife", country: "Brasil", latitude: -8.05, longitude: -34.88 };

  it("segue a ordem do funil", () => {
    expect(nextTopic(emptyProfile())).toBe("destination");
    expect(nextTopic(mergeProfile(emptyProfile(), { destinationIdea: "praia" }))).toBe("when");
    const p = mergeProfile(emptyProfile(), { destination: dest, when: { days: 5, month: "maio" }, party: { type: "friends", size: 3 } });
    expect(nextTopic(p)).toBe("pacing");
    // a origem vem logo depois do ritmo, antes dos opcionais
    expect(nextTopic(mergeProfile(p, { pacing: "slow" }))).toBe("origin");
    expect(nextTopic(mergeProfile(p, { pacing: "slow", origin: "Recife" }))).toBe("budget");
    const comOrigem = mergeProfile(p, { pacing: "slow", origin: "Recife" });
    expect(nextTopic(mergeProfile(comOrigem, { budget: { level: "moderate" } }))).toBe("interests");
    expect(nextTopic(mergeProfile(comOrigem, { budget: { amount: 4000 }, interests: ["museus"] }))).toBe("lodging");
    // dias sem época: continua em "when"
    expect(nextTopic(mergeProfile(emptyProfile(), { destination: dest, when: { days: 5 } }))).toBe("when");
  });

  it("devolve null quando tudo foi respondido", () => {
    const full = mergeProfile(emptyProfile(), {
      destination: dest,
      when: { days: 5, month: "maio" },
      party: { type: "couple", size: 2 },
      pacing: "slow",
      interests: ["museus"],
      food: { priority: "high" },
      lodging: { type: "hotel", breakfast: "nice" },
      driving: "no",
      budget: { level: "moderate" },
      origin: "São Paulo",
      avoid: ["multidão"],
    });
    expect(nextTopic(full)).toBeNull();
  });

  it("só com a ideia de destino e o resto obrigatório respondido, volta ao destino", () => {
    const base = { destinationIdea: "praia", when: { days: 5, month: "maio" }, origin: "Recife", party: { type: "couple" as const, size: 2 }, pacing: "slow" as const, budget: { level: "moderate" as const }, interests: ["museus"], lodging: { type: "hotel" as const, breakfast: "nice" as const }, driving: "no" as const };
    expect(nextTopic(mergeProfile(emptyProfile(), base))).toBe("destination");
    // mesmo com todos os opcionais respondidos (antes devolvia null e o roteiro ficava travado)
    const full = mergeProfile(emptyProfile(), {
      ...base,
      interests: ["museus"],
      food: { priority: "high" },
      lodging: { type: "hotel", breakfast: "nice" },
      driving: "no",
      budget: { level: "moderate" },
      origin: "São Paulo",
      avoid: ["multidão"],
    });
    expect(nextTopic(full)).toBe("destination");
    // com algum obrigatório faltando, segue o funil normal
    expect(nextTopic(mergeProfile(emptyProfile(), { destinationIdea: "praia", when: { days: 5, month: "maio" } }))).toBe("party");
  });

  it("todo assunto do funil tem rótulo", () => {
    for (const k of TOPIC_ORDER) expect(TOPIC_LABEL[k]).toBeTruthy();
  });

  it("anotações acumulam, sem repetir, até 20", () => {
    let p = emptyProfile();
    for (let i = 0; i < 25; i++) p = mergeProfile(p, { notes: [`n${i}`, "n0"] });
    expect(p.notes).toHaveLength(20);
    expect(p.notes!.at(-1)).toBe("n24");
  });

  it("rejeita anotação vazia ou maior que 200 caracteres", () => {
    expect(() => mergeProfile(emptyProfile(), { notes: ["x".repeat(201)] })).toThrow();
  });
});

describe("destinationKind", () => {
  it("usa o tipo salvo", () => expect(destinationKind({ name: "Kyushu", kind: "region", latitude: 33, longitude: 131 })).toBe("region"));
  it("sem tipo: nome igual ao país é país (perfis antigos)", () => {
    expect(destinationKind({ name: "Japão", country: "Japão", latitude: 36, longitude: 138 })).toBe("country");
    expect(destinationKind({ name: "japao", country: "Japão", latitude: 36, longitude: 138 })).toBe("country");
    expect(destinationKind({ name: "Recife", country: "Brasil", latitude: -8, longitude: -34.9 })).toBe("city");
  });
});

describe("obrigatórios do esqueleto da viagem", () => {
  const antigo = {
    destination: recife,
    when: { days: 5, month: "maio" },
    party: { type: "couple" as const, size: 2 },
    pacing: "slow" as const,
    origin: "São Paulo",
  };

  it("perfil completo antigo (5 campos) ainda precisa de orçamento, interesses, hospedagem e dirigir", () => {
    expect(missingForItinerary(mergeProfile(emptyProfile(), antigo))).toEqual(["budget", "interests", "lodging", "driving"]);
    expect(missingForFrame).toBe(missingForItinerary);
  });

  it("party só fecha com tipo e tamanho, e com as idades de todas as crianças", () => {
    const com = (party: object) => missingForItinerary(mergeProfile(emptyProfile(), { ...antigo, party: party as never }));
    expect(com({ type: "couple" })).toContain("party");
    expect(com({ type: "family", size: 4, children: 2, childrenAges: [5] })).toContain("party");
    expect(com({ type: "family", size: 4, children: 2 })).toContain("party");
    expect(com({ type: "family", size: 4, children: 2, childrenAges: [5, 7] })).not.toContain("party");
    expect(com({ type: "family", size: 4, children: 0 })).not.toContain("party");
  });

  it("orçamento fecha com nível ou valor; interesses com 1 item; hospedagem com tipo e café; dirigir definido", () => {
    const full = { ...antigo, budget: { level: "moderate" as const }, interests: ["museus"], lodging: { type: "hotel" as const, breakfast: "nice" as const }, driving: "no" as const };
    expect(missingForItinerary(mergeProfile(emptyProfile(), full))).toEqual([]);
    expect(missingForItinerary(mergeProfile(emptyProfile(), { ...full, budget: { amount: 5000 } }))).toEqual([]);
    expect(missingForItinerary(mergeProfile(emptyProfile(), { ...full, budget: { currency: "USD" } }))).toEqual(["budget"]);
    expect(missingForItinerary(mergeProfile(emptyProfile(), { ...full, lodging: { type: "hotel" } }))).toEqual(["lodging"]);
  });

  it("limites de crianças e idades", () => {
    const party = (p: object) => TravelerProfileSchema.safeParse({ party: { type: "family", ...p }, inferred: [] }).success;
    expect(party({ children: 10, childrenAges: [17, 0] })).toBe(true);
    expect(party({ children: 11 })).toBe(false);
    expect(party({ childrenAges: [18] })).toBe(false);
  });

  // Mapa do LodgingStyle antigo para lodging.type (o café fica faltando de propósito):
  //   boutique -> hotel, luxury -> hotel, authentic -> guesthouse, budget -> guesthouse, social -> hostel.
  it("lodging em string (perfil antigo) vira { type } conforme o mapa documentado", () => {
    const antigoParaTipo = { boutique: "hotel", luxury: "hotel", authentic: "guesthouse", budget: "guesthouse", social: "hostel" } as const;
    for (const [velho, tipo] of Object.entries(antigoParaTipo)) {
      expect(TravelerProfileSchema.parse({ lodging: velho, inferred: [] }).lodging).toEqual({ type: tipo });
    }
    expect(TravelerProfileSchema.parse({ lodging: "hotel", inferred: [] }).lodging).toEqual({ type: "hotel" });
    expect(TravelerProfileSchema.safeParse({ lodging: "castelo", inferred: [] }).success).toBe(false);
  });

  it("o funil segue TOPIC_ORDER e o café é perguntado depois do tipo", () => {
    expect(TOPIC_ORDER.slice(0, 9)).toEqual(["destination", "when", "party", "pacing", "origin", "budget", "interests", "lodging", "driving"]);
    expect(TOPIC_ORDER.slice(9)).toEqual(["food", "avoid"]);
    const p = mergeProfile(emptyProfile(), { ...antigo, budget: { level: "moderate" }, interests: ["museus"], lodging: "hotel" as never });
    expect(nextTopic(p)).toBe("lodging");
    expect(nextTopic(mergeProfile(p, { lodging: { type: "hotel", breakfast: "required" } }))).toBe("driving");
  });

  it("sem children informado, as idades definem quantas crianças são", () => {
    const com = (party: object) => missingForItinerary(mergeProfile(emptyProfile(), { ...antigo, party: party as never }));
    expect(com({ type: "family", size: 3, childrenAges: [5] })).not.toContain("party");
    expect(com({ type: "family", size: 3, children: 2, childrenAges: [5] })).toContain("party");
    // os dados salvos não mudam
    expect(mergeProfile(emptyProfile(), { party: { type: "family", size: 3, childrenAges: [5] } }).party).toEqual({ type: "family", size: 3, childrenAges: [5] });
  });
});

describe("regras do viajante no perfil", () => {
  const input = { text: "só hotel com garagem", kind: "lodgingParking" as const, parking: "onsite" as const };

  it("addRules cria ids sequenciais com source chat", () => {
    const a = mergeProfile(emptyProfile(), { addRules: [input] });
    expect(a.rules?.[0]).toMatchObject({ id: "r1", source: "chat" });
    const b = mergeProfile(a, { addRules: [{ ...input, text: "outra" }] });
    expect(b.rules?.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("removeRules tira a explícita e desliga a automática", () => {
    const a = mergeProfile(mergeProfile(emptyProfile(), { addRules: [input] }), { addRules: [{ ...input, text: "outra" }] });
    const b = mergeProfile(a, { removeRules: ["r1"] });
    expect(b.rules?.map((r) => r.id)).toEqual(["r2"]);
    const c = mergeProfile(b, { removeRules: ["auto-breakfast", "auto-breakfast", "r99"] });
    expect(c.rulesOff).toEqual(["auto-breakfast"]);
    expect(c.rules?.map((r) => r.id)).toEqual(["r2"]);
  });

  it("perfil sem regras continua válido", () => {
    expect(TravelerProfileSchema.parse({ inferred: [] }).rules).toBeUndefined();
  });
});

describe("fatos do viajante no perfil", () => {
  const now = new Date("2026-12-11T10:00:00Z");

  it("addFacts cria ids f1, f2 com a data e ignora texto repetido (maiúsculas/espaços)", () => {
    const a = mergeProfile(emptyProfile(), { addFacts: ["Passaporte italiano", "  passaporte   ITALIANO "] }, now);
    expect(a.facts).toEqual([{ id: "f1", text: "Passaporte italiano", at: "2026-12-11T10:00:00.000Z" }]);
    const b = mergeProfile(a, { addFacts: ["Tenho carteira internacional"] }, now);
    expect(b.facts?.map((f) => f.id)).toEqual(["f1", "f2"]);
  });

  it("removeFacts tira pelo id; id desconhecido não faz nada", () => {
    const a = mergeProfile(emptyProfile(), { addFacts: ["um", "dois"] }, now);
    const b = mergeProfile(a, { removeFacts: ["f1", "f99"] }, now);
    expect(b.facts?.map((f) => f.text)).toEqual(["dois"]);
  });

  it("teto de 30 fatos: o excesso é descartado e droppedFacts conta", () => {
    const thirty = Array.from({ length: 30 }, (_, i) => `fato ${i}`);
    const a = mergeProfile(emptyProfile(), { addFacts: thirty.slice(0, 10) }, now);
    const b = mergeProfile(a, { addFacts: thirty.slice(10, 20) }, now);
    const c = mergeProfile(b, { addFacts: thirty.slice(20, 30) }, now);
    expect(c.facts).toHaveLength(30);
    expect(droppedFacts(c, { addFacts: ["novo", "fato 0"] })).toBe(1);
    expect(mergeProfile(c, { addFacts: ["novo"] }, now).facts).toHaveLength(30);
    expect(droppedFacts(c, { addFacts: ["novo"], removeFacts: ["f1"] })).toBe(0);
    expect(TravelerProfileSchema.safeParse({ inferred: [], facts: [...c.facts!, { id: "f31", text: "x", at: "" }] }).success).toBe(false);
  });

  it("texto do fato: 1 a 200 caracteres", () => {
    expect(ProfilePatchSchema.safeParse({ addFacts: [""] }).success).toBe(false);
    expect(ProfilePatchSchema.safeParse({ addFacts: ["x".repeat(201)] }).success).toBe(false);
    expect(ProfilePatchSchema.safeParse({ addFacts: ["x".repeat(200)] }).success).toBe(true);
  });

  it("perfil antigo, sem fatos, continua carregando", () => {
    expect(TravelerProfileSchema.parse({ inferred: [], rules: [] }).facts).toBeUndefined();
  });
});

describe("mergeProfile: o que cada mudança mantém", () => {
  const merge = (prev: object, patch: ProfilePatch) => mergeProfile({ ...emptyProfile(), ...prev }, patch);

  it("não mexe no perfil recebido e ignora campo indefinido", () => {
    const prev = TravelerProfileSchema.parse({ when: { month: "maio", days: 5 }, interests: ["museus"], inferred: ["when"], rules: [], rulesOff: ["auto-breakfast"] });
    const before = structuredClone(prev);
    const next = mergeProfile(prev, { when: { month: undefined, days: 6 }, pacing: undefined, interests: ["praia"], inferredKeys: ["interests"], removeRules: ["auto-x"], remove: ["origin"] });
    expect(prev).toEqual(before);
    expect(next.when).toEqual({ month: "maio", days: 6 });
    expect(next).not.toHaveProperty("pacing");
  });

  it("listas: sem espaço sobrando nem item vazio; deduzido não repete; remover tira também o deduzido", () => {
    const a = merge({}, { interests: [" museus ", "", "museus"], inferredKeys: ["interests"] });
    expect(a.interests).toEqual(["museus"]);
    const b = mergeProfile(a, { interests: ["praia"], inferredKeys: ["interests"] });
    expect(b.inferred).toEqual(["interests"]);
    expect(mergeProfile(b, { remove: ["interests"] })).toEqual({ inferred: [] });
    expect(emptyProfile()).toEqual({ inferred: [] });
  });

  it("idades das crianças são trocadas por inteiro (gêmeos não viram um só)", () => {
    const a = merge({}, { party: { type: "family", childrenAges: [5, 5] } });
    expect(mergeProfile(a, { party: { type: "family", childrenAges: [6, 6] } }).party?.childrenAges).toEqual([6, 6]);
  });

  it("destino: só o mesmo ponto (menos de 0,01 grau) herda o tipo, e o tipo novo vence", () => {
    const at = (latitude: number, longitude: number, kind?: "city") =>
      merge({ destination: { name: "Alpes", latitude: 46, longitude: 8, kind: "region" } }, { destination: { name: "Alpes", latitude, longitude, kind } }).destination?.kind;
    expect([at(46.005, 8.005), at(46.05, 8), at(46, 8.05), at(46, 8, "city")]).toEqual(["region", undefined, undefined, "city"]);
  });

  it("hospedagem: o café sozinho completa o tipo já registrado", () => {
    const patch = ProfilePatchSchema.parse({ lodging: { breakfast: "nice" } });
    expect(merge({ lodging: { type: "hostel" } }, patch).lodging).toEqual({ type: "hostel", breakfast: "nice" });
    expect(ProfilePatchSchema.parse({ lodging: "social" }).lodging).toEqual({ type: "hostel" });
  });

  it("regras: o teto é 30, remover abre espaço, e droppedRules conta o que não coube", () => {
    const rule = { text: "x", kind: "free" as const };
    const prev = TravelerProfileSchema.parse({ rules: Array.from({ length: 29 }, (_, i) => ({ ...rule, id: `r${i + 1}`, source: "ui" })) });
    const addRules = [rule, rule, rule];
    expect(mergeProfile(prev, { addRules }).rules).toHaveLength(MAX_RULES);
    expect(droppedRules(prev, { addRules })).toBe(2);
    expect(droppedRules(prev, { addRules, removeRules: ["r1", "auto-breakfast"] })).toBe(1);
    expect(droppedRules(prev, {})).toBe(0);
    const swapped = mergeProfile(prev, { addRules, removeRules: ["r1"] });
    expect(swapped.rules?.filter((r) => r.source === "chat").map((r) => r.id)).toEqual(["r1", "r30"]);
    expect(swapped).not.toHaveProperty("rulesOff");
  });
});

describe("rótulos do que falta", () => {
  const p = (o: object) => TravelerProfileSchema.parse(o);

  it("época: só o mês, só os dias, ou os dois; a ida vale como época e as duas datas valem como dias", () => {
    const of = (when?: object) => (["pt", "en"] as const).map((l) => whenLabel(p({ when }), l));
    expect(of({ days: 5 })).toEqual(["o mês (ou as datas)", "the month (or the dates)"]);
    expect(of({ month: "maio" })).toEqual(["quantos dias", "how many days"]);
    expect(of({ startDate: "2026-11-10" })).toEqual(["quantos dias", "how many days"]);
    for (const w of [undefined, { startDate: "2026-11-10", endDate: "2026-11-20" }]) expect(of(w)).toEqual(["a época e quantos dias", "when and for how many days"]);
  });

  it("hospedagem e quem vai: dizem só a parte que falta", () => {
    expect(lodgingLabel(p({ lodging: { type: "hotel" } }))).toBe("se fazem questão de café da manhã");
    expect(lodgingLabel({ inferred: [], lodging: { breakfast: "no" } as never }, "en")).toBe("the type of lodging");
    expect(lodgingLabel(emptyProfile(), "en")).toBe("the type of lodging and whether breakfast matters");
    const kids = p({ party: { type: "family", size: 4, children: 1, childrenAges: [4, 6] } });
    expect([partyLabel(kids), partyLabel(kids, "en"), partyLabel(emptyProfile())]).toEqual(["a idade das crianças", "the children's ages", "quem vai viajar"]);
  });

  it("topicLabel usa o que falta nesses três; topicName é sempre o nome fixo, nos dois idiomas", () => {
    const partial = p({ when: { days: 5 }, lodging: { type: "hotel" }, party: { type: "family", children: 1 } });
    const keys = ["when", "lodging", "party", "budget"] as const;
    expect(keys.map((k) => topicLabel(k, partial))).toEqual(["o mês (ou as datas)", "se fazem questão de café da manhã", "a idade das crianças", "o orçamento"]);
    expect(keys.map((k) => topicName(k))).toEqual(keys.map((k) => TOPIC_LABEL[k]));
    expect(keys.map((k) => topicName(k, "en"))).toEqual(["when and for how many days", "the type of lodging and whether breakfast matters", "who is traveling", "the budget"]);
  });

  it("obrigatórios respondidos: ainda pergunta comida e o que evitar", () => {
    const full = p({
      destination: recife, when: { days: 5, month: "maio" }, party: { type: "couple", size: 2 }, pacing: "slow", origin: "Natal",
      budget: { level: "moderate" }, interests: ["museus"], lodging: { type: "hotel", breakfast: "nice" }, driving: "no",
    });
    expect(nextTopic(full)).toBe("food");
    expect(nextTopic({ ...full, food: {} })).toBe("avoid");
  });
});

describe("frameInputs: o que deixa o esqueleto velho", () => {
  const base = TravelerProfileSchema.parse({
    destination: recife, origin: "Natal", party: { type: "family", size: 4, children: 2, childrenAges: [5, 7] }, when: { days: 5, month: "maio" }, pacing: "slow",
  });
  const changes = (patch: ProfilePatch) => frameInputs(mergeProfile(base, patch)) !== frameInputs(base);

  it("destino, saída, pessoas, dias e época contam; ritmo e gostos não", () => {
    expect(changes({ destination: { ...recife, latitude: -8.5 } })).toBe(true);
    expect(changes({ destination: { ...recife, longitude: -34 } })).toBe(true);
    expect(changes({ origin: "Olinda" })).toBe(true);
    expect(changes({ party: { type: "family", children: 1 } })).toBe(true);
    expect(changes({ party: { type: "family", childrenAges: [5, 8] } })).toBe(true);
    expect(changes({ when: { month: "junho" } })).toBe(true);
    expect(changes({ pacing: "intense", interests: ["praia"], destination: { ...recife, kind: "city" } })).toBe(false);
  });

  it("com data de ida, o mês deixa de contar", () => {
    const dated = mergeProfile(base, { when: { startDate: "2026-05-01" } });
    expect(frameInputs(mergeProfile(dated, { when: { month: "junho" } }))).toBe(frameInputs(dated));
  });
});
