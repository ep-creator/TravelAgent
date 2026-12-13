import type { Coord } from "./stage";

const MAX_ROADS = 50;
const roads = new Map<string, Coord[]>();

/** Rotas por estradas já buscadas nesta aba, pela lista de pontos; passando do limite, sai a mais antiga. */
export const roadCache = {
  get: (key: string) => roads.get(key),
  set(key: string, coords: Coord[]) {
    if (roads.size >= MAX_ROADS) {
      const oldest = roads.keys().next().value;
      if (oldest !== undefined) roads.delete(oldest);
    }
    roads.set(key, coords);
  },
};
