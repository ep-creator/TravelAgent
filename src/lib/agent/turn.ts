import type { LanguageModel } from "ai";
import { friendlyModelError } from "@/lib/agent/fallback";
import { TOOLS_TEXT } from "@/lib/agent/tools.text";
import { apiText, localizeError } from "@/lib/i18n/api";
import type { Locale } from "@/lib/i18n/locale";
import { SearchBudget } from "@/lib/sources/serpapi";
import type { Place as GeocodePlace } from "@/lib/tools/geocode";
import type { OpContext } from "@/lib/trip/engine/apply";
import { isUserError } from "@/lib/trip/engine/http";
import type { TripOp } from "@/lib/trip/engine/ops";
import { NoHistoryError, runOps, TripConflictError, type RunResult } from "@/lib/trip/engine/service";
import { tripVersion, type Trip } from "@/lib/trip/schema";
import type { TripStore } from "@/lib/trip/store";

/** Teto de buscas na SerpApi das ferramentas do esqueleto num turno. */
export const TURN_SEARCH_LIMIT = 26;

/** Falha de uma mudança: `conflict` quando a viagem mudou fora da conversa (a tela recarrega). */
export type OpFailure = { ok: false; error: string; conflict?: true };

/** Só o tipo e a mensagem do erro vão ao console do servidor: nada do perfil nem do frame. */
export function logFailure(tool: string, e: unknown) {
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

/** A viagem da conversa, lida do servidor, e o store por onde as mudanças dela passam (`runOps`). */
export type TripContext = { trip: Trip; tripStore: TripStore };

/** O que quem chama passa para o turno (a rota da conversa, pelo `runAgent`; os testes). */
export type TurnDeps = {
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
};

/**
 * O estado de um turno da conversa, um só para todas as ferramentas. O que muda durante o turno mora aqui dentro e sai
 * só para leitura: leia sempre `turn.trip` e `turn.conflicted` na hora de usar; guardados numa variável na criação
 * das ferramentas, ficariam velhos depois da primeira mudança.
 * - `trip`: muda por `setTrip` (`commit` e undoLastChange), sempre depois de gravada.
 * - `conflicted`: só `failure` o liga, e nada o desliga até o fim do turno.
 * - `turnBudget`: as buscas descontam dele; `seen`: o geocode acrescenta, o updateTravelerProfile lê.
 * O que só um grupo usa (falha do proposeFrame, demorada do turno, achados fechados) mora no arquivo do grupo.
 */
export function startTurn({ trip: initial, tripStore }: TripContext, fetchImpl: typeof fetch, now: Date, deps: TurnDeps) {
  const locale = deps.locale ?? "pt";
  const T = TOOLS_TEXT[locale];
  // a viagem corrente do turno: cada mudança gravada a troca
  let trip = initial;
  const setTrip = (next: Trip) => {
    trip = next;
    deps.onTrip?.(next);
  };
  // buscas do esqueleto no turno inteiro; cada chamada ainda tem o seu teto (vale o menor)
  const turnBudget = deps.turnBudget ?? new SearchBudget(TURN_SEARCH_LIMIT);
  // as buscas do motor (searchHotels, pinHotel, setArea, estruturais) somam no teto do turno
  const opCtx: OpContext = { fetchImpl, signal: deps.signal, cacheDir: deps.cacheDir, usageFile: deps.usageFile, budget: turnBudget };
  // as ferramentas que mudam a viagem rodam em fila: chamadas paralelas no mesmo passo veem o resultado da anterior
  // (e a versão gravada por ela)
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <R>(fn: () => Promise<R>): Promise<R> => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  // a viagem mudou fora da conversa neste turno: toda mudança seguinte volta o conflito na hora (sem planejadora nem buscas)
  let conflicted = false;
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
  // candidatos do geocode deste turno: o tipo do destino (cidade/região/país) vem daqui,
  // sem depender de o modelo copiar o campo
  const seen: GeocodePlace[] = [];

  return {
    get trip() {
      return trip;
    },
    get conflicted() {
      return conflicted;
    },
    tripStore,
    deps,
    fetchImpl,
    now,
    locale,
    T,
    turnBudget,
    opCtx,
    seen,
    setTrip,
    serial,
    overLong,
    conflictResult,
    failure,
    commit,
  };
}

export type Turn = ReturnType<typeof startTurn>;
