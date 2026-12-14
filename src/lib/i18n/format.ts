import { intlTag, type Locale } from "./locale";

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: () => T): T {
  let f = cache.get(key);
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f as T;
}

/** Números inteiros com separador de milhar do idioma. */
export const numberFmt = (l: Locale, opts?: Intl.NumberFormatOptions) =>
  cached(`n|${l}|${JSON.stringify(opts ?? {})}`, () => new Intl.NumberFormat(intlTag(l), opts));

/** Notas (4,5 / 4.5): sempre uma casa decimal. */
export const ratingFmt = (l: Locale) => numberFmt(l, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Datas no formato do idioma. */
export const dateFmt = (l: Locale, opts?: Intl.DateTimeFormatOptions) =>
  cached(`d|${l}|${JSON.stringify(opts ?? {})}`, () => new Intl.DateTimeFormat(intlTag(l), opts));

/** Duração: "45 min", "2 h", "9 h 05". O "~" na frente só quando é estimativa: "~2 h". */
export function formatDuration(min: number, { estimate = false }: { estimate?: boolean } = {}): string {
  // arredonda antes de separar as horas: 59,7 min é "1 h", nunca "60 min"
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const text = !h ? `${m} min` : m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
  return estimate ? `~${text}` : text;
}

/** O dia escrito em "2026-12-29" (com ou sem hora depois), à meia-noite UTC: nenhum fuso muda o dia. */
function parseDay(raw: string): Date | undefined {
  const day = raw.trim().match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/)?.[1];
  const at = new Date(`${day}T00:00:00Z`);
  return day && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? at : undefined;
}

const monthOf = (d: Date, l: Locale) => dateFmt(l, { month: "short", timeZone: "UTC" }).format(d).replace(".", "");

function dayText(d: Date, l: Locale, withYear: boolean): string {
  const [day, year] = [d.getUTCDate(), d.getUTCFullYear()];
  if (l === "en") return `${monthOf(d, l)} ${day}${withYear ? `, ${year}` : ""}`;
  return `${day} ${monthOf(d, l)}${withYear ? ` ${year}` : ""}`;
}

/** Fora deste ano e do próximo, "15 jan" não diz qual. */
const needsYear = (d: Date, now: Date) => ![0, 1].includes(d.getUTCFullYear() - now.getUTCFullYear());

/** Uma data como gente fala: "29 dez", "Dec 29"; com o ano quando não é deste nem do próximo. O que não é data: undefined. */
export function formatDate(raw: string, l: Locale, now = new Date()): string | undefined {
  const d = parseDay(raw);
  return d && dayText(d, l, needsYear(d, now));
}

/** Um período como gente fala: "29 dez a 15 jan", "10 a 15 nov", "Dec 29 to Jan 15". Ponta que não é data sai como foi escrita. */
export function formatDateRange(start: string, end: string, l: Locale, now = new Date()): string {
  const to = l === "en" ? "to" : "a";
  const [a, b] = [parseDay(start), parseDay(end)];
  if (!a || !b) return `${formatDate(start, l, now) ?? start} ${to} ${formatDate(end, l, now) ?? end}`;
  const yearAfter = Date.UTC(a.getUTCFullYear() + 1, a.getUTCMonth(), a.getUTCDate());
  const withYear = needsYear(a, now) || needsYear(b, now) || b < a || b.getTime() >= yearAfter;
  if (a.getTime() === b.getTime()) return dayText(a, l, withYear);
  if (a < b && a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) {
    if (l === "en") return `${dayText(a, l, false)} ${to} ${b.getUTCDate()}${withYear ? `, ${b.getUTCFullYear()}` : ""}`;
    return `${a.getUTCDate()} ${to} ${dayText(b, l, withYear)}`;
  }
  return `${dayText(a, l, withYear)} ${to} ${dayText(b, l, withYear)}`;
}
