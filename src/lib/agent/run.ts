import { convertToModelMessages, stepCountIs, streamText, type LanguageModel, type StopCondition, type ToolSet, type UIMessage } from "ai";
import { buildTools, toolsForStage } from "@/lib/agent/tools";
import type { TripContext } from "@/lib/agent/turn";
import { systemPromptFor } from "@/lib/agent/prompt";
import { tripStage, type Trip } from "@/lib/trip/schema";
import { userTextsOf } from "@/lib/chat/sanitize";
import type { Locale } from "@/lib/i18n/locale";

/** Registro e consulta, esqueleto, texto final e atalhos (último passo sem ferramentas garante resposta). */
export const MAX_STEPS = 8;

/**
 * Para quando a última etapa chamou suggestReplies E alguma etapa já escreveu texto.
 * O Gemini às vezes manda suggestReplies em paralelo com as outras ferramentas, antes da pergunta:
 * parar ali deixaria os atalhos sem pergunta.
 */
export const repliesAfterText: StopCondition<ToolSet> = ({ steps }) => {
  const last = steps.at(-1);
  if (!last?.toolCalls.some((c) => c.toolName === "suggestReplies")) return false;
  return steps.some((s) => s.text.trim() !== "");
};

/**
 * Um turno da conversa da viagem. Perfil e esqueleto vêm da viagem guardada (`trip`), nunca do cliente;
 * `messages` é o histórico do servidor mais a mensagem nova. O modelo vê só as ferramentas do estágio da viagem, e
 * quando uma ferramenta grava uma viagem nova (o estágio pode mudar no turno), o passo seguinte já usa as ferramentas e
 * o prompt dela.
 */
export async function runAgent(
  opts: TripContext & {
    model: LanguageModel;
    messages: UIMessage[];
    planner?: LanguageModel;
    fetchImpl?: typeof fetch;
    today?: Date;
    /** Falas do viajante, para a planejadora do esqueleto (padrão: as das `messages`). */
    userTexts?: string[];
    /** O pedido da conversa: Parar aborta o modelo, a planejadora e as buscas. */
    signal?: AbortSignal;
    /** Idioma da conversa (padrão português). */
    locale?: Locale;
    /** O limite das operações estruturais (o mesmo da rota /ops), conferido pelo applyTripOps. */
    limitStructural?: () => { ok: true } | { ok: false; retryAfterS: number };
    /** O limite pago da rota /ops (operações demoradas e busca de hotéis), conferido pelas ferramentas. */
    limitLong?: () => { ok: true } | { ok: false; retryAfterS: number };
  },
) {
  const { trip, tripStore } = opts;
  // a viagem corrente do turno: as ferramentas avisam a cada versão gravada
  let current: Trip = trip;
  const tools = buildTools({ trip, tripStore }, opts.fetchImpl, opts.today, {
    planner: opts.planner,
    userTexts: opts.userTexts ?? userTextsOf(opts.messages),
    signal: opts.signal,
    locale: opts.locale,
    limitStructural: opts.limitStructural,
    limitLong: opts.limitLong,
    onTrip: (next) => {
      current = next;
    },
  });
  return streamText({
    model: opts.model,
    system: systemPromptFor(trip, opts.today, opts.locale),
    activeTools: toolsForStage(tripStage(trip)),
    // com as ferramentas, os resultados antigos passam pelo toModelOutput (o esqueleto vira resumo)
    messages: await convertToModelMessages(opts.messages, { tools }),
    tools,
    // Para no limite de etapas ou assim que as respostas rápidas vêm depois de um texto.
    stopWhen: [stepCountIs(MAX_STEPS), repliesAfterText],
    // No último passo desativa ferramentas para a agente sempre fechar com resposta em texto ao usuário.
    // Nos outros, ferramentas e prompt seguem a viagem corrente (o prompt só é refeito se ela mudou no turno).
    prepareStep: ({ stepNumber }) => {
      if (stepNumber >= MAX_STEPS - 1) return { activeTools: [] };
      return {
        activeTools: toolsForStage(tripStage(current)),
        ...(current !== trip ? { instructions: systemPromptFor(current, opts.today, opts.locale) } : {}),
      };
    },
    // A troca de modelo (fallback.ts) já cobre sobrecarga; 1 nova tentativa basta.
    maxRetries: 1,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
    abortSignal: opts.signal,
  });
}
