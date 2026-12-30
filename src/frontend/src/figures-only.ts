// Round LM-C309: tables that hold figures and no events.
//
// "Ship Mode, Segment, City, Postal Code, Category, Sales, Quantity, Discount, Profit" without an order or a day, and
// "isig, datetime, glucose" of a sensor: the first opened as cases of postal codes going from "Standard Class" to "Second
// Class", the second was offered with each reading of the sensor as a case. Nothing in them says which rows belong
// together or what was done, and that is what is said now, with nothing picked in its place.
import { amountNamed, caseNamed, looksLikeDate, personNamed, subjectNamed, surelyStep } from "./csv-column-guess";

const NUMBER = /^[-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?$/i, BROKEN = /[.,]\d/;
const ROWS = 20;
/** Round LM-C310: what somebody is, and never what was done: "sex", taken for the step of an outbreak's patients. */
const TRAIT = /^(?:sex|gender|geschlecht|sexe|sexo|sesso|geslacht|kon|age(?: ?group)?|alter|race|ethnicity|blood ?(?:type|group))$/i, YES_NO = /^(?:y|n|yes|no|ja|nein|oui|non|s[ií]|true|false|0|1)$/i;
/** What is said of a list of people with a day each and nothing done: no way through anything. `step`: what was taken for it. */
export function oneDayEachText(names: readonly string[], rows: readonly (readonly string[])[], roles: { caseColumn?: string; activityColumn?: string }): string | null {
  const values = (name: string | undefined) => { const at = names.indexOf(name ?? ""); return at < 0 ? [] : rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); };
  const own = values(roles.caseColumn), step = values(roles.activityColumn);
  if (rows.length < ROWS || own.length < rows.length * 0.95 || new Set(own).size < own.length || !TRAIT.test(roles.activityColumn ?? "") && !(step.length > 0 && step.every((value) => YES_NO.test(value)))) return null;
  return `Each row of this file is somebody or something of its own (“${roles.caseColumn}”) with one time at most, and no column says what was done then (“${roles.activityColumn}” does not). A log needs two steps or more of a case: other date columns, or rows of the same case. If a column does say what happened, choose it below.`;
}

/** What is said of a table whose columns are figures alone; null for any other. `untimed`: it has no column of times. */
export function figuresOnlyText(names: readonly string[], rows: readonly (readonly string[])[], untimed: boolean): string | null {
  if (rows.length < ROWS || names.some((name) => /^Column \d+$/.test(name))) return null;
  const columns = names.map((name, at) => { const filled = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); return { name, filled, distinct: new Set(filled).size }; }).filter(({ filled }) => filled.length > 0);
  const numbers = columns.filter(({ filled }) => filled.filter((value) => NUMBER.test(value)).length >= filled.length * 0.95), dates = columns.filter(({ filled }) => filled.filter(looksLikeDate).length >= filled.length * 0.8);
  // "State" beside "City" and "Country" is where it was, not how it stands.
  const places = names.some((name) => /^(?:city|town|country|postal ?code|zip(?: ?code)?|region)$/i.test(name.trim())), where = (name: string) => places && /^(?:state|province|state ?\/ ?province)$/i.test(name.trim());
  // What names a case comes back; a number of each row's own does not.
  if (columns.some(({ name, filled, distinct }) => distinct > 1 && distinct < filled.length && (caseNamed(name) || subjectNamed(name) || personNamed(name)) || distinct > 1 && surelyStep(name) && !where(name))) return null;
  const listed = (own: readonly { name: string }[]) => `${own.slice(0, 4).map(({ name }) => name).join(", ")}${own.length > 4 ? ", …" : ""}`;
  if (untimed) {
    const amounts = numbers.filter(({ name, filled }) => filled.filter((value) => BROKEN.test(value)).length >= filled.length * 0.3 || amountNamed(name));
    return amounts.length >= 2 ? `This looks like a table of figures (${listed(amounts)}), not like a log of events: no column says when something happened, which rows belong together or what was done. If one does, choose it below.` : null;
  }
  if (dates.length !== 1 || !numbers.some(({ filled }) => filled.some((value) => BROKEN.test(value)))) return null;
  const readings = columns.filter((column) => column !== dates[0]);
  return readings.length > 0 && readings.every((column) => numbers.includes(column)) ? `Beside the time in “${dates[0].name}” this file has readings only (${listed(readings)}): no column says what happened, or to which patient, machine or order. A log needs that; if a column does say so, choose it below.` : null;
}
