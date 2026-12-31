// Round LM-C146: whole numbers another one in nearly every case, that say how much all the same.
//
// A leasing company's returns carry the "mileage" of each vehicle, a building office's permits a "Floor area", a bank's
// customers an income. Hardly two are alike, as with the numbers of orders, and the column was listed value by value: that
// from 60,000 kilometres on four in five vehicles cost extra was not found.
import { caseNamed, personNamed, subjectNamed } from "./csv-column-guess";

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
/** What is measured or counted, by its name. */
const MEASURE = /(^|[^a-z])(?:mileage|odometer|kilometrage|kilometraje|chilometraggio|(?:kilo)?met(?:er|re)s?|km|miles|distance|strecke|entfernung|size|area|surface|superficie|oppervlakte|sq(?:m|ft)|m2|length|width|height|depth|population|einwohner|income|einkommen|headcount|employees|mitarbeiterzahl|capacity|inhabitants|views|clicks|followers|downloads|bytes|kwh|mwh|watts?|kw)([^a-z]|$)|(?:kilometerstand|laufleistung|flache|grosse|verbrauch)$/;
/** Whether a column's name says that something is measured: two vehicles with the same mileage are no document entered twice. */
export const measureNamed = (name: string): boolean => MEASURE.test(folded(name.replace(/^\w+:/u, "")));
/** The largest is so many times the middle one, and what is large so many times what is small. */
const SKEWED = 3;

/**
 * Whether the different numbers of a column say how much: by its name, or by how they lie. Numbers given one after the other,
 * or dealt from a range, have their middle one half way to the largest at the least; amounts have many small ones and a
 * few large.
 */
export function readsAsMeasure(name: string, numbers: readonly number[]): boolean {
  const own = name.replace(/^\w+:/u, "");
  if (caseNamed(own) || personNamed(own) || numbers.length < 20) return false;
  if (measureNamed(own)) return true;
  if (subjectNamed(own)) return false;
  const sorted = [...numbers].sort((a, b) => a - b), at = (share: number) => sorted[Math.floor(share * (sorted.length - 1))];
  return sorted[0] >= 0 && at(0.05) > 0 && at(0.99) >= SKEWED * at(0.5) && at(0.95) >= SKEWED * at(0.05);
}

/** Who a case is about, by a number. */
const SOMEBODY = /(^|[^a-z])(?:customer|client|member|account|subscriber|debtor|vendor|supplier|employee|student|kunde|kunden|mitglied|konto|lieferant|cliente|klant)([^a-z]|$)/;
/** So many different numbers are those of people or things; the counts, ages and levels of one are fewer. */
const SO_MANY_NUMBERED = 300;
/** "Order lead time", "Case age (days)", "Orders per customer": of the thing named, but not its number. */
const OF_IT = /(^|[^a-z])(?:age|time|duration|days?|hours?|minutes?|seconds?|weeks?|months?|years?|per|score|points?|level|rate|ratio|total|sum|count|limit|size|alter|dauer|zeit|tage|stunden|minuten|jahre|anzahl|punkte)([^a-z]|$)/;

/** Round LM-C328: also of the forty examiners behind "Proceeding Number". */
/** Round OT: "Zugnummer", "Flight number": which one it is, however many there are; the lines of an order are numbered from 1 on. */
const NUMBER_OF_ONE = /(?:nummer|number|numero)$/, FEWEST_NUMBERED = 10, FROM_ONE_ON = 100;

/**
 * Round OX: "Site" 114 of a trial, a hotel's "agent" 9, "Store no.": where or through whom, however few there are and wherever they begin.
 * In ranges ("Site 110 – 114") the one site that answers four times as slowly was a fifth of its range, and told nowhere.
 * Round OY: a town's districts, police beats, rooms and gates as well.
 */
const NUMBERED_PLACE = /(?:^|[^a-z])(?:site|store|shop|branch|warehouse|depot|plant|clinic|hospital|ward|office|terminal|machine|agent|agency|filiale|standort|werk|lager|maschine|agentur|praxis|klinik|magasin|agence|tienda|sucursal|negozio|station|district|precinct|beat|battalion|sector|region|zone|route|room|gate|berth|bezirk|revier|wache|raum|gebiet)(?:[ _-]?(?:id|no|nr|num|number|nummer|code)\.?)?$/;

/** Round LM-C307: a line's 36 trains, a haulier's tours: fewer than fifty numbers, but of what runs ("Zugnummer of 32,408 or more" were the evening's trains). */
const NUMBER_OF_RUN = /(?:^|[^a-z])(?:zug|train|flug|flight|bus|tram|fahrt|trip|tour|umlauf|kurs|linien?|line|route|vol|vuelo|tren|treno|volo|trein|vlucht)[ _-]?(?:no|nr|num|number|nummer|numero|id|code)\.?$/;

/** Round OY: "Check #", "Flight number": which one of many. That one check number of 900 has fewer deliveries since May says nothing. */
export const numberOfOne = (name: string): boolean => { const own = folded(name.replace(/^\w+:/u, "")).trim(); return NUMBER_OF_ONE.test(own) || /#$/.test(own); };

/** Round OY: "Station area", "Community Area": which one, not how large. */
const NUMBERED_AREA = /(?:^|[^a-z])(?:station|community|service|patrol|sales|response|delivery|planning|council)[ _-]areas?$/;
/** Round OY: "Hour" 08, "Month" 03, and a time as "0830": in their order for all their zeros. */
const IN_ORDER = /(^|[^a-z])(?:hours?|hr|month|week|day|year|time|minutes?|stunde|monat|woche|tag|uhrzeit|heure|mois|hora|mes)([^a-z]|$)/;
/**
 * Round OY: whether whole numbers are written as codes are: all as long, the small ones with zeros in front ("01" to "44"). A fire
 * service's "Station Area" went in ranges, and that station 36 takes nearly three times as long to arrive was told of "27 or more".
 */
export function writtenAsCodes(name: string, texts: readonly string[]): boolean {
  if (texts.length < 2 || IN_ORDER.test(folded(name.replace(/^\w+:/u, "")))) return false;
  const [{ length }] = texts;
  return length > 1 && texts.every((text) => text.length === length && /^\d+$/.test(text)) && texts.some((text) => text[0] === "0" && Number(text) > 0);
}

/** Round LM-C328: what is counted up to 52,911,714,185 is an id, where its name is what it is of: "run", "job", "build", "request". */
const NUMBER_LIKE_ID = /(?:^|[^a-z])(?:run|job|build|pipeline|workflow|request|session|transaction|message|event|order|ticket|record|object|batch|shipment)$/, HUGE = 1e6;
/**
 * Round OP: whether the whole numbers of a column are those of people or things that come back in other cases: a website's
 * "user_id", a hotline's "Customer number". Only numbers different in nearly every case were taken for ids, and "cases with
 * user id under 10,000" were said to take shorter.
 */
export function numbersOfThings(name: string, numbers: readonly number[]): boolean {
  const own = name.replace(/^\w+:/u, "");
  if (numbers.length >= FEWEST_NUMBERED && numberOfOne(own) && !measureNamed(own) && Math.min(...numbers.slice(0, SO_MANY_NUMBERED)) >= FROM_ONE_ON) return true;
  if (numbers.length >= FEWEST_NUMBERED && NUMBER_LIKE_ID.test(folded(own).trim()) && numbers.slice(0, SO_MANY_NUMBERED).every((number) => number >= HUGE && Number.isInteger(number))) return true;
  if (numbers.length > 1 && NUMBERED_PLACE.test(folded(own).trim()) && !measureNamed(own)) return true;
  if (numbers.length > 1 && NUMBER_OF_RUN.test(folded(own).trim()) && Math.min(...numbers.slice(0, SO_MANY_NUMBERED)) >= FROM_ONE_ON) return true;
  if (numbers.length > 1 && NUMBERED_AREA.test(folded(own).trim())) return true;
  if (numbers.length < SO_MANY_NUMBERED || !(caseNamed(own) || personNamed(own) || subjectNamed(own) || SOMEBODY.test(folded(own))) || measureNamed(own) || OF_IT.test(folded(own))) return false;
  const sorted = [...numbers].sort((a, b) => a - b), at = (share: number) => sorted[Math.floor(share * (sorted.length - 1))];
  return sorted[0] >= 0 && at(0.99) < SKEWED * at(0.5);
}
