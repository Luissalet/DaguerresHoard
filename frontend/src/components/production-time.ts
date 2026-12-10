import { dict, type Dict } from "../i18n";

const seconds = {
  es: new Intl.NumberFormat("es"),
  en: new Intl.NumberFormat("en"),
};

export function formatProductionTime(milliseconds: number, t: Dict) {
  return seconds[t === dict.es ? "es" : "en"].format(milliseconds / 1000) + " s";
}
