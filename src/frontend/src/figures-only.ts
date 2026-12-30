// Round LM-C309: tables that hold figures and no events.
//
// "Ship Mode, Segment, City, Postal Code, Category, Sales, Quantity, Discount, Profit" without an order or a day, and
// "isig, datetime, glucose" of a sensor: the first opened as cases of postal codes going from "Standard Class" to "Second
// Class", the second was offered with each reading of the sensor as a case. Nothing in them says which rows belong
// together or what was done, and that is what is said now, with nothing picked in its place.
import { amountNamed, caseNamed, looksLikeDate, personNamed, subjectNamed, surelyStep } from "./csv-column-guess";

const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
const NUMBER = /^[-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?$/i, BROKEN = /[.,]\d/;
const ROWS = 20;
/** Columns of whole numbers beside a day of its own on each row that are counts. */
const COUNTS = 5;
/** Round LM-C310: what somebody is, and never what was done: "sex", taken for the step of an outbreak's patients. */
const TRAIT = /^(?:sex|gender|geschlecht|sexe|sexo|sesso|geslacht|kon|age(?: ?group)?|alter|species|breed|spezies|rasse|espece|especie|race|ethnic(?:ity)?|blood ?(?:type|group))$/i, YES_NO = /^(?:y|n|yes|no|ja|nein|oui|non|s[ií]|true|false|0|1)$/i;
/** What is said of a list of people with a day each and nothing done: no way through anything. `step`: what was taken for it. */
export function oneDayEachText(names: readonly string[], rows: readonly (readonly string[])[], roles: { caseColumn?: string; activityColumn?: string }): string | null {
  const values = (name: string | undefined) => { const at = names.indexOf(name ?? ""); return at < 0 ? [] : rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); };
  const own = values(roles.caseColumn), step = values(roles.activityColumn);
  if (rows.length < ROWS || own.length < rows.length * 0.95 || new Set(own).size < own.length * (TRAIT.test(roles.activityColumn ?? "") ? 0.97 : 1) || !TRAIT.test(roles.activityColumn ?? "") && !(step.length > 0 && step.every((value) => YES_NO.test(value)))) return null;
  return `Each row of this file is somebody or something of its own (“${roles.caseColumn}”) with one time at most, and no column says what was done then (“${roles.activityColumn}” does not). A log needs two steps or more of a case: other date columns, or rows of the same case. If a column does say what happened, choose it below.`;
}

/** Round LM-C311: where something was, when, or of which kind: what many things of a list have in common, and none of them is. */
const SHARED = /^(?:(?:police ?|city ?)?(?:neighbou?rhood|borough|precinct|district|ward)|city|town|county|country|nation|state|province|region|zip(?: ?code)?|post(?:al)? ?code|year|month|week|weekday|day ?of ?week|quarter|season|a?type|category|kind|species|stadtteil|bezirk|ort|plz|land|bundesland|jahr|monat|art|typ|kategorie|quartier|ville|pays|annee|mois|barrio|ciudad|pais|ano|mes)$/;
/** Of these, what kind of thing it was, which has no steps whatever stands beside it ("atype" of a plane beside "phase_of_flt"). */
const A_KIND = /^(?:a?type|category|kind|species|art|typ|kategorie)$/;
/** Cases of several rows there must be to tell that each has one moment, and the part of them that has. */
const BASKETS = 10, AT_ONCE = 0.98;
/**
 * Round LM-C311: a list of things that happened once each ("Police stops" by their neighbourhood, collisions by the type of the aircraft): the
 * neighbourhood was the case, and one stop led to the next. And the lines of a shop's orders, all of one order at one second: what was bought
 * together, which "went" from one pizza to another. `times`: when each row was, as it stands in the file.
 */
export function noWayText(names: readonly string[], rows: readonly (readonly string[])[], roles: { caseColumn?: string; activityColumn?: string }, times: readonly string[]): string | null {
  const caseAt = names.indexOf(roles.caseColumn ?? ""), step = roles.activityColumn ?? "";
  // Round LM-C312: whatever the case is: students of three courses who went from "f" to "m".
  if (rows.length >= ROWS && caseAt >= 0 && TRAIT.test(step.trim())) return `No column of this file says what was done: “${step}” is what somebody is. A log needs the steps of a case, each with its time: a column that names them, or several date columns. If there is one, choose it below.`;
  if (rows.length < ROWS || caseAt < 0 || surelyStep(step) && !A_KIND.test(plain(names[caseAt])) || times.filter(Boolean).length < rows.length * 0.9) return null;
  if (SHARED.test(plain(names[caseAt]))) return `Each row of this file seems to be something of its own that happened once. “${names[caseAt]}” is what many of them have in common, not something they are steps of. A log needs two steps or more of a case: a column that comes back on the rows of one order, patient or machine, or several date columns. If there is one, choose it below.`;
  const of = new Map<string, Set<string>>(), count = new Map<string, number>();
  rows.forEach((row, at) => { const id = (row[caseAt] ?? "").trim(); if (!id || !times[at]) return; const own = of.get(id); if (own) own.add(times[at]); else of.set(id, new Set([times[at]])); count.set(id, (count.get(id) ?? 0) + 1); });
  const several = [...of].filter(([id]) => count.get(id)! > 1);
  // Days alone say no more than that it was on one day.
  if (several.length < BASKETS || several.filter(([, own]) => own.size === 1).length < several.length * AT_ONCE || times.filter((time) => /\d:\d\d/.test(time) && !/(?:^|[ T])0?0:00(?::00(?:\.0+)?)?Z?$/.test(time)).length < rows.length * 0.9) return null;
  return `All rows of a “${names[caseAt]}” have one and the same time, so this file says what belongs together (“${step}”), not what happened one after another. A log needs steps at different times. A customer whose orders come back over time would do as the case; if a column names one, choose it below.`;
}

/** "NumberofLocations" is no number of anything. */
const HOW_MANY = /^(?:number|no\.?|num|count|anzahl|nombre) ?_?of/i;
/**
 * Round LM-C312: a list without any date, as a city's restaurants with the year of their inspection: it could not be opened and nothing said why.
 * Null where a column is called for a case or a step, whose rows may well stand in the order things happened.
 */
export function neverSaysWhenText(names: readonly string[], rows: readonly (readonly string[])[], roles: { caseColumn?: string; activityColumn?: string }, untimed: boolean): string | null {
  if (!untimed || rows.length < ROWS || names.some((name) => /^Column \d+$/.test(name)) || names.some((name) => caseNamed(name) && !HOW_MANY.test(name) || surelyStep(name)) || subjectNamed(roles.caseColumn ?? "")) return null;
  return "No column of this file has a date or a time, so it does not say in which order anything happened. A log needs the steps of a case, each with its time. If the rows stand in the order things happened, choose the case and the step below, and “none: the steps are in the order of the rows” as the timestamp.";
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
  if (dates.length !== 1) return null;
  const readings = columns.filter((column) => column !== dates[0]);
  // Round LM-C312: or how many of each there were on each day ("nyc_311", "dep", "fema" of a list of calls by day).
  if (!numbers.some(({ filled }) => filled.some((value) => BROKEN.test(value))) && !(dates[0].distinct === rows.length && readings.length >= COUNTS)) return null;
  return readings.length > 0 && readings.every((column) => numbers.includes(column)) ? `Beside the time in “${dates[0].name}” this file has readings only (${listed(readings)}): no column says what happened, or to which patient, machine or order. A log needs that; if a column does say so, choose it below.` : null;
}
