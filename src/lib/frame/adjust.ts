import { localeOrDefault } from "@/lib/i18n/locale";
import { SearchBudget } from "@/lib/sources/serpapi";
import { same } from "@/lib/text";
import type { FrameChange } from "./adjust/change";
import { adj, FrameChangeError, plural, type AdjustOptions, type Ctx } from "./adjust/context";
import { changeDates } from "./adjust/dates";
import { setNights } from "./adjust/nights";
import { baseIndex, chooseFlight, chooseStay } from "./adjust/pick";
import { removeBase } from "./adjust/remove-base";
import { replan } from "./adjust/replan";
import { chooseArea, researchChosenAreas } from "./adjust/stays";
import { frameBudget } from "./budget";
import type { SerpCtx } from "./build";
import { FRAME_DEADLINE_MS } from "./propose";
import type { TripFrame } from "./schema";

/** Teto de buscas na SerpApi para um ajuste. */
export const ADJUST_SEARCH_LIMIT = 6;

async function apply(frame: TripFrame, change: FrameChange, c: Ctx): Promise<TripFrame> {
  const L = adj(frame);
  switch (change.kind) {
    case "chooseStay":
      return chooseStay(frame, baseIndex(frame, change.base), change.area, change.stay);
    case "chooseArea":
      return chooseArea(frame, baseIndex(frame, change.base), change.area, c);
    case "chooseFlight":
      return chooseFlight(frame, change.option);
    case "nights":
      return setNights(frame, baseIndex(frame, change.base), change.nights);
    case "car": {
      const i = baseIndex(frame, change.base);
      if (change.use && c.profile.driving === "no") throw new FrameChangeError(L.noDriving);
      const id = frame.bases[i].id;
      const prev = frame.car.perBase[id];
      const why = prev && prev.use === change.use ? prev.why : change.use ? L.carAsked : L.carDeclined;
      return { ...frame, car: { perBase: { ...frame.car.perBase, [id]: { use: change.use, why } } } };
    }
    case "stayType":
      return researchChosenAreas(frame, c, change.type);
    case "dates":
      return changeDates(frame, change.start, change.end, c);
    case "removeBase":
      return removeBase(frame, baseIndex(frame, change.base), c);
    case "addBase": {
      const afterIndex = baseIndex(frame, change.after);
      const dup = frame.bases.find((b) => same(b.name, change.name) || same(b.id, change.name));
      if (dup) throw new FrameChangeError(L.baseExists(dup.name, frame.bases.map((b) => b.name).join(", ")));
      return replan(
        frame,
        L.addBase(change.name, plural(change.nights, L.night[0], L.night[1]), frame.bases[afterIndex].name),
        c,
        { add: { name: change.name, nights: change.nights, afterIndex } },
      );
    }
    case "cheaper":
      return replan(frame, L.cheaper, c, { cheaper: true });
    case "custom":
      return replan(frame, change.instruction, c, { custom: true });
  }
}

/** Aplica um ajuste ao esqueleto: só faz contas quando dá, busca só o que mudou, e volta à planejadora nas mudanças estruturais. */
export async function adjustFrame(frame: TripFrame, change: FrameChange, opts: AdjustOptions): Promise<TripFrame> {
  const serp: SerpCtx = {
    budget: opts.budget ?? new SearchBudget(ADJUST_SEARCH_LIMIT),
    fetchImpl: opts.fetchImpl,
    cacheDir: opts.cacheDir,
    usageFile: opts.usageFile,
    signal: opts.signal,
    locale: localeOrDefault(frame.lang),
  };
  const c: Ctx = { profile: opts.profile, opts, serp, deadline: Date.now() + (opts.deadlineMs ?? FRAME_DEADLINE_MS) };
  const next = await apply(frame, change, c);
  const out: TripFrame = { ...next, version: frame.version + 1, status: "draft" };
  return { ...out, budget: frameBudget(out, opts.profile) };
}

export function approveFrame(frame: TripFrame): TripFrame {
  return { ...frame, status: "approved" };
}
