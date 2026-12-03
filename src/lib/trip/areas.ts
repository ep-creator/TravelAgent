import type { DestinationKind } from "@/lib/profile";

/** Distância máxima das áreas ao ponto do destino: num país, as cidades ficam longe do centro. */
export const AREA_MAX_KM: Record<DestinationKind, number> = { city: 25, region: 800, country: 5000 };
