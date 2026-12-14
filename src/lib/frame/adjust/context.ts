import type { LanguageModel } from "ai";
import { localeOrDefault } from "@/lib/i18n/locale";
import type { TravelerProfile } from "@/lib/profile";
import type { SearchBudget } from "@/lib/sources/serpapi";
import { ADJ } from "../adjust.text";
import type { SerpCtx } from "../build";
import type { TripFrame } from "../schema";

/** Mudança pedida que não cabe no frame (base, bairro, estadia ou opção inexistente); a mensagem cita as opções válidas. */
export class FrameChangeError extends Error {}

export type AdjustOptions = {
  profile: TravelerProfile;
  userTexts: string[];
  /** Só as mudanças que voltam à planejadora (addBase, cheaper, custom) usam o modelo; as demais dispensam. */
  model?: LanguageModel;
  fetchImpl?: typeof fetch;
  now?: Date;
  budget?: SearchBudget;
  /** Prazo da planejadora e das buscas (padrão FRAME_DEADLINE_MS). */
  deadlineMs?: number;
  /** Só para testes: onde fica o cache e o contador local da SerpApi. */
  cacheDir?: string;
  usageFile?: string;
  /** Parar: a planejadora e as buscas param. */
  signal?: AbortSignal;
};

/** O que cada ajuste recebe além do esqueleto: o perfil, as opções e o prazo já contado. */
export type Ctx = {
  profile: TravelerProfile;
  opts: AdjustOptions;
  serp: SerpCtx;
  deadline: number;
};

/** Os textos no idioma do esqueleto (ausente = português). */
export const adj = (frame: TripFrame) => ADJ[localeOrDefault(frame.lang)];

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const addNote = (notes: string[], note: string) => (notes.includes(note) ? notes : [...notes, note]);
