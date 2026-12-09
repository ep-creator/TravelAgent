import { generateText, Output, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { geocode, GeocodeInputSchema, type Place as GeocodePlace } from "@/lib/tools/geocode";
import { ClimateInputSchema, getClimate } from "@/lib/tools/climate";
import { CHAT_PLACES_DEADLINE_MS } from "@/lib/chat/sanitize";
import { PlacesInputSchema, searchPlaces } from "@/lib/tools/places";
import {
  droppedRules,
  MAX_RULES,
  mergeProfile,
  missingForFrame,
  missingForItinerary,
  ProfilePatchSchema,
  type TravelerProfile,
} from "@/lib/profile";
import { missingText } from "@/lib/chat/readiness";
import { ADJUST_SEARCH_LIMIT, adjustFrame, approveFrame, FrameChangeError, FrameChangeSchema } from "@/lib/frame/adjust";
import { frameDays } from "@/lib/frame/budget";
import { FRAME_SEARCH_LIMIT, proposeFrame } from "@/lib/frame/propose";
import { SearchBudget } from "@/lib/sources/serpapi";
import { FrameError } from "@/lib/frame/rules";
import { TripFrameSchema, type TripFrame } from "@/lib/frame/schema";
import { frameSummary } from "@/lib/frame/summary";
import { localizeError } from "@/lib/i18n/api";
import type { Locale } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";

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
    lodgingNeedsType: "Não registrei a hospedagem: registre também o tipo de hospedagem (hotel, apartment, guesthouse ou hostel) junto com o café da manhã.",
    proposeFailedTurn: "Já houve falha ao montar o esqueleto neste turno; responda à pessoa agora sem chamar proposeFrame de novo.",
    stillMissing: (m: string) => `Ainda falta saber ${m}.`,
    frameExists: "Já existe um esqueleto; use adjustFrame.",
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
        "Registra no perfil da viagem algo que o viajante disse ou que você deduziu com segurança. Chame toda vez que aprender algo novo (companhia, datas, ritmo, comida, o que evitar, orçamento, origem). O que for importante e não couber nos outros campos vai em notes, uma frase curta por item. Para destination, use só coordenadas vindas de geocode e copie o kind do candidato (city, region ou country). Quando o viajante disser algo imperativo sobre a viagem (\"só\", \"nunca\", \"não quero\", \"tem que\", \"sem\"), registre em addRules: text com as palavras dele, kind (lodgingParking com parking onsite|nearby, breakfast, minNightsPerBase com value, noLuggageStops, maxTransferHours com value, ou free), baseName se valer só para uma cidade. Preferência fraca (\"seria bom\") não é regra.",
      proposeFrame:
        "Monta o esqueleto da viagem (bases e noites, bairros e hospedagem, voo, trechos e orçamento) com buscas reais. Chame assim que os obrigatórios estiverem completos. Só uma vez: com esqueleto já existente, use adjustFrame. Demora alguns segundos.",
      adjustFrame:
        "Aplica ao esqueleto UMA mudança que a pessoa pediu: noites de uma base (nights), tirar ou acrescentar base (removeBase, addBase), bairro (chooseArea, índice ou nome) ou estadia (chooseStay, índices ou nomes, como no resumo), tipo de hospedagem (stayType), carro numa base (car), opção de voo (chooseFlight), datas (dates, AAAA-MM-DD), deixar mais barato (cheaper) ou pedido livre/estrutural como trocar transporte entre bases, outro estilo de bairro ou bate-volta (custom). Devolve o esqueleto novo, de volta a rascunho.",
      approveFrame: "Marca o esqueleto como aprovado. Chame só quando a pessoa disser que aprova o esqueleto como está.",
      suggestDestinations:
        "Sugere 2 ou 3 destinos com o modelo mais forte. Use quando a pessoa não tem destino e quer ideias. Passe a vontade dela em uma frase. Apresente as opções com o motivo de cada uma; depois de escolhida, chame geocode.",
      suggestReplies:
        "Mostra de 1 a 4 respostas rápidas clicáveis para a pergunta que você acabou de fazer. São atalhos opcionais: o viajante sempre pode responder livremente. Nunca inclua \"Montar roteiro\". Use no máximo uma vez por resposta, depois do texto.",
    },
  },
  en: {
    NO_FRAME: "There's no trip outline yet; use proposeFrame.",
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
    lodgingNeedsType: "I didn't record the lodging: also record the type of lodging (hotel, apartment, guesthouse or hostel) together with breakfast.",
    proposeFailedTurn: "Building the trip outline already failed this turn; reply to the person now without calling proposeFrame again.",
    stillMissing: (m: string) => `Still need to know ${m}.`,
    frameExists: "A trip outline already exists; use adjustFrame.",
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
        "Records in the trip profile something the traveler said or that you safely inferred. Call it every time you learn something new (companions, dates, pace, food, what to avoid, budget, origin). Anything important that doesn't fit the other fields goes in notes, one short sentence per item. For destination, use only coordinates that came from geocode and copy the candidate's kind (city, region or country). When the traveler says something imperative about the trip (\"only\", \"never\", \"I don't want\", \"must\", \"without\"), record it in addRules: text in their own words, kind (lodgingParking with parking onsite|nearby, breakfast, minNightsPerBase with value, noLuggageStops, maxTransferHours with value, or free), baseName if it only applies to one city. A weak preference (\"it would be nice\") is not a rule.",
      proposeFrame:
        "Builds the trip outline (bases and nights, neighborhoods and lodging, flight, legs and budget) from real searches. Call it as soon as the required details are complete. Only once: if an outline already exists, use adjustFrame. Takes a few seconds.",
      adjustFrame:
        "Applies ONE change the person asked for to the trip outline: nights at a base (nights), removing or adding a base (removeBase, addBase), neighborhood (chooseArea, index or name) or stay (chooseStay, indexes or names, as in the summary), type of lodging (stayType), car at a base (car), flight option (chooseFlight), dates (dates, YYYY-MM-DD), making it cheaper (cheaper) or a free-form/structural request like changing transport between bases, another neighborhood style or a day trip (custom). Returns the new outline, back in draft.",
      approveFrame: "Marks the trip outline as approved. Call it only when the person says they approve the outline as it is.",
      suggestDestinations:
        "Suggests 2 or 3 destinations using the stronger model. Use it when the person has no destination and wants ideas. Pass their wish in one sentence. Present the options with the reason for each; once one is chosen, call geocode.",
      suggestReplies:
        "Shows 1 to 4 clickable quick replies for the question you just asked. They're optional shortcuts: the traveler can always answer freely. Never include \"Build itinerary\". Use at most once per reply, after the text.",
    },
  },
} satisfies Record<Locale, unknown>;

/** O que o esqueleto usa do perfil: se mudar, o esqueleto do turno fica velho. O mês só conta sem data de ida (a data manda). */
function frameInputs(p: TravelerProfile): string {
  const d = p.destination;
  return JSON.stringify([
    d && [d.name, d.latitude, d.longitude],
    p.origin,
    [p.party?.size, p.party?.children, p.party?.childrenAges],
    [p.when?.days, p.when?.startDate, p.when?.endDate, p.when?.startDate ? undefined : p.when?.month],
  ]);
}

type FrameResult = { ok: true; frame: TripFrame; profile?: TravelerProfile } | { ok: false; error: string };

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

/**
 * As ferramentas recebem o perfil atual da conversa. O perfil vive no cliente
 * (fase 1, sem banco) e volta a cada requisição; o servidor só o valida e mescla.
 */
export function buildTools(
  initialProfile: TravelerProfile,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
  deps: {
    planner?: LanguageModel;
    frame?: TripFrame;
    userTexts?: string[];
    /** Parar: a planejadora e as buscas do esqueleto param. */
    signal?: AbortSignal;
    /** Teto de buscas do turno (padrão TURN_SEARCH_LIMIT), somado aos tetos de cada chamada. */
    turnBudget?: SearchBudget;
    /** Só para testes: cache e contador da SerpApi. */
    cacheDir?: string;
    usageFile?: string;
    /** Idioma da conversa: o que as ferramentas dizem ao modelo e o esqueleto novo. */
    locale?: Locale;
  } = {},
) {
  const locale = deps.locale ?? "pt";
  const T = TEXT[locale];
  const { NO_FRAME, FRAME_FAILED, ADJUST_FAILED, OLD_FORMAT, APPROVED_NOW, CALL_PROPOSE, FRAME_STALE } = T;
  let profile = initialProfile;
  // buscas do esqueleto no turno inteiro; cada chamada ainda tem o seu teto (vale o menor)
  const turnBudget = deps.turnBudget ?? new SearchBudget(TURN_SEARCH_LIMIT);
  const frameDeps = { fetchImpl, now, signal: deps.signal, cacheDir: deps.cacheDir, usageFile: deps.usageFile };
  // o esqueleto corrente do turno: cada ferramenta que der certo o troca, para os ajustes se acumularem
  let frame = deps.frame;
  const userTexts = deps.userTexts ?? [];
  // as ferramentas do esqueleto rodam em fila: chamadas paralelas no mesmo passo veem o resultado da anterior
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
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

  /**
   * O modelo recebe só o resumo do esqueleto (ou o erro); o frame inteiro fica para a interface.
   * Também roda sobre resultados de turnos anteriores, que voltam do cliente: por isso confere o formato,
   * e um esqueleto já substituído vira uma linha.
   */
  const frameToModel = ({ toolCallId, output }: { toolCallId: string; output: unknown }) => {
    const text = (value: string) => ({ type: "text" as const, value });
    const o = output as { ok?: unknown; frame?: unknown; error?: unknown } | null;
    if (o?.ok !== true) return text(typeof o?.error === "string" ? o.error : FRAME_FAILED);
    const parsed = TripFrameSchema.safeParse(o.frame);
    if (!parsed.success) return text(OLD_FORMAT);
    if (frame && parsed.data.version < frame.version) return text(T.replaced(parsed.data.version));
    // sem esqueleto corrente, um resultado antigo é de um esqueleto descartado (o cliente manda o corrente)
    if (!frame || (discarded !== undefined && parsed.data.version <= discarded)) return text(T.discarded(parsed.data.version));
    const summary = frameSummary(parsed.data, profile);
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
      execute: async (patch) => {
        const d = patch.destination;
        if (d) {
          const match = seen.find((c) => Math.abs(c.latitude - d.latitude) < 0.05 && Math.abs(c.longitude - d.longitude) < 0.05);
          if (match && (!d.kind || match.kind !== "city")) patch = { ...patch, destination: { ...d, kind: match.kind } };
        }
        const before = frameInputs(profile);
        // teto de regras: o merge descarta o excesso em silêncio; a agente precisa saber para não dizer "Anotei"
        const dropped = droppedRules(profile, patch);
        const rulesOut = dropped > 0 ? { rulesDropped: dropped, rulesNote: T.rulesDropped(dropped, MAX_RULES) } : {};
        try {
          profile = mergeProfile(profile, patch);
        } catch (e) {
          // café sem tipo de hospedagem: o perfil fica como estava e a agente é orientada em texto
          if (e instanceof z.ZodError && e.issues.some((i) => i.path[0] === "lodging")) {
            return {
              profile,
              missing: missingForItinerary(profile),
              error: T.lodgingNeedsType,
            };
          }
          throw e;
        }
        const missing = missingForItinerary(profile);
        // destino, origem, grupo ou duração mudaram: o esqueleto do turno não vale mais
        if (frame && frameInputs(profile) !== before) {
          discarded = Math.max(discarded ?? 0, frame.version);
          frame = undefined;
          return { profile, missing, ...rulesOut, frameReset: true as const, next: FRAME_STALE };
        }
        // funil completo e ainda sem esqueleto: o próximo passo é propor
        if (!frame && missingForFrame(profile).length === 0) return { profile, missing, ...rulesOut, next: CALL_PROPOSE };
        return { profile, missing, ...rulesOut };
      },
    }),

    proposeFrame: tool({
      description: T.desc.proposeFrame,
      inputSchema: z.object({}),
      execute: (): Promise<FrameResult> =>
        serial(async () => {
          if (proposeFailedThisTurn) {
            return {
              ok: false,
              error: T.proposeFailedTurn,
            };
          }
          const missing = missingForFrame(profile);
          if (missing.length) return { ok: false, error: T.stillMissing(missingText(profile, locale)) };
          if (frame) return { ok: false, error: T.frameExists };
          if (!deps.planner) return { ok: false, error: FRAME_FAILED };
          try {
            const budget = new SearchBudget(FRAME_SEARCH_LIMIT, turnBudget);
            const proposed = await proposeFrame({ profile, userTexts, model: deps.planner, budget, ...frameDeps, locale });
            frame = discarded === undefined ? proposed : { ...proposed, version: discarded + 1 };
            return { ok: true, frame };
          } catch (e) {
            // FrameError inclusive: o detalhe fica no servidor, a pessoa ouve a mensagem amigável
            proposeFailedThisTurn = true;
            logFailure("proposeFrame", e);
            return { ok: false, error: FRAME_FAILED };
          }
        }),
      toModelOutput: frameToModel,
    }),

    adjustFrame: tool({
      description: T.desc.adjustFrame,
      inputSchema: describedIn(z.object({ change: FrameChangeSchema }), locale),
      execute: ({ change }): Promise<FrameResult> =>
        serial(async () => {
          if (!frame) return { ok: false, error: NO_FRAME };
          if (!deps.planner) return { ok: false, error: ADJUST_FAILED };
          try {
            const budget = new SearchBudget(ADJUST_SEARCH_LIMIT, turnBudget);
            frame = await adjustFrame(frame, change, { profile, userTexts, model: deps.planner, budget, ...frameDeps });
            // o tipo novo (ou as datas novas) vale para o resto do turno e volta ao cliente junto com o frame
            if (change.kind === "stayType") {
              profile = mergeProfile(profile, { lodging: { type: change.type } });
              return { ok: true, frame, profile };
            }
            if (change.kind === "dates") {
              profile = mergeProfile(profile, { when: { startDate: frame.dates.start, endDate: frame.dates.end, days: frameDays(frame) } });
              return { ok: true, frame, profile };
            }
            return { ok: true, frame };
          } catch (e) {
            // FrameChangeError e FrameError orientam a agente (opções válidas, tentar de novo)
            if (e instanceof FrameChangeError || e instanceof FrameError) return { ok: false, error: e.message };
            logFailure("adjustFrame", e);
            return { ok: false, error: ADJUST_FAILED };
          }
        }),
      toModelOutput: frameToModel,
    }),

    approveFrame: tool({
      description: T.desc.approveFrame,
      inputSchema: z.object({}),
      execute: (_input, { toolCallId }): Promise<FrameResult> =>
        serial(async () => {
          if (!frame) return { ok: false, error: NO_FRAME };
          frame = approveFrame(frame);
          approvedNow.add(toolCallId);
          return { ok: true, frame };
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
            prompt: T.ideasPrompt(JSON.stringify(profile), wish),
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
  };
}

export type AgentTools = ReturnType<typeof buildTools>;
