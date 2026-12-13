/**
 * Clique numa atividade da linha do tempo: aproxima o mapa nela; clicar de novo volta ao dia inteiro.
 * `clicked` é null quando a atividade não tem lugar (tempo livre): o mapa fica como está.
 */
export function nextZoom(current: string | undefined, clicked: string | null): string | undefined {
  if (clicked === null) return current;
  return clicked === current ? undefined : clicked;
}
