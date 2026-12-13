import { fold } from "@/lib/text";

/** Lugares onde carro não entra (ou não adianta): a checagem avisa quando a viagem põe carro numa base assim. */

const CAR_FREE = [
  "Zermatt",
  "Wengen",
  "Mürren",
  "Saas-Fee",
  "Braunwald",
  "Venezia",
  "Veneza",
  "Venice",
  "Cinque Terre",
  "Monterosso",
  "Vernazza",
  "Corniglia",
  "Manarola",
  "Riomaggiore",
  "Capri",
  "Hydra",
  "Giethoorn",
].map(fold);

/** O nome da base é uma cidade sem carro? Sem acento nem caixa; aceita "Veneza, Itália" (nome antes da vírgula). */
export function isCarFree(cityName: string): boolean {
  const name = fold(cityName);
  return CAR_FREE.includes(name) || CAR_FREE.includes(name.split(",")[0].trim());
}
