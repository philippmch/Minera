// Round LM-C116: columns whose values are times under another name.
//
// "Since Mar 2025 cases with intake “Autumn” make up 100% of all, none before" is true of every log with an intake, a term
// or a fiscal year, and says nothing: the value is the period. Such a column is told of nowhere among what changed, as a
// column of dates is not. A system or a plant that took over from another ("ERP: R/3, then S/4") is news and stays.
import { saysNothing, type AttributeBreakdown } from "./attribute-breakdown";

const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const NAMED = /(^|[^a-z])(intake|term|semester|trimester|season|saison|cohort|kohorte|jahrgang|vintage|quarter|quartal|trimestre|year|jahr|annee|ano|anno|jaar|fy|(?:geschafts|fiskal|wirtschafts|schul|studien)jahr|month|monat|mois|mes|mese|maand|week|woche|semaine|semana|kw|sprint|wave|period|periode|periodo|buchungsmonat|school[ _]?year|academic[ _]?year)([^a-z]|$)/;
const MONTH = "jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch)?|marz|apr(?:il)?|may|mai|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?";
const YEAR = "(?:19|20)?\\d\\d(?:\\s?[/–-]\\s?(?:19|20)?\\d\\d)?";
/** "2024/25", "FY25", "Q3 2025", "2025-Q3", "WS 24/25", "Autumn 2025", "Mar 2025", "2025-03", "KW 12/2025", "Sprint 14". */
const VALUE = new RegExp(`^(?:(?:19|20)\\d\\d(?:\\s?[/–-]\\s?(?:(?:19|20)?\\d\\d|[qh][1-4]|w\\d\\d))?|(?:fy|gj)\\s?${YEAR}|[qh][1-4](?:[\\s/-]*${YEAR})?|(?:(?:ws|ss|wise|sose|wintersemester|sommersemester|spring|summer|autumn|fall|winter|fruhjahr|sommer|herbst|${MONTH})[\\s/-]*(?:${YEAR})?)|(?:kw|week|cw|sprint|wave|term|semester|cohort|period)\\s?\\d{1,3}(?:[\\s/-]*${YEAR})?)$`);

const YEARS = "(?:19|20)\\d\\d", ONE_PERIOD = new RegExp(`^(?:${YEARS}[\\s/.-]?(?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])[/.-]${YEARS}|${YEARS}[\\s/-]*(?:[qh][1-4]|w\\d\\d)|(?:[qh][1-4]|(?:kw|week|cw|w)\\s?\\d\\d?|(?:${MONTH})\\.?)[\\s,/-]*(?:${YEARS}|\\d\\d))$`);
/**
 * Round LM-C296: whether all of a column's values are one month, quarter or week of one year: "MonthYear" says the row's date once more, and
 * "Cases with MonthYear “November 2025” take 7 days, the others 11" is only that those begun last are the quick ones so far.
 */
export const namesMonths = ({ values }: { values: readonly { value: string }[] }): boolean => { const own = values.map(({ value }) => folded(value)).filter((value) => value && !saysNothing(value)); return own.length > 1 && own.every((value) => ONE_PERIOD.test(value)); };

/** Whether a column says when a case was rather than what it was: by its name and few values, or by all of its values. */
export function namesPeriods({ key, values, dates }: Pick<AttributeBreakdown, "key" | "values" | "dates">): boolean {
  if (dates) return true;
  const own = values.map(({ value }) => folded(value)).filter(Boolean), periods = own.filter((value) => VALUE.test(value)).length;
  return own.length > 1 && (periods === own.length || periods >= own.length / 2 && NAMED.test(folded(key.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2"))));
}
