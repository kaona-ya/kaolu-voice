import type { SupportedLang } from "./languages";

const sizeIn = (unit: string, value: number, lang: SupportedLang, digits: number) =>
  new Intl.NumberFormat(lang, { style: "unit", unit, maximumFractionDigits: digits, numberingSystem: "latn" }).format(value);

/** « 12,5 Mo », « 12.5 MB »: the unit as the language writes it. */
export const megabytes = (value: number, lang: SupportedLang) => sizeIn("megabyte", value, lang, 1);
export const gigabytes = (value: number, lang: SupportedLang) => sizeIn("gigabyte", value, lang, 1);
