// Round LM-C196: a unit beside its number, not in the name of the column.
//
// Exports name their columns "distance_km", "Zahlbetrag EUR", "Weight (kg)" or "Discount %", and the sentences on them read
// "36% of the cases with distance_km of 40 or more" and "Discount % of 10 or more: 100%". The number has the unit now:
// "distance of 40 km or more", "Discount of 10% or more". Only what is shown is written so: filters, tables and what
// one finding is told from another by keep the column's own name.

import type { SheetTable } from "./sheet-export";

const WRITTEN: Readonly<Record<string, string>> = { kwh: "kWh", mwh: "MWh", kw: "kW", km: "km", kg: "kg", cm: "cm", mm: "mm", lbs: "lbs", lb: "lb", pct: "%", percent: "%", prozent: "%", mw: "MW", m2: "m²", m3: "m³", "°c": "°C", "°f": "°F", ml: "ml", mg: "mg", kb: "KB", mb: "MB", gb: "GB", tb: "TB" };
/** Units that are told from words wherever they end a name, and those only in brackets ("Duration (min)") or after an underscore ("length_m"). */
const UNIT = "km|kg|cm|mm|ml|mg|kb|mb|gb|tb|°f|lbs?|kwh|mwh|kw|mw|km/h|mph|m/s|secs?|hrs|m2|m3|°c|k€|k\\$|eur|euros?|usd|gbp|chf|sek|nok|dkk|pln|czk|huf|jpy|cny|inr|aud|cad|nzd|brl|mxn|zar|sgd|hkd|m²|m³|%|pct|percent|prozent|€|£|\\$";
const BRACKETED = `${UNIT}|m|g|t|l|h|hrs?|hours?|mins?|minutes?|sec|seconds?|days?|weeks?|months?|years?|std|stunden|minuten|tagen?|jours?|heures?|tons?|tonnes?|pcs|pieces|stk|stück`;
const CURRENCY = /^(?:eur|usd|gbp|chf|sek|nok|dkk|pln|czk|huf|jpy|cny|inr|aud|cad|nzd|brl|mxn|zar|sgd|hkd)$/iu;
/** Round LM-C319: "Qty NOK" counts the parts that are not OK: "typically 186.5 NOK a case" made kroner of them. */
const COUNTS = /(?:^|[^\p{L}])(?:qty|quantity|pieces|pcs|parts|units|items|count|menge|anzahl|stück|aantal|quantité|cantidad)$/iu, noMoney = (name: string, unit: string | undefined) => unit !== undefined && CURRENCY.test(unit) && COUNTS.test(name.trim());
const NUMBER = "[-−]?\\d[\\d,]*(?:\\.\\d+)?";
/** A name (not the number of "40% of 12 cases"), its unit, and a range of numbers after it. A name is needed: of a column that is called "km" the cases are those "with km of 40 or more". */
const RANGE = new RegExp(`([\\p{L}\\p{N}]+)(?:(?:[ _.-]+(?:in )?|\\b(?=[%€£$]))(${UNIT})|_([mglth])| ?[([](?:in )?(${BRACKETED})[)\\]])( (?:of|in|under|over|up to|(?:not )?(?:at least|at most|between))) (${NUMBER})(?:( – | and )(${NUMBER}))?(?![\\d%])`, "giu");
/** A column's name with its unit at the end. */
const NAMED = new RegExp(`^(.*?[\\p{L}\\p{N}])(?:[ _.-]+(?:in )?(${UNIT})|_([mglth])| ?[([](?:in )?(${BRACKETED})[)\\]])$`, "iu");
/** Round LM-C198: a column's name with underscores where a sentence says one of its values or a range: "Amount_requested of 25,000 or more", "no device_os". Not within quotation marks, where steps and values stand as the log has them. */
const JOINED = /(?<![\p{L}\p{N}_.:/@“"#-])\p{L}[\p{L}\p{N}]*(?:_[\p{L}\p{N}]+)+(?= (?:(?:of|under|over|up to|(?:not )?(?:at least|at most|between)) [€£$]?[-−]?\d|(?:holding |is |is not )?“))/gu, LACKED = /(?<=\bno )\p{L}[\p{L}\p{N}]*(?:_[\p{L}\p{N}]+)+(?![\p{L}\p{N}_])/gu;
/** Round LM-C209: XES' own columns in words: "cases with org:group “Group 1”" are those with Staff group “Group 1” (round LM-C214: a claim's own "group" beside it read alike). Not within quotation marks either. */
const XES_KEYS = /(?<![\p{L}\p{N}_.:/@“"#-])(?:case:)?(?:org:(group|role|resource)|cost:(total))(?![\p{L}\p{N}_:])/gu;
const spaced = (name: string): string => name.replace(/_+/gu, " ");
const NO_NAME = /^(?:\d+|with|and|or|where|have|has|of|in|by|the|their|no|those|for)$/iu;

const beside = (from: string, to: string | undefined, unit: string, between = " – "): string => {
  const range = to === undefined ? from : `${from}${between}${to}`;
  if (/^[€£$]$/u.test(unit)) return to === undefined ? `${unit}${from}` : `${unit}${from}${between}${unit}${to}`;
  const own = WRITTEN[unit.toLowerCase()] ?? (CURRENCY.test(unit) ? unit.toUpperCase() : unit);
  return own === "%" ? to === undefined ? `${from}%` : `${from}%${between}${to}%` : `${range} ${own}`;
};

/** "distance_km of 40 or more" as "distance of 40 km or more", and "Amount_requested of 25,000 or more" as "Amount requested of 25,000 or more"; everything else as it stands. */
export function withUnits(text: string): string {
  const spoken = text.includes("org:") || text.includes("cost:") ? text.replace(XES_KEYS, (_, org: string | undefined) => org === "group" ? "Staff group" : org ? org[0].toUpperCase() + org.slice(1) : "Total cost") : text, said = unitsBeside(spoken);
  return said.includes("_") ? said.replace(JOINED, spaced).replace(LACKED, spaced) : said;
}

function unitsBeside(text: string): string {
  // Most sentences hold no range at all.
  if (!/ (?:of|in|under|over|up to|at least|at most|between) [-−]?\d/u.test(text)) return text;
  return text.replace(RANGE, (all: string, name: string, plain: string | undefined, one: string | undefined, bracketed: string | undefined, how: string, from: string, between: string | undefined, to: string | undefined) => {
    const unit = (plain ?? one ?? bracketed)!, ranged = /between$/iu.test(how);
    if (NO_NAME.test(name) || noMoney(name, unit) || how.trim().toLowerCase() === "in" && to === undefined || ranged && between !== " and ") return all;
    // Of 40 and 3 more of something else.
    if (!ranged && between === " and ") return `${name}${how} ${beside(from, undefined, unit)} and ${to}`;
    return `${name}${how} ${beside(from, to, unit, between)}`;
  });
}

/**
 * Round LM-C197: a column of amounts for a sentence that adds them up: "Weight: 17,508 kg in all", not "Weight_kg: 17,508 in all". Its name
 * without the unit, and what writes a number (as text) with it; as they stand where the name holds none.
 */
export function namedWithUnit(label: string): { name: string; say: (number: string) => string } {
  const [, name, plain, one, bracketed] = NAMED.exec(label) ?? [], unit = plain ?? one ?? bracketed;
  return unit === undefined || NO_NAME.test(name) || noMoney(name, unit) ? { name: spaced(label), say: (number) => number } : { name: spaced(name), say: (number) => number === "–" ? number : beside(number, undefined, unit) };
}

/** Round LM-C202: the unit a column's name ends with, as it is written: "kg" of "Batch size (kg)". */
export function unitOf(label: string): string | undefined {
  const [, name, plain, one, bracketed] = NAMED.exec(label) ?? [], unit = plain ?? one ?? bracketed;
  return unit === undefined || NO_NAME.test(name) || noMoney(name, unit) ? undefined : WRITTEN[unit.toLowerCase()] ?? (CURRENCY.test(unit) ? unit.toUpperCase() : unit);
}

/** Round LM-C197: a sheet of findings written as the page writes them: "distance of 40 km or more" in its cells. */
export const sheetWithUnits = (table: SheetTable): SheetTable => ({ ...table, rows: Array.from(table.rows, (row) => row.map((cell) => typeof cell === "string" ? withUnits(cell) : cell)) });
