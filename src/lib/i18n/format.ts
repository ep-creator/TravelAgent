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

/** Moeda no formato do idioma. */
export const currencyFmt = (l: Locale, currency: string, opts?: Intl.NumberFormatOptions) =>
  numberFmt(l, { style: "currency", currency, ...opts });

/** Datas no formato do idioma. */
export const dateFmt = (l: Locale, opts?: Intl.DateTimeFormatOptions) =>
  cached(`d|${l}|${JSON.stringify(opts ?? {})}`, () => new Intl.DateTimeFormat(intlTag(l), opts));
