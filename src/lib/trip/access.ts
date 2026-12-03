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
