// Round LM-C336: records as Dataverse and Dynamics 365 answer for them (OData).
//
//   "_new_incidentid_value@OData.Community.Display.V1.FormattedValue": "CAS-10400-X0R", "_new_incidentid_value": "0b51…",
//   "_new_incidentid_value@Microsoft.Dynamics.CRM.lookuplogicalname": "incident", "new_stage@OData…FormattedValue": "New", "new_stage": 100000001
//
// Each field comes twice, as the system keeps it and as it shows it, under names nobody reads. Opened as they stood, each record
// was a case of its own by its key, its steps were the creation date and the same date once more, and the stage was a number. A
// field is what the system shows here, under its own name; dates and amounts are what it keeps, as those are written for one country.
import { isObject, type Json, type JsonObject } from "./json-records";

const SHOWN = "@OData.Community.Display.V1.FormattedValue";
const LOOKUP = /^_(.+)_value$/;
const NUMBER_SHOWN = /^\D{0,4}[-+(]?\D{0,4}\d[\d.,\s\u00a0\u202f']*\D{0,4}$/u;
/** Fields that carry the mark of a table's maker at least. */
const MARKED = 3;
const GUID = /^\{?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\}?$/i;

/** Records whose fields come with what the system shows for them, as it shows them; the same list where there are none. */
export function shownRecords(items: readonly Json[]): Json[] | null {
  if (!items.slice(0, 200).some((item) => isObject(item) && Object.keys(item).some((key) => key.endsWith(SHOWN)))) return null;
  // Two of one name stay two: a record looked up is told by its name only where each name is one record's.
  const ids = new Map<string, Map<string, string>>(), shared = new Set<string>(), own = new Set<string>(), looked = new Set<string>();
  for (const item of items) if (isObject(item)) for (const [key, value] of Object.entries(item)) {
    if (!key.includes("@")) (LOOKUP.test(key) ? looked : own).add(key);
    const shown = item[key + SHOWN];
    if (typeof value !== "string" || typeof shown !== "string" || !LOOKUP.test(key) || shared.has(key)) continue;
    const held = ids.get(key) ?? new Map<string, string>(), known = held.get(shown);
    if (known === undefined) ids.set(key, held.set(shown, value)); else if (known !== value) shared.add(key);
  }
  // "new_queue", "cr4fe_queue": whoever made the table put their mark before each name of it, which tells a reader nothing.
  const marks = new Map<string, number>(), fields = [...own, ...looked].map((key) => LOOKUP.exec(key)?.[1] ?? key);
  for (const field of fields) { const mark = /^[a-z][a-z\d]{1,7}_(?=[a-z])/.exec(field)?.[0]; if (mark) marks.set(mark, (marks.get(mark) ?? 0) + 1); }
  const [mark, marked] = [...marks].sort((a, b) => b[1] - a[1])[0] ?? ["", 0], prefix = marked >= MARKED ? mark : "\n", taken = new Set(marked >= MARKED ? fields.flatMap((field) => [field, field.replace(/id$/i, "")]) : []);
  const names = new Map<string, string>(), nameOf = (key: string) => {
    const found = names.get(key);
    if (found !== undefined) return found;
    const field = LOOKUP.exec(key)?.[1] ?? key, short = LOOKUP.test(key) ? field.replace(/(?<=[a-z]{3})id$/i, "") : field, name = own.has(short) ? own.has(field) && field !== key ? key : field : short;
    names.set(key, name.startsWith(prefix) && !taken.has(name.slice(prefix.length)) ? name.slice(prefix.length) : name);
    return names.get(key)!;
  };
  return items.map((item) => {
    if (!isObject(item)) return item;
    const record: JsonObject = {};
    for (const [key, value] of Object.entries(item)) {
      if (key.includes("@")) continue;
      const shown = item[key + SHOWN];
      if (typeof shown !== "string" || !shown) { record[nameOf(key)] = value; continue; }
      const kept = typeof value === "number" ? NUMBER_SHOWN.test(shown) : typeof value === "string" && !GUID.test(value);
      record[nameOf(key)] = kept ? value : shown;
      if (shared.has(key)) record[`${nameOf(key)} id`] = value;
    }
    return record;
  });
}

/** The same for a document that holds its records under "value", as OData does, or is a list of them. */
export function shownValues(document: Json): Json {
  if (Array.isArray(document)) return shownRecords(document) ?? document;
  if (!isObject(document) || !Array.isArray(document.value)) return document;
  const value = shownRecords(document.value);
  return value ? { ...document, value } : document;
}
