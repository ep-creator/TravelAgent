import { tool } from "ai";
import { z } from "zod";
import { profileForPrompt } from "@/lib/agent/trip-summary";
import { logFailure, type OpFailure, type Turn } from "@/lib/agent/turn";
import { missingText } from "@/lib/chat/readiness";
import { ADJUST_SEARCH_LIMIT, adjustFrame, approveFrame } from "@/lib/frame/adjust";
import { FrameChangeSchema } from "@/lib/frame/adjust/change";
import { FrameChangeError } from "@/lib/frame/adjust/context";
import { frameDays } from "@/lib/frame/budget";
import { FRAME_SEARCH_LIMIT, proposeFrame } from "@/lib/frame/propose";
import { FrameError } from "@/lib/frame/rules";
import { TripFrameSchema, type TripFrame } from "@/lib/frame/schema";
import { frameSummary } from "@/lib/frame/summary";
import { describedIn } from "@/lib/i18n/schema";
import { MAX_RULES, ProfilePatchSchema, type ProfilePatch, type TravelerProfile } from "@/lib/profile";
import { droppedFacts, droppedRules, mergeProfile } from "@/lib/profile/merge";
import { missingForFrame, missingForItinerary } from "@/lib/profile/missing";
import { SearchBudget } from "@/lib/sources/serpapi";
import type { OpChange, TripOp } from "@/lib/trip/engine/ops";
import type { Finding } from "@/lib/trip/rules/checks";
import { MAX_FACTS } from "@/lib/trip/rules/traveler-facts";
import { tripStage } from "@/lib/trip/schema";

type FrameResult =
  | { ok: true; frame: TripFrame; profile?: TravelerProfile; changes: OpChange[]; findings: Finding[] }
  | OpFailure;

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

/**
 * As ferramentas do perfil e do esqueleto. Ficam juntas porque mudar o perfil pode descartar o esqueleto, e a próxima
 * proposta continua a contagem de versões dele (`discarded`).
 */
export function frameTools(turn: Turn) {
  const { deps, fetchImpl, now, locale, T, turnBudget, seen, serial, conflictResult, commit } = turn;
  const { NO_FRAME, FRAME_FAILED, ADJUST_FAILED, OLD_FORMAT, APPROVED_NOW, CALL_PROPOSE, FRAME_STALE } = T;
  const frameDeps = { fetchImpl, now, signal: deps.signal, cacheDir: deps.cacheDir, usageFile: deps.usageFile };
  const userTexts = deps.userTexts ?? [];
  // chamadas de approveFrame deste turno: só elas pedem o aviso do botão
  const approvedNow = new Set<string>();
  // versão do esqueleto descartado neste turno (o perfil mudou): o próximo proposeFrame continua a contagem
  let discarded: number | undefined;
  // impede o modelo de chamar proposeFrame em loop no mesmo turno após uma falha ou timeout
  let proposeFailedThisTurn = false;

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
    const frame = turn.trip.frame;
    if (frame && parsed.data.version < frame.version) return text(T.replaced(parsed.data.version));
    // sem esqueleto corrente, um resultado antigo é de um esqueleto descartado (a viagem guarda o corrente)
    if (!frame || (discarded !== undefined && parsed.data.version <= discarded)) return text(T.discarded(parsed.data.version));
    const summary = frameSummary(parsed.data, turn.trip.profile);
    return text(approvedNow.has(toolCallId) ? `${APPROVED_NOW}\n${summary}` : summary);
  };

  return {
    updateTravelerProfile: tool({
      description: T.desc.updateTravelerProfile,
      inputSchema: describedIn(ProfilePatchSchema, locale),
      execute: (input) =>
        serial(async () => {
          if (turn.conflicted) return { ...conflictResult(), profile: profileForPrompt(turn.trip.profile) };
          let patch = input;
          const d = patch.destination;
          if (d) {
            const match = seen.find((c) => Math.abs(c.latitude - d.latitude) < 0.05 && Math.abs(c.longitude - d.longitude) < 0.05);
            if (match && (!d.kind || match.kind !== "city")) patch = { ...patch, destination: { ...d, kind: match.kind } };
          }
          const stage = tripStage(turn.trip);
          // viagem pronta: só o que não mexe no esqueleto; o resto volta em `ignored`
          let ignored: string[] = [];
          if (stage === "ready") {
            ({ patch, ignored } = readyPatch(patch));
            if (ignored.length && !Object.keys(patch).length) return { ok: false as const, error: T.readyProfileOnly(ignored), profile: profileForPrompt(turn.trip.profile) };
          }
          const ignoredOut = ignored.length ? { ignored, note: T.readyProfileOnly(ignored) } : {};
          const before = turn.trip.profile;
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
          const oldFrame = turn.trip.frame;
          const r = await commit("updateTravelerProfile", [{ kind: "setProfile", patch }]);
          if (!r.ok) return { ...r, profile: profileForPrompt(turn.trip.profile) };
          const profile = turn.trip.profile;
          // sem os fatos: o resultado vai ao modelo e fica guardado na conversa (os fatos vão no bloco de dados)
          const out = { ok: true as const, profile: profileForPrompt(profile), missing: missingForItinerary(profile), changes: r.run.changes, findings: r.run.findings, ...rulesOut, ...ignoredOut };
          // destino, origem, grupo ou duração mudaram: o motor descartou o esqueleto
          if (oldFrame && !turn.trip.frame) {
            discarded = Math.max(discarded ?? 0, oldFrame.version);
            return { ...out, frameReset: true as const, next: FRAME_STALE };
          }
          // funil completo e ainda sem esqueleto: o próximo passo é propor
          if (stage !== "ready" && !turn.trip.frame && missingForFrame(profile).length === 0) return { ...out, next: CALL_PROPOSE };
          return out;
        }),
    }),

    proposeFrame: tool({
      description: T.desc.proposeFrame,
      inputSchema: z.object({}),
      execute: (): Promise<FrameResult> =>
        serial(async () => {
          if (turn.conflicted) return conflictResult();
          if (proposeFailedThisTurn) {
            return {
              ok: false,
              error: T.proposeFailedTurn,
            };
          }
          const profile = turn.trip.profile;
          const missing = missingForFrame(profile);
          if (missing.length) return { ok: false, error: T.stillMissing(missingText(profile, locale)) };
          if (turn.trip.frame) return { ok: false, error: T.frameExists };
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
          return { ok: true, frame: turn.trip.frame ?? frame, changes: r.run.changes, findings: r.run.findings };
        }),
      toModelOutput: frameToModel,
    }),

    adjustFrame: tool({
      description: T.desc.adjustFrame,
      inputSchema: describedIn(z.object({ change: FrameChangeSchema }), locale),
      execute: ({ change }): Promise<FrameResult> =>
        serial(async () => {
          if (turn.conflicted) return conflictResult();
          const current = turn.trip.frame;
          if (!current) return { ok: false, error: NO_FRAME };
          if (!deps.planner) return { ok: false, error: ADJUST_FAILED };
          let frame: TripFrame;
          try {
            const budget = new SearchBudget(ADJUST_SEARCH_LIMIT, turnBudget);
            frame = await adjustFrame(current, change, { profile: turn.trip.profile, userTexts, model: deps.planner, budget, ...frameDeps });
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
            frame: turn.trip.frame ?? frame,
            ...(patch ? { profile: turn.trip.profile } : {}),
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
          if (turn.conflicted) return conflictResult();
          if (!turn.trip.frame) return { ok: false, error: NO_FRAME };
          const r = await commit("approveFrame", [{ kind: "setOutline", frame: approveFrame(turn.trip.frame) }]);
          if (!r.ok) return r;
          approvedNow.add(toolCallId);
          return { ok: true, frame: turn.trip.frame!, changes: r.run.changes, findings: r.run.findings };
        }),
      toModelOutput: frameToModel,
    }),
  };
}
