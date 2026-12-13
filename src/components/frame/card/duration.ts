/** Duração de um voo ou trecho no cartão: "45 min", "3 h", "9 h 05". Sem o "~" das durações do roteiro. */
export function duration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}
