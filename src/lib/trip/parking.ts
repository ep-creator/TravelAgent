/** `onsite` só com estacionamento no local; `nearby` aceita também o público a poucos passos. Ausente = não confirmado. Sem dependências: vale no navegador. */
export function satisfiesParking(stay: { parking?: "onsite" | "nearby" }, need: "onsite" | "nearby"): boolean {
  return need === "onsite" ? stay.parking === "onsite" : stay.parking === "onsite" || stay.parking === "nearby";
}
