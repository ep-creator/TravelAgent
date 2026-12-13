/**
 * Estacionamento do hotel, sem dependências: vale no navegador (checks.ts) e no servidor (stays.ts).
 * `onsite` = no local; `nearby` = público a poucos passos; `none` = as comodidades dizem que não tem;
 * ausente = não confirmado.
 */
export type ParkingState = "onsite" | "nearby" | "none";

/** Negação antes ("No parking", "Sem estacionamento", "Não há estacionamento") ou depois ("Parking not available", "Estacionamento não disponível"); com `u` o `\b` não serve para letras acentuadas, então se usa lookaround. */
const PARKING_RE = /parking|estacionamento|garage|garagem|valet/i;
const NO_PARKING_BEFORE = /(?<![\p{L}\p{N}])(no|sem|não há|não tem|não possui|nao ha|nao tem)(?![\p{L}\p{N}])[^,;]*(parking|estacionamento|garage|garagem|valet)/iu;
const NO_PARKING_AFTER = /(parking|estacionamento|garage|garagem|valet)[^,;]*(?<![\p{L}\p{N}])(not (available|offered|included)|unavailable|não (está )?(disponível|incluso|incluído|oferecido)|indisponível)/iu;

const negated = (a: string) => NO_PARKING_BEFORE.test(a) || NO_PARKING_AFTER.test(a);

/** Estacionamento pelas comodidades: "onsite" se alguma cita sem negar; "none" se só há frases como "No parking"; senão não confirmado. */
export function parkingOf(amenities: string[]): "onsite" | "none" | undefined {
  const mentions = amenities.filter((a) => PARKING_RE.test(a));
  if (!mentions.length) return undefined;
  return mentions.some((a) => !negated(a)) ? "onsite" : "none";
}

/** O estado salvo no hotel ou, em hotéis salvos antes do campo existir, o que as comodidades dizem. */
export function parkingStateOf(stay: { parking?: ParkingState; amenities?: string[] }): ParkingState | undefined {
  return stay.parking ?? parkingOf(stay.amenities ?? []);
}

/** `onsite` só com estacionamento no local; `nearby` aceita também o público a poucos passos. Ausente ou "none" nunca cumpre. */
export function satisfiesParking(stay: { parking?: ParkingState }, need: "onsite" | "nearby"): boolean {
  return need === "onsite" ? stay.parking === "onsite" : stay.parking === "onsite" || stay.parking === "nearby";
}
