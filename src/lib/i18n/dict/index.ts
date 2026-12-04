import type { Locale } from "../locale";
import { en } from "./en";
import { pt } from "./pt";

/** A forma do dicionário vem do português; o inglês precisa ter exatamente as mesmas chaves. */
export type Dict = typeof pt;

const DICTS: Record<Locale, Dict> = { pt, en };

export const getDict = (l: Locale): Dict => DICTS[l];
