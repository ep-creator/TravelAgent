import type { PublicUser } from "../auth/db";
import { timingSafeEqualStr } from "../auth/password";
import { isAuthEnabled } from "../auth/session";
import type { Trip } from "./schema";

export function canEditTrip(trip: Trip, user: PublicUser | null): boolean {
  if (!isAuthEnabled()) return true;
  if (!user) return false;
  return trip.ownerId === user.id || (!trip.ownerId && user.role === "admin");
}

export function hasValidShareToken(trip: Trip, token: string | null | undefined): boolean {
  return !!trip.shareToken && !!token && timingSafeEqualStr(trip.shareToken, token);
}

export function canReadTrip(trip: Trip, user: PublicUser | null, shareParam?: string | null): boolean {
  return canEditTrip(trip, user) || hasValidShareToken(trip, shareParam);
}

/**
 * A viagem como quem só lê (link compartilhado) a recebe: sem o token de compartilhamento, sem a revisão e sem os fatos
 * do viajante (passaporte, saúde…), que são só de quem edita.
 */
export function readerView(trip: Trip): Trip {
  const rest = { ...trip };
  delete rest.shareToken;
  delete rest.review;
  if (rest.profile.facts) {
    const profile = { ...rest.profile };
    delete profile.facts;
    rest.profile = profile;
  }
  return rest;
}
