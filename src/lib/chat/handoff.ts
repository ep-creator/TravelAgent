"use client";

import { z } from "zod";
import { TravelerProfileSchema, type TravelerProfile } from "@/lib/profile";
import { MAX_USER_TEXTS, MAX_USER_TEXT_CHARS } from "@/lib/trip/body";
import { TripFrameSchema, type TripFrame } from "@/lib/frame/schema";

export type Handoff = { profile: TravelerProfile; userTexts: string[]; frame?: TripFrame };

/** Passa o perfil e as falas do viajante para a tela de montagem (só nesta aba do navegador). */
const KEY = "ta:pending-profile";

const HandoffSchema = z.object({
  profile: TravelerProfileSchema,
  userTexts: z.array(z.string()).default([]),
  // conversas de antes do esqueleto não têm frame; um frame inválido some sem levar o perfil junto
  frame: TripFrameSchema.optional().catch(undefined),
});

export function stashHandoff(h: Handoff) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({
        profile: h.profile,
        // o servidor tem os mesmos limites: cortar aqui evita um 400 permanente
        userTexts: h.userTexts.slice(-MAX_USER_TEXTS).map((t) => t.slice(0, MAX_USER_TEXT_CHARS)),
        frame: h.frame,
      }));
  } catch {}
}

/** Aceita também o formato antigo, que guardava só o perfil. */
export function takeHandoff(): Handoff | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const json: unknown = JSON.parse(raw);
    if (json && typeof json === "object" && "profile" in json) {
      const parsed = HandoffSchema.safeParse(json);
      return parsed.success ? parsed.data : null;
    }
    const legacy = TravelerProfileSchema.safeParse(json);
    return legacy.success ? { profile: legacy.data, userTexts: [] } : null;
  } catch {
    return null;
  }
}
