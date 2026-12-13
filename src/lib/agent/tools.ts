import { generateText, Output, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { geocode, GeocodeInputSchema, type Place as GeocodePlace } from "@/lib/tools/geocode";
import { ClimateInputSchema, getClimate } from "@/lib/tools/climate";
import { CHAT_PLACES_DEADLINE_MS } from "@/lib/chat/sanitize";
import { PlacesInputSchema, searchPlaces } from "@/lib/tools/places";
import {
  droppedFacts,
  droppedRules,
  MAX_RULES,
  mergeProfile,
  missingForFrame,
  missingForItinerary,
  ProfilePatchSchema,
  type ProfilePatch,
  type TravelerProfile,
} from "@/lib/profile";
import { missingText } from "@/lib/chat/readiness";
import { dismissFinding, flattenAnswer, MAX_ANSWER } from "@/lib/review/service";
import { storedFindings } from "@/lib/review/schema";
import { profileForPrompt } from "@/lib/agent/trip-summary";
import { MAX_FACTS } from "@/lib/trip/rules/traveler-facts";
import { ADJUST_SEARCH_LIMIT, adjustFrame, approveFrame, FrameChangeError, FrameChangeSchema } from "@/lib/frame/adjust";
import { frameDays } from "@/lib/frame/budget";
import { FRAME_SEARCH_LIMIT, proposeFrame } from "@/lib/frame/propose";
import { SearchBudget } from "@/lib/sources/serpapi";
import { FrameError } from "@/lib/frame/rules";
import { TripFrameSchema, type TripFrame } from "@/lib/frame/schema";
import { frameSummary } from "@/lib/frame/summary";
import { apiText, localizeError } from "@/lib/i18n/api";
import { localeOrDefault, type Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";
import { friendlyModelError } from "@/lib/agent/fallback";
import { checkTrip, type Finding } from "@/lib/trip/rules/checks";
import type { OpContext } from "@/lib/trip/engine/apply";
import { isUserError } from "@/lib/trip/engine/http";
import { searchHotels } from "@/lib/trip/engine/hotels";
import {
  LONG_OPS,
  OPS_DEADLINE_MS,
  PublicTripOpSchema,
  STRUCTURAL_DEADLINE_MS,
  STRUCTURAL_OPS,
  TripOpError,
  type OpChange,
  type TripOp,
} from "@/lib/trip/engine/ops";
import { NoHistoryError, runOps, TripConflictError, undoTrip, type RunResult } from "@/lib/trip/engine/service";
import { tripStage, tripVersion, type Trip, type TripStage } from "@/lib/trip/schema";
import type { TripStore } from "@/lib/trip/store";

/** Minúsculas e sem acentos, para comparar atalhos. */
const normalize = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
/** "Montar roteiro", "Montar o roteiro agora", "Build itinerary"…: o botão já existe, o atalho não. */
const isBuildShortcut = (t: string) => {
  const n = normalize(t);
  return (n.startsWith("montar") && n.includes("roteiro")) || (n.startsWith("build") && n.includes("itinerary"));
};

/** Teto de buscas na SerpApi das ferramentas do esqueleto num turno. */
export const TURN_SEARCH_LIMIT = 26;

/** O que as ferramentas dizem ao modelo, por idioma (o português é o de sempre). */
const TEXT = {
  pt: {
    NO_FRAME: "Ainda não há esqueleto; use proposeFrame.",
    findingNotOpen: "Esse achado não está aberto (já foi fechado ou o id está errado); nada mudou.",
    resolveLimit: (max: number) => `Já fechei ${max} achados neste turno, o máximo; nada mudou. Deixe os outros abertos e diga à pessoa quais ainda estão.`,
    answerRequired: "Esse achado é importante: para fechá-lo, passe em answer a resposta da pessoa que o resolve (curta, nas palavras dela); nada mudou.",
    FRAME_FAILED: "Não consegui montar o esqueleto agora.",
    ADJUST_FAILED: "Não consegui ajustar o esqueleto agora.",
    OLD_FORMAT: "Esqueleto anterior (formato antigo).",
    APPROVED_NOW: 'Esqueleto aprovado agora. Avise a pessoa que o botão "Montar roteiro" está liberado.',
    CALL_PROPOSE: "Agora chame proposeFrame.",
    FRAME_STALE: "O esqueleto ficou desatualizado; chame proposeFrame de novo.",
    replaced: (v: number) => `Esqueleto v${v} (substituído).`,
    discarded: (v: number) => `Esqueleto v${v} (descartado: o perfil mudou).`,
    rulesDropped: (n: number, max: number) =>
      `A viagem já tem o máximo de ${max} regras: ${n === 1 ? "1 regra ficou" : `${n} regras ficaram`} de fora. Não diga "Anotei a regra" para ${n === 1 ? "ela" : "elas"}; avise a pessoa do limite e ofereça tirar alguma regra para abrir espaço.`,
    factsDropped: (n: number, max: number) =>
      `A viagem já tem o máximo de ${max} fatos: ${n === 1 ? "1 fato ficou" : `${n} fatos ficaram`} de fora. Avise a pessoa do limite e ofereça tirar algum fato que não vale mais.`,
    lodgingNeedsType: "Não registrei a hospedagem: registre também o tipo de hospedagem (hotel, apartment, guesthouse ou hostel) junto com o café da manhã.",
    proposeFailedTurn: "Já houve falha ao montar o esqueleto neste turno; responda à pessoa agora sem chamar proposeFrame de novo.",
    stillMissing: (m: string) => `Ainda falta saber ${m}.`,
    frameExists: "Já existe um esqueleto; use adjustFrame.",
    conflict:
      "A viagem mudou fora desta conversa (em outra aba ou por um botão) e nada foi alterado. Avise a pessoa e peça para ela repetir o pedido; não tente de novo neste turno.",
    readyProfileOnly: (keys: string[]) =>
      `Com o roteiro pronto, o perfil só guarda regras, notas, comida, interesses e o que evitar; ficou de fora: ${keys.join(", ")}. Datas, bases, hospedagem e voo mudam com applyTripOps.`,
    ideasDown: "Sugestões de destino indisponíveis agora.",
    ideasFailed: "Não consegui pensar em destinos agora.",
    ideasPrompt: (profile: string, wish: string) => `Você ajuda a escolher destinos de viagem. Sugira 2 ou 3 destinos reais, variados entre si, para este viajante. Responda em português do Brasil. Em "why", dê uma frase com o motivo, pode citar uma faixa de custo estimada (dizendo que é estimativa), sem inventar notas ou horários.

Perfil atual (JSON): ${profile}
O que a pessoa quer: ${wish}`,
    desc: {
      geocode:
        "Encontra um lugar real e suas coordenadas. Use sempre que o viajante citar uma cidade, região ou país como destino. Se vier mais de um candidato plausível, pergunte qual é.",
      getClimate:
        "Clima típico do destino num mês (médias de máxima/mínima e chuva dos últimos 3 anos, dados observados). Use quando o mês da viagem for conhecido ou para comparar épocas. Não é previsão.",
      searchPlaces:
        "Lugares reais perto de um ponto (OpenStreetMap): restaurantes, cafés, atrações, museus, parques, mirantes, mercados, bares. Use para citar lugares concretos; só fale de lugares que vierem daqui. Não há notas nem preços nesses dados; se falar de custo, é só como faixa estimada.",
      updateTravelerProfile:
        "Registra no perfil da viagem algo que o viajante disse ou que você deduziu com segurança. Chame toda vez que aprender algo novo (companhia, datas, ritmo, comida, o que evitar, orçamento, origem). O que for importante e não couber nos outros campos vai em notes, uma frase curta por item. Para destination, use só coordenadas vindas de geocode e copie o kind do candidato (city, region ou country). Quando o viajante disser algo imperativo sobre a viagem (\"só\", \"nunca\", \"não quero\", \"tem que\", \"sem\"), registre em addRules: text com as palavras dele, kind (lodgingParking com parking onsite|nearby, breakfast, minNightsPerBase com value, noLuggageStops, maxTransferHours com value, ou free), baseName se valer só para uma cidade. Preferência fraca (\"seria bom\") não é regra. Quando o viajante contar algo factual sobre si ou sobre o que já tem (nacionalidade do passaporte, carteira internacional, ingresso já comprado, reserva já feita, restrição de saúde ou mobilidade), registre em addFacts, uma frase curta por fato; para tirar um fato que deixou de valer, removeFacts com o id. Fato não é regra: o que ele exige é regra; o que ele é ou já tem é fato (uma resposta pode gerar os dois).",
      proposeFrame:
        "Monta o esqueleto da viagem (bases e noites, bairros e hospedagem, voo, trechos e orçamento) com buscas reais. Chame assim que os obrigatórios estiverem completos. Só uma vez: com esqueleto já existente, use adjustFrame. Demora alguns segundos.",
      adjustFrame:
        "Aplica ao esqueleto UMA mudança que a pessoa pediu: noites de uma base (nights), tirar ou acrescentar base (removeBase, addBase), bairro (chooseArea, índice ou nome) ou estadia (chooseStay, índices ou nomes, como no resumo), tipo de hospedagem (stayType), carro numa base (car), opção de voo (chooseFlight), datas (dates, AAAA-MM-DD), deixar mais barato (cheaper) ou pedido livre/estrutural como trocar transporte entre bases, outro estilo de bairro ou bate-volta (custom). Devolve o esqueleto novo, de volta a rascunho.",
      approveFrame: "Marca o esqueleto como aprovado. Chame só quando a pessoa disser que aprova o esqueleto como está.",
      suggestDestinations:
        "Sugere 2 ou 3 destinos com o modelo mais forte. Use quando a pessoa não tem destino e quer ideias. Passe a vontade dela em uma frase. Apresente as opções com o motivo de cada uma; depois de escolhida, chame geocode.",
      suggestReplies:
        "Mostra de 1 a 4 respostas rápidas clicáveis para a pergunta que você acabou de fazer. São atalhos opcionais: o viajante sempre pode responder livremente. Nunca inclua \"Montar roteiro\". Use no máximo uma vez por resposta, depois do texto.",
      searchHotels:
        "Busca hotéis reais (Google Hotels) para uma base da viagem, nas datas e para o grupo da viagem; query troca o bairro por um texto livre. Só consulta: não muda nada. Para ficar com um deles, chame applyTripOps com pinHotel e o nome.",
      applyTripOps:
        "Muda a viagem: aplica de 1 a 10 operações como uma mudança só (tudo ou nada). Dias (day = número do dia; index = posição do item no dia, como no resumo): moveItem, moveToDay, updateItem, removeItem, addItem, updateDay, swapDays; swapStop troca uma parada por um lugar já da viagem (placeId); refineDays refaz um dia (day) ou a viagem toda com uma instrução. renameTrip; addRule e removeRule (id da regra); addFact (text) e removeFact (id do fato). Esqueleto (base = id ou nome): setHotel (bairro e estadia por índice ou nome), pinHotel (fixa um hotel pelo nome, ex.: vindo de searchHotels), setArea, setCar, setFlight (índice, cheapest ou best), setStayType; estruturais, que refazem só os dias afetados: setNights, removeBase, addBase (after = a base anterior), replaceBase, setDates (AAAA-MM-DD), cheaper e frameCustom (pedido livre). No máximo uma operação demorada (refineDays, setArea, setStayType, pinHotel e as estruturais) por chamada e uma chamada com ela por resposta. Itens de check-in são gerados pelo código: só podem ser removidos. Devolve ok: true com changes (o que mudou) e findings (achados da checagem), ou ok: false com o erro, e então nada mudou.",
      undoLastChange:
        "Desfaz a última mudança da viagem, seja da conversa ou de um botão (volta a versão anterior inteira). Chame só quando a pessoa pedir para desfazer.",
      resolveFinding:
        "Fecha um achado aberto da revisão (id da lista de achados abertos) que a resposta da pessoa resolveu: ele some da lista e o cartão dele na conversa fica como resolvido, com a resposta em answer à vista da pessoa (que pode reabrir). Em answer, a resposta da pessoa que o resolve, curta e nas palavras dela (obrigatória nos achados importantes). No máximo 2 por turno. Não muda a viagem: registre antes o fato ou a regra que a resposta trouxe.",
    },
  },
  en: {
    NO_FRAME: "There's no trip outline yet; use proposeFrame.",
    findingNotOpen: "That finding isn't open (it was already closed or the id is wrong); nothing changed.",
    resolveLimit: (max: number) => `Already closed ${max} findings this turn, the maximum; nothing changed. Leave the others open and tell the person which ones still are.`,
    answerRequired: "That finding is important: to close it, pass in answer the person's reply that settles it (short, in their words); nothing changed.",
    FRAME_FAILED: "Couldn't put the trip outline together right now.",
    ADJUST_FAILED: "Couldn't adjust the trip outline right now.",
    OLD_FORMAT: "Earlier trip outline (old format).",
    APPROVED_NOW: 'Trip outline approved just now. Tell the person the "Build itinerary" button is now available.',
    CALL_PROPOSE: "Now call proposeFrame.",
    FRAME_STALE: "The trip outline is out of date; call proposeFrame again.",
    replaced: (v: number) => `Trip outline v${v} (replaced).`,
    discarded: (v: number) => `Trip outline v${v} (discarded: the profile changed).`,
    rulesDropped: (n: number, max: number) =>
      `The trip already has the maximum of ${max} rules: ${n === 1 ? "1 rule was" : `${n} rules were`} left out. Don't say "Noted the rule" for ${n === 1 ? "it" : "them"}; tell the person about the limit and offer to drop a rule to make room.`,
    factsDropped: (n: number, max: number) =>
      `The trip already has the maximum of ${max} facts: ${n === 1 ? "1 fact was" : `${n} facts were`} left out. Tell the person about the limit and offer to drop a fact that no longer holds.`,
    lodgingNeedsType: "I didn't record the lodging: also record the type of lodging (hotel, apartment, guesthouse or hostel) together with breakfast.",
    proposeFailedTurn: "Building the trip outline already failed this turn; reply to the person now without calling proposeFrame again.",
    stillMissing: (m: string) => `Still need to know ${m}.`,
    frameExists: "A trip outline already exists; use adjustFrame.",
    conflict:
      "The trip changed outside this conversation (in another tab or with a button) and nothing was changed. Tell the person and ask them to repeat the request; don't try again this turn.",
    readyProfileOnly: (keys: string[]) =>
      `With the itinerary ready, the profile only keeps rules, notes, food, interests and what to avoid; left out: ${keys.join(", ")}. Dates, bases, lodging and flight change with applyTripOps.`,
    ideasDown: "Destination suggestions aren't available right now.",
    ideasFailed: "Couldn't come up with destinations right now.",
    ideasPrompt: (profile: string, wish: string) => `You help people choose travel destinations. Suggest 2 or 3 real destinations, varied from each other, for this traveler. Answer in English. In "why", give one sentence with the reason; you may mention an estimated cost range (saying it's an estimate), without making up ratings or opening hours.

Current profile (JSON): ${profile}
What the person wants: ${wish}`,
    desc: {
      geocode:
        "Finds a real place and its coordinates. Use it whenever the traveler mentions a city, region or country as a destination. If more than one plausible candidate comes back, ask which one.",
      getClimate:
        "Typical weather at the destination in a month (average highs/lows and rain over the last 3 years, observed data). Use it when the travel month is known or to compare seasons. It's not a forecast.",
      searchPlaces:
        "Real places near a point (OpenStreetMap): restaurants, cafes, attractions, museums, parks, viewpoints, markets, bars. Use it to mention specific places; only talk about places that come from here. This data has no ratings or prices; if you talk about cost, only as an estimated range.",
      updateTravelerProfile:
        "Records in the trip profile something the traveler said or that you safely inferred. Call it every time you learn something new (companions, dates, pace, food, what to avoid, budget, origin). Anything important that doesn't fit the other fields goes in notes, one short sentence per item. For destination, use only coordinates that came from geocode and copy the candidate's kind (city, region or country). When the traveler says something imperative about the trip (\"only\", \"never\", \"I don't want\", \"must\", \"without\"), record it in addRules: text in their own words, kind (lodgingParking with parking onsite|nearby, breakfast, minNightsPerBase with value, noLuggageStops, maxTransferHours with value, or free), baseName if it only applies to one city. A weak preference (\"it would be nice\") is not a rule. When the traveler states something factual about themselves or about what they already have (passport nationality, international driving permit, ticket already bought, booking already made, health or mobility restriction), record it in addFacts, one short sentence per fact; to drop a fact that no longer holds, removeFacts with its id. A fact is not a rule: what they demand is a rule; what they are or already have is a fact (one answer can produce both).",
      proposeFrame:
        "Builds the trip outline (bases and nights, neighborhoods and lodging, flight, legs and budget) from real searches. Call it as soon as the required details are complete. Only once: if an outline already exists, use adjustFrame. Takes a few seconds.",
      adjustFrame:
        "Applies ONE change the person asked for to the trip outline: nights at a base (nights), removing or adding a base (removeBase, addBase), neighborhood (chooseArea, index or name) or stay (chooseStay, indexes or names, as in the summary), type of lodging (stayType), car at a base (car), flight option (chooseFlight), dates (dates, YYYY-MM-DD), making it cheaper (cheaper) or a free-form/structural request like changing transport between bases, another neighborhood style or a day trip (custom). Returns the new outline, back in draft.",
      approveFrame: "Marks the trip outline as approved. Call it only when the person says they approve the outline as it is.",
      suggestDestinations:
        "Suggests 2 or 3 destinations using the stronger model. Use it when the person has no destination and wants ideas. Pass their wish in one sentence. Present the options with the reason for each; once one is chosen, call geocode.",
      suggestReplies:
        "Shows 1 to 4 clickable quick replies for the question you just asked. They're optional shortcuts: the traveler can always answer freely. Never include \"Build itinerary\". Use at most once per reply, after the text.",
      searchHotels:
        "Finds real hotels (Google Hotels) for a base of the trip, on the trip's dates and for its group; query replaces the neighborhood with free text. Read-only: changes nothing. To keep one, call applyTripOps with pinHotel and its name.",
      applyTripOps:
        "Changes the trip: applies 1 to 10 operations as a single change (all or nothing). Days (day = day number; index = the item's position in the day, as in the summary): moveItem, moveToDay, updateItem, removeItem, addItem, updateDay, swapDays; swapStop swaps a stop for a place already in the trip (placeId); refineDays redoes one day (day) or the whole trip from an instruction. renameTrip; addRule and removeRule (rule id); addFact (text) and removeFact (fact id). Outline (base = id or name): setHotel (neighborhood and stay by index or name), pinHotel (pins a hotel by name, e.g. from searchHotels), setArea, setCar, setFlight (index, cheapest or best), setStayType; structural ones, which redo only the affected days: setNights, removeBase, addBase (after = the base before it), replaceBase, setDates (YYYY-MM-DD), cheaper and frameCustom (free-form request). At most one long operation (refineDays, setArea, setStayType, pinHotel and the structural ones) per call, and one call with one per reply. Check-in items are generated by the code: they can only be removed. Returns ok: true with changes (what changed) and findings (check results), or ok: false with the error, and then nothing changed.",
      undoLastChange:
        "Undoes the trip's last change, whether from the conversation or a button (restores the whole previous version). Call it only when the person asks to undo.",
      resolveFinding:
        "Closes an open review finding (id from the open findings list) that the person's answer settled: it leaves the list and its card in the conversation reads resolved, showing answer to the person (who can reopen it). In answer, the person's reply that settles it, short and in their words (required for important findings). At most 2 per turn. Doesn't change the trip: record the fact or rule from the answer first.",
    },
  },
} satisfies Record<Locale, unknown>;

/** Falha de uma mudança: `conflict` quando a viagem mudou fora da conversa (a tela recarrega). */
type OpFailure = { ok: false; error: string; conflict?: true };
type FrameResult =
  | { ok: true; frame: TripFrame; profile?: TravelerProfile; changes: OpChange[]; findings: Finding[] }
  | OpFailure;

/** Só o tipo e a mensagem do erro vão ao console do servidor: nada do perfil nem do frame. */
function logFailure(tool: string, e: unknown) {
  if (!(e instanceof Error)) {
    console.error(`[${tool}]`, "erro desconhecido");
    return;
  }
  const status = (e as { statusCode?: unknown }).statusCode;
  const cause = e.cause instanceof Error ? `${e.cause.name}: ${e.cause.message}` : undefined;
  const parts = [`${e.name}: ${e.message}`];
  if (typeof status === "number") parts.push(`status=${status}`);
  if (cause) parts.push(`cause=${cause}`);
  console.error(`[${tool}]`, parts.join(" | "));
}

const DestinationIdeasSchema = z.object({
  options: z
    .array(
      z.object({
        name: z.string().min(1).describe("Nome do lugar (cidade ou região)"),
        country: z.string().min(1),
        why: z.string().min(1).describe("Uma frase com o motivo, ligada ao que a pessoa quer"),
      }),
    )
    .min(2)
    .max(3),
});

const ApplyTripOpsInput = z.object({
  ops: z.array(PublicTripOpSchema).min(1).max(10).describe("Operações aplicadas juntas, na ordem, como uma mudança só (tudo ou nada)"),
});

const SearchHotelsInput = z.object({
  base: z.string().trim().min(1).max(80).describe("Base da viagem: id ou nome, como no resumo"),
  query: z.string().trim().min(2).max(120).optional().describe("Texto livre no lugar do bairro, ex.: 'perto da estação'"),
});

/** Quantos achados da revisão a agente fecha por turno (resolveFinding): um engano ou uma injeção não esvazia a lista. */
export const MAX_RESOLVED_PER_TURN = 2;

/** Quantos hotéis o searchHotels devolve. */
const HOTELS_SHOWN = 8;

/** Campos do perfil que a viagem pronta ainda aceita pelo updateTravelerProfile: não mexem no esqueleto nem nos dias. */
const READY_PROFILE_KEYS: ReadonlySet<string> = new Set(["food", "interests", "avoid", "notes"]);

/** Chaves do patch com id próprio (regras e fatos), aceitas também na viagem pronta. */
const READY_LIST_KEYS: ReadonlySet<string> = new Set(["addRules", "removeRules", "addFacts", "removeFacts"]);

/**
 * O patch que a viagem pronta aceita: regras, fatos e os campos de READY_PROFILE_KEYS. O resto (datas, bases, grupo, hospedagem…)
 * exigiria refazer o esqueleto e vai por applyTripOps; volta em `ignored` para a agente avisar.
 */
function readyPatch(patch: ProfilePatch): { patch: ProfilePatch; ignored: string[] } {
  const out: Record<string, unknown> = {};
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (READY_PROFILE_KEYS.has(key) || READY_LIST_KEYS.has(key)) out[key] = value;
    else if (key === "inferredKeys" || key === "remove") {
      const keys = value as string[];
      const kept = keys.filter((k) => READY_PROFILE_KEYS.has(k));
      if (kept.length) out[key] = kept;
      // apagar um campo de fora também mudaria o esqueleto; marcar como deduzido, não
      if (key === "remove") ignored.push(...keys.filter((k) => !READY_PROFILE_KEYS.has(k)));
    } else ignored.push(key);
  }
  return { patch: out as ProfilePatch, ignored: [...new Set(ignored)] };
}

/** As ferramentas de cada estágio (o modelo só vê estas; as outras continuam registradas para ler a conversa antiga). */
const INTERVIEW_TOOLS = ["geocode", "getClimate", "searchPlaces", "suggestDestinations", "suggestReplies", "updateTravelerProfile", "proposeFrame"] as const;
const STAGE_TOOLS = {
  interview: INTERVIEW_TOOLS,
  // gerar os dias é pelo botão, não ferramenta
  frame: [...INTERVIEW_TOOLS, "adjustFrame", "approveFrame"],
  ready: ["geocode", "getClimate", "searchPlaces", "suggestReplies", "updateTravelerProfile", "searchHotels", "applyTripOps", "undoLastChange", "resolveFinding"],
} as const satisfies Record<TripStage, readonly string[]>;

/** Os nomes das ferramentas que o modelo vê num estágio. */
export function toolsForStage(stage: TripStage): (keyof AgentTools)[] {
  return [...STAGE_TOOLS[stage]];
}

/** A viagem da conversa, lida do servidor, e o store por onde as mudanças dela passam (`runOps`). */
export type TripContext = { trip: Trip; tripStore: TripStore };

/**
 * As ferramentas partem da viagem guardada (nunca do que o cliente manda) e só a mudam pelo motor (`runOps`, fonte
 * `chat`). Depois de cada mudança gravada, a viagem nova vale para as próximas chamadas do turno (e a versão dela é a
 * `baseVersion` da próxima). Se a viagem mudou fora da conversa, a mudança volta `ok: false` com o conflito, sem nova
 * tentativa: a viagem do turno não é relida, então nada é sobrescrito.
 */
export function buildTools(
  { trip: initial, tripStore }: TripContext,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
  deps: {
    planner?: LanguageModel;
    userTexts?: string[];
    /** Parar: a planejadora, as buscas e as operações do motor param. */
    signal?: AbortSignal;
    /** Teto de buscas do turno (padrão TURN_SEARCH_LIMIT), somado aos tetos de cada chamada. */
    turnBudget?: SearchBudget;
    /** Só para testes: cache e contador da SerpApi. */
    cacheDir?: string;
    usageFile?: string;
    /** Idioma da conversa: o que as ferramentas dizem ao modelo e o esqueleto novo. */
    locale?: Locale;
    /** Avisado a cada viagem nova gravada no turno (o `runAgent` troca as ferramentas e o prompt do passo seguinte). */
    onTrip?: (trip: Trip) => void;
    /** O limite das operações estruturais da rota /ops, para quem chama (a rota da conversa passa o `structuralLimiter`). */
    limitStructural?: () => { ok: true } | { ok: false; retryAfterS: number };
    /**
     * O limite das operações pagas da rota /ops (a rota da conversa passa o `swapLimiter`, com a mesma chave): cobrado por
     * lote do applyTripOps com operação demorada (IA ou busca) e por chamada do searchHotels.
     */
    limitLong?: () => { ok: true } | { ok: false; retryAfterS: number };
  } = {},
) {
  const locale = deps.locale ?? "pt";
  const T = TEXT[locale];
  const { NO_FRAME, FRAME_FAILED, ADJUST_FAILED, OLD_FORMAT, APPROVED_NOW, CALL_PROPOSE, FRAME_STALE } = T;
  // a viagem corrente do turno: cada mudança gravada a troca
  let trip = initial;
  const setTrip = (next: Trip) => {
    trip = next;
    deps.onTrip?.(next);
  };
  // buscas do esqueleto no turno inteiro; cada chamada ainda tem o seu teto (vale o menor)
  const turnBudget = deps.turnBudget ?? new SearchBudget(TURN_SEARCH_LIMIT);
  const frameDeps = { fetchImpl, now, signal: deps.signal, cacheDir: deps.cacheDir, usageFile: deps.usageFile };
  // as buscas do motor (searchHotels, pinHotel, setArea, estruturais) somam no teto do turno
  const opCtx: OpContext = { fetchImpl, signal: deps.signal, cacheDir: deps.cacheDir, usageFile: deps.usageFile, budget: turnBudget };
  const userTexts = deps.userTexts ?? [];
  // as ferramentas que mudam a viagem rodam em fila: chamadas paralelas no mesmo passo veem o resultado da anterior
  // (e a versão gravada por ela)
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <R>(fn: () => Promise<R>): Promise<R> => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  // chamadas de approveFrame deste turno: só elas pedem o aviso do botão
  const approvedNow = new Set<string>();
  // versão do esqueleto descartado neste turno (o perfil mudou): o próximo proposeFrame continua a contagem
  let discarded: number | undefined;
  // impede o modelo de chamar proposeFrame em loop no mesmo turno após uma falha ou timeout
  let proposeFailedThisTurn = false;
  // a viagem mudou fora da conversa neste turno: toda mudança seguinte volta o conflito na hora (sem planejadora nem buscas)
  let conflicted = false;
  // uma mudança demorada por turno (IA ou buscas sob a trava da viagem; as estruturais estão entre elas)
  let longThisTurn = false;
  // achados fechados pela agente neste turno (resolveFinding): no máximo MAX_RESOLVED_PER_TURN
  let resolvedThisTurn = 0;
  /** O limite pago da rota /ops: esgotado, o texto do 429 dela. */
  const overLong = (): OpFailure | undefined => {
    const limit = deps.limitLong?.();
    return limit && !limit.ok ? { ok: false, error: apiText(locale).tooMany(limit.retryAfterS) } : undefined;
  };
  const conflictResult = (): OpFailure => ({ ok: false, conflict: true, error: T.conflict });

  /** O erro de uma mudança como resultado da ferramenta: o modelo descreve a falha, nada mudou. */
  const failure = (tool: string, e: unknown): OpFailure => {
    if (e instanceof TripConflictError) {
      conflicted = true;
      return conflictResult();
    }
    // "nada a desfazer" vem no idioma da viagem; vale o da conversa
    if (e instanceof NoHistoryError) return { ok: false, error: apiText(locale).nothingToUndo };
    if (isUserError(e)) return { ok: false, error: localizeError(e.message, locale) };
    logFailure(tool, e);
    return { ok: false, error: friendlyModelError(e, locale) };
  };

  /** Grava um lote pelo motor a partir da viagem corrente do turno. */
  const commit = async (tool: string, ops: TripOp[], ctx: OpContext = opCtx): Promise<{ ok: true; run: RunResult } | OpFailure> => {
    if (conflicted) return conflictResult();
    try {
      const run = await runOps({ store: tripStore, tripId: trip.id, baseVersion: tripVersion(trip), ops, source: "chat", ctx });
      setTrip(run.trip);
      return { ok: true, run };
    } catch (e) {
      return failure(tool, e);
    }
  };

  /**
   * O modelo recebe só o resumo do esqueleto (ou o erro); o frame inteiro fica para a interface.
   * Também roda sobre resultados de turnos anteriores, guardados na conversa: por isso confere o formato,
   * e um esqueleto já substituído vira uma linha.
   */
  const frameToModel = ({ toolCallId, output }: { toolCallId: string; output: unknown }) => {
    const text = (value: string) => ({ type: "text" as const, value });
    const o = output as { ok?: unknown; frame?: unknown; error?: unknown } | null;
    if (o?.ok !== true) return text(typeof o?.error === "string" ? o.error : FRAME_FAILED);
    const parsed = TripFrameSchema.safeParse(o.frame);
    if (!parsed.success) return text(OLD_FORMAT);
    const frame = trip.frame;
    if (frame && parsed.data.version < frame.version) return text(T.replaced(parsed.data.version));
    // sem esqueleto corrente, um resultado antigo é de um esqueleto descartado (a viagem guarda o corrente)
    if (!frame || (discarded !== undefined && parsed.data.version <= discarded)) return text(T.discarded(parsed.data.version));
    const summary = frameSummary(parsed.data, trip.profile);
    return text(approvedNow.has(toolCallId) ? `${APPROVED_NOW}\n${summary}` : summary);
  };
  // candidatos do geocode deste turno: o tipo do destino (cidade/região/país) vem daqui,
  // sem depender de o modelo copiar o campo
  const seen: GeocodePlace[] = [];

  return {
    geocode: tool({
      description: T.desc.geocode,
      inputSchema: describedIn(GeocodeInputSchema, locale),
      execute: async (input) => {
        const r = await geocode(input, fetchImpl, locale);
        if (r.ok) seen.push(...r.candidates);
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    getClimate: tool({
      description: T.desc.getClimate,
      inputSchema: describedIn(ClimateInputSchema, locale),
      execute: async (input) => {
        const r = await getClimate(input, fetchImpl, now);
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    searchPlaces: tool({
      description: T.desc.searchPlaces,
      inputSchema: describedIn(PlacesInputSchema, locale),
      execute: async (input) => {
        const r = await searchPlaces(input, fetchImpl, { deadline: Date.now() + CHAT_PLACES_DEADLINE_MS });
        return r.ok ? r : { ...r, error: localizeError(r.error, locale) };
      },
    }),

    updateTravelerProfile: tool({
      description: T.desc.updateTravelerProfile,
      inputSchema: describedIn(ProfilePatchSchema, locale),
      execute: (input) =>
        serial(async () => {
          if (conflicted) return { ...conflictResult(), profile: profileForPrompt(trip.profile) };
          let patch = input;
          const d = patch.destination;
          if (d) {
            const match = seen.find((c) => Math.abs(c.latitude - d.latitude) < 0.05 && Math.abs(c.longitude - d.longitude) < 0.05);
            if (match && (!d.kind || match.kind !== "city")) patch = { ...patch, destination: { ...d, kind: match.kind } };
          }
          const stage = tripStage(trip);
          // viagem pronta: só o que não mexe no esqueleto; o resto volta em `ignored`
          let ignored: string[] = [];
          if (stage === "ready") {
            ({ patch, ignored } = readyPatch(patch));
            if (ignored.length && !Object.keys(patch).length) return { ok: false as const, error: T.readyProfileOnly(ignored), profile: profileForPrompt(trip.profile) };
          }
          const ignoredOut = ignored.length ? { ignored, note: T.readyProfileOnly(ignored) } : {};
          const before = trip.profile;
          // teto de regras: o merge descarta o excesso em silêncio; a agente precisa saber para não dizer "Anotei"
          const dropped = droppedRules(before, patch);
          const droppedF = droppedFacts(before, patch);
          const rulesOut = {
            ...(dropped > 0 ? { rulesDropped: dropped, rulesNote: T.rulesDropped(dropped, MAX_RULES) } : {}),
            ...(droppedF > 0 ? { factsDropped: droppedF, factsNote: T.factsDropped(droppedF, MAX_FACTS) } : {}),
          };
          let merged: TravelerProfile | undefined;
          try {
            merged = mergeProfile(before, patch);
          } catch (e) {
            // café sem tipo de hospedagem: nada é gravado e a agente é orientada em texto
            if (e instanceof z.ZodError && e.issues.some((i) => i.path[0] === "lodging")) {
              return { ok: false as const, profile: profileForPrompt(before), missing: missingForItinerary(before), error: T.lodgingNeedsType };
            }
            // outro patch inválido: o motor o recusa com a mensagem dele
          }
          // nada novo: sem versão nova
          if (merged && JSON.stringify(merged) === JSON.stringify(before)) {
            return { ok: true as const, profile: profileForPrompt(before), missing: missingForItinerary(before), ...rulesOut, ...ignoredOut };
          }
          const oldFrame = trip.frame;
          const r = await commit("updateTravelerProfile", [{ kind: "setProfile", patch }]);
          if (!r.ok) return { ...r, profile: profileForPrompt(trip.profile) };
          const profile = trip.profile;
          // sem os fatos: o resultado vai ao modelo e fica guardado na conversa (os fatos vão no bloco de dados)
          const out = { ok: true as const, profile: profileForPrompt(profile), missing: missingForItinerary(profile), changes: r.run.changes, findings: r.run.findings, ...rulesOut, ...ignoredOut };
          // destino, origem, grupo ou duração mudaram: o motor descartou o esqueleto
          if (oldFrame && !trip.frame) {
            discarded = Math.max(discarded ?? 0, oldFrame.version);
            return { ...out, frameReset: true as const, next: FRAME_STALE };
          }
          // funil completo e ainda sem esqueleto: o próximo passo é propor
          if (stage !== "ready" && !trip.frame && missingForFrame(profile).length === 0) return { ...out, next: CALL_PROPOSE };
          return out;
        }),
    }),

    proposeFrame: tool({
      description: T.desc.proposeFrame,
      inputSchema: z.object({}),
      execute: (): Promise<FrameResult> =>
        serial(async () => {
          if (conflicted) return conflictResult();
          if (proposeFailedThisTurn) {
            return {
              ok: false,
              error: T.proposeFailedTurn,
            };
          }
          const profile = trip.profile;
          const missing = missingForFrame(profile);
          if (missing.length) return { ok: false, error: T.stillMissing(missingText(profile, locale)) };
          if (trip.frame) return { ok: false, error: T.frameExists };
          if (!deps.planner) return { ok: false, error: FRAME_FAILED };
          let proposed: TripFrame;
          try {
            const budget = new SearchBudget(FRAME_SEARCH_LIMIT, turnBudget);
            proposed = await proposeFrame({ profile, userTexts, model: deps.planner, budget, ...frameDeps, locale });
          } catch (e) {
            // FrameError inclusive: o detalhe fica no servidor, a pessoa ouve a mensagem amigável
            proposeFailedThisTurn = true;
            logFailure("proposeFrame", e);
            return { ok: false, error: FRAME_FAILED };
          }
          const frame = discarded === undefined ? proposed : { ...proposed, version: discarded + 1 };
          const r = await commit("proposeFrame", [{ kind: "setOutline", frame }]);
          if (!r.ok) return r;
          return { ok: true, frame: trip.frame ?? frame, changes: r.run.changes, findings: r.run.findings };
        }),
      toModelOutput: frameToModel,
    }),

    adjustFrame: tool({
      description: T.desc.adjustFrame,
      inputSchema: describedIn(z.object({ change: FrameChangeSchema }), locale),
      execute: ({ change }): Promise<FrameResult> =>
        serial(async () => {
          if (conflicted) return conflictResult();
          const current = trip.frame;
          if (!current) return { ok: false, error: NO_FRAME };
          if (!deps.planner) return { ok: false, error: ADJUST_FAILED };
          let frame: TripFrame;
          try {
            const budget = new SearchBudget(ADJUST_SEARCH_LIMIT, turnBudget);
            frame = await adjustFrame(current, change, { profile: trip.profile, userTexts, model: deps.planner, budget, ...frameDeps });
          } catch (e) {
            // FrameChangeError e FrameError orientam a agente (opções válidas, tentar de novo)
            if (e instanceof FrameChangeError || e instanceof FrameError) return { ok: false, error: e.message };
            logFailure("adjustFrame", e);
            return { ok: false, error: ADJUST_FAILED };
          }
          // o tipo novo (ou as datas novas) vai junto para o perfil, no mesmo lote; o perfil antes do esqueleto, que
          // assim substitui o que a mudança de datas no perfil descartaria
          const patch: ProfilePatch | undefined =
            change.kind === "stayType"
              ? { lodging: { type: change.type } }
              : change.kind === "dates"
                ? { when: { startDate: frame.dates.start, endDate: frame.dates.end, days: frameDays(frame) } }
                : undefined;
          const ops: TripOp[] = [...(patch ? [{ kind: "setProfile" as const, patch }] : []), { kind: "setOutline", frame }];
          const r = await commit("adjustFrame", ops);
          if (!r.ok) return r;
          return {
            ok: true,
            frame: trip.frame ?? frame,
            ...(patch ? { profile: trip.profile } : {}),
            changes: r.run.changes,
            findings: r.run.findings,
          };
        }),
      toModelOutput: frameToModel,
    }),

    approveFrame: tool({
      description: T.desc.approveFrame,
      inputSchema: z.object({}),
      execute: (_input, { toolCallId }): Promise<FrameResult> =>
        serial(async () => {
          if (conflicted) return conflictResult();
          if (!trip.frame) return { ok: false, error: NO_FRAME };
          const r = await commit("approveFrame", [{ kind: "setOutline", frame: approveFrame(trip.frame) }]);
          if (!r.ok) return r;
          approvedNow.add(toolCallId);
          return { ok: true, frame: trip.frame!, changes: r.run.changes, findings: r.run.findings };
        }),
      toModelOutput: frameToModel,
    }),

    // Sempre registrada (para o tipo da UI incluir a ferramenta); sem planejadora devolve erro.
    suggestDestinations: tool({
      description: T.desc.suggestDestinations,
      inputSchema: z.object({ wish: z.string().min(1).max(300) }),
      execute: async ({ wish }) => {
        if (!deps.planner) return { ok: false as const, error: T.ideasDown };
        try {
          const { output } = await generateText({
            model: deps.planner,
            output: Output.object({ schema: describedIn(DestinationIdeasSchema, locale) }),
            prompt: T.ideasPrompt(JSON.stringify(profileForPrompt(trip.profile)), wish),
            maxRetries: 1,
            providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
          });
          return { ok: true as const, options: output.options };
        } catch (e) {
          console.error("[suggestDestinations]", e);
          return { ok: false as const, error: T.ideasFailed };
        }
      },
    }),

    suggestReplies: tool({
      description: T.desc.suggestReplies,
      inputSchema: z.object({
        options: z.array(z.string().min(1)),
      }),
      // limites aplicados aqui, não no esquema: o modelo que passar de 4 ou de 40 caracteres não perde os atalhos
      execute: async ({ options }) => ({
        options: options
          .filter((o) => !isBuildShortcut(o))
          .slice(0, 4)
          .map((o) => o.slice(0, 40)),
      }),
    }),

    // Só lê: hotéis reais para uma base, que o pinHotel aceita pelo nome.
    searchHotels: tool({
      description: T.desc.searchHotels,
      inputSchema: describedIn(SearchHotelsInput, locale),
      execute: async ({ base, query }) => {
        // cada busca conta no limite pago da rota /ops (a tela busca hotéis por ela)
        const over = overLong();
        if (over) return over;
        try {
          const stays = await searchHotels(trip, { base, ...(query ? { query } : {}) }, opCtx);
          return { ok: true as const, stays: stays.slice(0, HOTELS_SHOWN) };
        } catch (e) {
          if (e instanceof TripOpError) return { ok: false as const, error: localizeError(e.message, locale) };
          logFailure("searchHotels", e);
          return { ok: false as const, error: apiText(locale).hotelsFailed };
        }
      },
      // o modelo recebe o essencial de cada hotel (sem links nem fotos)
      toModelOutput: ({ output }) => {
        if (!output.ok) return { type: "text", value: output.error };
        const stays = output.stays.map((st) => ({
          name: st.name,
          ...(st.nightly ? { nightly: st.nightly } : {}),
          ...(st.rating !== undefined ? { rating: st.rating, reviews: st.reviews } : {}),
          ...(st.breakfast !== undefined ? { breakfast: st.breakfast } : {}),
          ...(st.parking ? { parking: st.parking } : {}),
          source: st.source,
        }));
        return { type: "json", value: { ok: true, currency: trip.frame?.currency ?? null, stays } };
      },
    }),

    applyTripOps: tool({
      description: T.desc.applyTripOps,
      inputSchema: describedIn(ApplyTripOpsInput, locale),
      execute: ({ ops }) =>
        serial(async () => {
          if (conflicted) return conflictResult();
          // operação demorada (IA ou busca) segura a trava da viagem: uma por lote, como na rota /ops
          if (ops.filter((op) => LONG_OPS.has(op.kind)).length > 1) return { ok: false as const, error: apiText(locale).oneLongOp };
          const structural = ops.some((op) => STRUCTURAL_OPS.has(op.kind));
          if (ops.some((op) => LONG_OPS.has(op.kind))) {
            // uma demorada por turno, e os mesmos limites da rota /ops (com o texto do 429 dela)
            if (longThisTurn) return { ok: false as const, error: apiText(locale).oneLongOp };
            const over = overLong();
            if (over) return over;
            if (structural) {
              const limit = deps.limitStructural?.();
              if (limit && !limit.ok) return { ok: false as const, error: apiText(locale).tooMany(limit.retryAfterS) };
            }
            longThisTurn = true;
          }
          // o prazo da rota /ops: uma busca presa não segura a trava da viagem até o fim do pedido
          const deadline = AbortSignal.timeout(structural ? STRUCTURAL_DEADLINE_MS : OPS_DEADLINE_MS);
          const signal = deps.signal ? AbortSignal.any([deps.signal, deadline]) : deadline;
          const r = await commit("applyTripOps", ops, { ...opCtx, signal, ...(deps.planner ? { model: deps.planner } : {}) });
          if (!r.ok) return r;
          return {
            ok: true as const,
            version: tripVersion(trip),
            changes: r.run.changes,
            findings: r.run.findings,
            ...(r.run.summary !== undefined ? { summary: r.run.summary } : {}),
          };
        }),
    }),

    undoLastChange: tool({
      description: T.desc.undoLastChange,
      inputSchema: z.object({}),
      execute: () =>
        serial(async () => {
          if (conflicted) return conflictResult();
          try {
            const r = await undoTrip({ store: tripStore, tripId: trip.id, baseVersion: tripVersion(trip) });
            setTrip(r.trip);
            return { ok: true as const, undone: r.label, version: tripVersion(trip), findings: checkTrip(trip, localeOrDefault(trip.lang)) };
          } catch (e) {
            return failure("undoLastChange", e);
          }
        }),
    }),

    resolveFinding: tool({
      description: T.desc.resolveFinding,
      inputSchema: z.object({
        id: z.string().min(1).max(120),
        answer: z
          .string()
          .max(MAX_ANSWER)
          .optional()
          .describe("A resposta da pessoa que resolve o achado, curta e nas palavras dela (obrigatória se o achado for importante)"),
      }),
      execute: ({ id, answer }) =>
        serial(async () => {
          if (resolvedThisTurn >= MAX_RESOLVED_PER_TURN) return { ok: false as const, error: T.resolveLimit(MAX_RESOLVED_PER_TURN) };
          // só um achado aberto agora (lido do servidor: a tela pode ter ignorado ou aplicado no meio do turno)
          const stored = await tripStore.get(trip.id);
          const finding = stored ? storedFindings(stored).find((f) => f.id === id) : undefined;
          if (!finding) return { ok: false as const, error: T.findingNotOpen };
          const said = flattenAnswer(answer ?? "");
          // um achado importante só fecha com a resposta citada: a pessoa vê no cartão por que fechou (e pode reabrir)
          if (finding.severity === "high" && !said) return { ok: false as const, error: T.answerRequired };
          try {
            // metadado (sem versão nova): marcado como resolvido pela conversa, com a resposta citada (só a tela a mostra)
            await dismissFinding({ store: tripStore, tripId: trip.id, id, resolved: true, answer: said });
            resolvedThisTurn++;
            return { ok: true as const, resolved: id };
          } catch (e) {
            return failure("resolveFinding", e);
          }
        }),
    }),
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
