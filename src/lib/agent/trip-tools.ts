import { tool } from "ai";
import { z } from "zod";
import type { Turn } from "@/lib/agent/turn";
import { apiText } from "@/lib/i18n/api";
import { localeOrDefault } from "@/lib/i18n/locale";
import { describedIn } from "@/lib/i18n/schema";
import { storedFindings } from "@/lib/review/schema";
import { dismissFinding, flattenAnswer, MAX_ANSWER } from "@/lib/review/service";
import { LONG_OPS, OPS_DEADLINE_MS, PublicTripOpSchema, STRUCTURAL_DEADLINE_MS, STRUCTURAL_OPS } from "@/lib/trip/engine/ops";
import { undoTrip } from "@/lib/trip/engine/service";
import { checkTrip } from "@/lib/trip/rules/checks";
import { tripVersion } from "@/lib/trip/schema";

const ApplyTripOpsInput = z.object({
  ops: z.array(PublicTripOpSchema).min(1).max(10).describe("Operações aplicadas juntas, na ordem, como uma mudança só (tudo ou nada)"),
});

/** Quantos achados da revisão a agente fecha por turno (resolveFinding): um engano ou uma injeção não esvazia a lista. */
export const MAX_RESOLVED_PER_TURN = 2;

/** As ferramentas da viagem pronta: mudar, desfazer e fechar achados da revisão, todas na fila do turno. */
export function tripTools(turn: Turn) {
  const { deps, tripStore, locale, T, opCtx, setTrip, serial, overLong, conflictResult, failure, commit } = turn;
  // uma mudança demorada por turno (IA ou buscas sob a trava da viagem; as estruturais estão entre elas)
  let longThisTurn = false;
  // achados fechados pela agente neste turno (resolveFinding): no máximo MAX_RESOLVED_PER_TURN
  let resolvedThisTurn = 0;
  return {
    applyTripOps: tool({
      description: T.desc.applyTripOps,
      inputSchema: describedIn(ApplyTripOpsInput, locale),
      execute: ({ ops }) =>
        serial(async () => {
          if (turn.conflicted) return conflictResult();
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
            version: tripVersion(turn.trip),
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
          if (turn.conflicted) return conflictResult();
          try {
            const r = await undoTrip({ store: tripStore, tripId: turn.trip.id, baseVersion: tripVersion(turn.trip) });
            setTrip(r.trip);
            return { ok: true as const, undone: r.label, version: tripVersion(turn.trip), findings: checkTrip(turn.trip, localeOrDefault(turn.trip.lang)) };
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
          const stored = await tripStore.get(turn.trip.id);
          const finding = stored ? storedFindings(stored).find((f) => f.id === id) : undefined;
          if (!finding) return { ok: false as const, error: T.findingNotOpen };
          const said = flattenAnswer(answer ?? "");
          // um achado importante só fecha com a resposta citada: a pessoa vê no cartão por que fechou (e pode reabrir)
          if (finding.severity === "high" && !said) return { ok: false as const, error: T.answerRequired };
          try {
            // metadado (sem versão nova): marcado como resolvido pela conversa, com a resposta citada (só a tela a mostra)
            await dismissFinding({ store: tripStore, tripId: turn.trip.id, id, resolved: true, answer: said });
            resolvedThisTurn++;
            return { ok: true as const, resolved: id };
          } catch (e) {
            return failure("resolveFinding", e);
          }
        }),
    }),
  };
}
