import { generateText, Output, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { geocode, GeocodeInputSchema, type Place as GeocodePlace } from "@/lib/tools/geocode";
import { ClimateInputSchema, getClimate } from "@/lib/tools/climate";
import { CHAT_PLACES_DEADLINE_MS } from "@/lib/chat/sanitize";
import { PlacesInputSchema, searchPlaces } from "@/lib/tools/places";
import {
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

/** Minúsculas e sem acentos, para comparar atalhos. */
const normalize = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
/** "Montar roteiro", "Montar o roteiro agora"…: o botão já existe, o atalho não. */
const isBuildShortcut = (t: string) => {
  const n = normalize(t);
  return n.startsWith("montar") && n.includes("roteiro");
};

/** Teto de buscas na SerpApi das ferramentas do esqueleto num turno. */
export const TURN_SEARCH_LIMIT = 26;

const NO_FRAME = "Ainda não há esqueleto; use proposeFrame.";
const FRAME_FAILED = "Não consegui montar o esqueleto agora.";
const ADJUST_FAILED = "Não consegui ajustar o esqueleto agora.";
const OLD_FORMAT = "Esqueleto anterior (formato antigo).";
const APPROVED_NOW = 'Esqueleto aprovado agora. Avise a pessoa que o botão "Montar roteiro" está liberado.';
const CALL_PROPOSE = "Agora chame proposeFrame.";
const FRAME_STALE = "O esqueleto ficou desatualizado; chame proposeFrame de novo.";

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
  console.error(`[${tool}]`, e instanceof Error ? `${e.name}: ${e.message}` : "erro desconhecido");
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
  } = {},
) {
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
    if (frame && parsed.data.version < frame.version) return text(`Esqueleto v${parsed.data.version} (substituído).`);
    // sem esqueleto corrente, um resultado antigo é de um esqueleto descartado (o cliente manda o corrente)
    if (!frame || (discarded !== undefined && parsed.data.version <= discarded)) return text(`Esqueleto v${parsed.data.version} (descartado: o perfil mudou).`);
    const summary = frameSummary(parsed.data, profile);
    return text(approvedNow.has(toolCallId) ? `${APPROVED_NOW}\n${summary}` : summary);
  };
  // candidatos do geocode deste turno: o tipo do destino (cidade/região/país) vem daqui,
  // sem depender de o modelo copiar o campo
  const seen: GeocodePlace[] = [];

  return {
    geocode: tool({
      description:
        "Encontra um lugar real e suas coordenadas. Use sempre que o viajante citar uma cidade, região ou país como destino. Se vier mais de um candidato plausível, pergunte qual é.",
      inputSchema: GeocodeInputSchema,
      execute: async (input) => {
        const r = await geocode(input, fetchImpl);
        if (r.ok) seen.push(...r.candidates);
        return r;
      },
    }),

    getClimate: tool({
      description:
        "Clima típico do destino num mês (médias de máxima/mínima e chuva dos últimos 3 anos, dados observados). Use quando o mês da viagem for conhecido ou para comparar épocas. Não é previsão.",
      inputSchema: ClimateInputSchema,
      execute: (input) => getClimate(input, fetchImpl, now),
    }),

    searchPlaces: tool({
      description:
        "Lugares reais perto de um ponto (OpenStreetMap): restaurantes, cafés, atrações, museus, parques, mirantes, mercados, bares. Use para citar lugares concretos; só fale de lugares que vierem daqui. Não há notas nem preços nesses dados; se falar de custo, é só como faixa estimada.",
      inputSchema: PlacesInputSchema,
      execute: (input) => searchPlaces(input, fetchImpl, { deadline: Date.now() + CHAT_PLACES_DEADLINE_MS }),
    }),

    updateTravelerProfile: tool({
      description:
        "Registra no perfil da viagem algo que o viajante disse ou que você deduziu com segurança. Chame toda vez que aprender algo novo (companhia, datas, ritmo, comida, o que evitar, orçamento, origem). O que for importante e não couber nos outros campos vai em notes, uma frase curta por item. Para destination, use só coordenadas vindas de geocode e copie o kind do candidato (city, region ou country).",
      inputSchema: ProfilePatchSchema,
      execute: async (patch) => {
        const d = patch.destination;
        if (d && !d.kind) {
          const match = seen.find((c) => Math.abs(c.latitude - d.latitude) < 0.01 && Math.abs(c.longitude - d.longitude) < 0.01);
          if (match) patch = { ...patch, destination: { ...d, kind: match.kind } };
        }
        const before = frameInputs(profile);
        try {
          profile = mergeProfile(profile, patch);
        } catch (e) {
          // café sem tipo de hospedagem: o perfil fica como estava e a agente é orientada em texto
          if (e instanceof z.ZodError && e.issues.some((i) => i.path[0] === "lodging")) {
            return {
              profile,
              missing: missingForItinerary(profile),
              error: "Não registrei a hospedagem: registre também o tipo de hospedagem (hotel, apartment, guesthouse ou hostel) junto com o café da manhã.",
            };
          }
          throw e;
        }
        const missing = missingForItinerary(profile);
        // destino, origem, grupo ou duração mudaram: o esqueleto do turno não vale mais
        if (frame && frameInputs(profile) !== before) {
          discarded = Math.max(discarded ?? 0, frame.version);
          frame = undefined;
          return { profile, missing, frameReset: true as const, next: FRAME_STALE };
        }
        // funil completo e ainda sem esqueleto: o próximo passo é propor
        if (!frame && missingForFrame(profile).length === 0) return { profile, missing, next: CALL_PROPOSE };
        return { profile, missing };
      },
    }),

    proposeFrame: tool({
      description:
        "Monta o esqueleto da viagem (bases e noites, bairros e hospedagem, voo, trechos e orçamento) com buscas reais. Chame assim que os obrigatórios estiverem completos. Só uma vez: com esqueleto já existente, use adjustFrame. Demora alguns segundos.",
      inputSchema: z.object({}),
      execute: (): Promise<FrameResult> =>
        serial(async () => {
          if (proposeFailedThisTurn) {
            return {
              ok: false,
              error: "Já houve falha ao montar o esqueleto neste turno; responda à pessoa agora sem chamar proposeFrame de novo.",
            };
          }
          const missing = missingForFrame(profile);
          if (missing.length) return { ok: false, error: `Ainda falta saber ${missingText(profile)}.` };
          if (frame) return { ok: false, error: "Já existe um esqueleto; use adjustFrame." };
          if (!deps.planner) return { ok: false, error: FRAME_FAILED };
          try {
            const budget = new SearchBudget(FRAME_SEARCH_LIMIT, turnBudget);
            const proposed = await proposeFrame({ profile, userTexts, model: deps.planner, budget, ...frameDeps });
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
      description:
        "Aplica ao esqueleto UMA mudança que a pessoa pediu: noites de uma base (nights), tirar ou acrescentar base (removeBase, addBase), bairro (chooseArea, índice ou nome) ou estadia (chooseStay, índices ou nomes, como no resumo), tipo de hospedagem (stayType), carro numa base (car), opção de voo (chooseFlight), datas (dates, AAAA-MM-DD), deixar mais barato (cheaper) ou pedido livre/estrutural como trocar transporte entre bases, outro estilo de bairro ou bate-volta (custom). Devolve o esqueleto novo, de volta a rascunho.",
      inputSchema: z.object({ change: FrameChangeSchema }),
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
      description: "Marca o esqueleto como aprovado. Chame só quando a pessoa disser que aprova o esqueleto como está.",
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
      description:
        "Sugere 2 ou 3 destinos com o modelo mais forte. Use quando a pessoa não tem destino e quer ideias. Passe a vontade dela em uma frase. Apresente as opções com o motivo de cada uma; depois de escolhida, chame geocode.",
      inputSchema: z.object({ wish: z.string().min(1).max(300) }),
      execute: async ({ wish }) => {
        if (!deps.planner) return { ok: false as const, error: "Sugestões de destino indisponíveis agora." };
        try {
          const { output } = await generateText({
            model: deps.planner,
            output: Output.object({ schema: DestinationIdeasSchema }),
            prompt: `Você ajuda a escolher destinos de viagem. Sugira 2 ou 3 destinos reais, variados entre si, para este viajante. Responda em português do Brasil. Em "why", dê uma frase com o motivo, pode citar uma faixa de custo estimada (dizendo que é estimativa), sem inventar notas ou horários.

Perfil atual (JSON): ${JSON.stringify(profile)}
O que a pessoa quer: ${wish}`,
            maxRetries: 1,
            providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
          });
          return { ok: true as const, options: output.options };
        } catch (e) {
          console.error("[suggestDestinations]", e);
          return { ok: false as const, error: "Não consegui pensar em destinos agora." };
        }
      },
    }),

    suggestReplies: tool({
      description:
        "Mostra de 1 a 4 respostas rápidas clicáveis para a pergunta que você acabou de fazer. São atalhos opcionais: o viajante sempre pode responder livremente. Nunca inclua \"Montar roteiro\". Use no máximo uma vez por resposta, depois do texto.",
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
