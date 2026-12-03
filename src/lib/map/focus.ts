import { destinationKind, type Destination, type DestinationKind } from "@/lib/profile";
import type { MapFocus } from "./view";

/** Até onde o globo mergulha: perto numa cidade, longe num país. */
export const FOCUS_ZOOM: Record<DestinationKind, number> = { city: 11.5, region: 7, country: 5 };

export function focusOf(d: Destination): MapFocus {
  return { name: d.name, latitude: d.latitude, longitude: d.longitude, zoom: FOCUS_ZOOM[destinationKind(d)] };
}
