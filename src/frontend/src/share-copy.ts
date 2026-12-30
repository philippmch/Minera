// Round QO: a copy of the open log for somebody outside. "Anonymize" offered statistical noise only: paths cut after eight
// steps, invented cases, no names of columns to tick. What is asked for most is simpler: every name and case number replaced
// by a number that stays the same all through, what points at a person left out, amounts rounded and all times moved by the
// same number of weeks, so that the copy still shows the process as it is. A key that stays at home leads back from
// "Person 12" to who that is. The copy is a log like any other: its CSV and its workbook are written by the same writers.
import { BIRTH_NAME } from "./csv-date-time";
import { looksLikeDate, personNamed } from "./csv-column-guess";
import { csvField, type LogColumnNames } from "./log-csv";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";
import type { Trace, TraceEvent } from "./types";

/** What becomes of a column: stays, a number in place of each value, left out, rounded, or moved with the times. */
export type Treatment = "keep" | "names" | "drop" | "round" | "moved";
export type CopyRole = "case" | "activity" | "time" | "resource" | "event" | "of case";
type CopyKind = "case" | "step" | "time" | "people" | "group" | "many" | "contact" | "number" | "date" | "empty";

export interface CopyColumn {
  /** Tells the columns apart: the role, and the key of the others. */
  id: string;
  role: CopyRole;
  key: string;
  /** As the log names it. */
  name: string;
  kind: CopyKind;
  /** Different values, up to MOST_VALUES. */
  values: number;
  example: string;
  dayFirst: boolean;
}
export interface CopyProfile {
  columns: CopyColumn[];
  /** Of each column with few values, how many cases have each (`COMMON`). */
  casesWith: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** The path of each case by its number, and how many cases take each. */
  pathOf: Int32Array;
  pathCases: readonly number[];
}
export interface CopyPlan {
  treatments: Readonly<Record<string, Treatment>>;
  /** Days all times are moved by, 0 for none. */
  days: number;
  /** Values that fewer than FEW cases have read "other". */
  hideRare: boolean;
  /** Only cases whose path at least FEW cases take. */
  commonPathsOnly: boolean;
}

/** Fewer cases than this and somebody may be found by it. */
export const FEW = 5;
export const OTHER = "other";
const MOST_VALUES = 2_000, FEW_NUMBERS = 20, LONG_TEXT = 40;

const NUMBER = /^[+-]?\d+(?:\.\d+)?$/;
/** Columns that say how to reach somebody, or that hold whatever somebody typed. */
const CONTACT = /e-?mail|phone|telefon|telefono|mobil|handy|(?<![a-z])(?:fax|iban|bic|ssn|url|link|ip|geb|dob)(?![a-z])|address|adresse|direccion|indirizzo|street|stra(?:ss|ß)e|passport|social security|birth|geburt|comment|kommentar|remark|bemerkung|note(?![a-z]*book)|notiz|description|beschreibung|subject|betreff|message|nachricht|free ?text|signature|unterschrift/i;
/** Whom a case is about or comes from. */
const PARTY = /customer|client|kunde|patient|applicant|antragsteller|supplier|vendor|lieferant|creditor|debtor|debitor|kreditor|company|firma|employer|insured|policy ?holder|versicherte|student|citizen|tenant|mieter|caller|requester|requestor|contact|partner|(?:first|last|full|sur|user|vor|nach)[ _-]?name|^name$/i;
const KIND_OF = /group|gruppe|type|typ(?![a-z])|kind|art(?![a-z])|class|klasse|category|kategorie|segment|status|since|seit|satisf|rating|country|land(?![a-z])|region/i;
/** Round RG: what somebody is, not who: "employees role" holds "Sales" and "Warehouse", which read "Person 2" and "Person 4". */
const TRAIT = / (?:role|rolle|level|grade|team|department|dept|abteilung|region|country|site|office|shift)s?$/i, MOST_TRAITS = 40;
const spaced = (name: string) => name.replace(/^case:/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
const looksReachable = (value: string) => /^\S+@\S+\.\w+$/.test(value) || /^https?:\/\//i.test(value) || /^\+\d[\d ()/-]{6,}$/.test(value) || /^[A-Z]{2}\d{2}[ \dA-Z]{11,30}$/.test(value) && /\d{8}/.test(value.replace(/ /g, ""));

const profiled = sharedSlices<CopyProfile>();
/** What the log's columns hold, looked up once for a log. */
export const copyProfileSlices = (traces: readonly Trace[], activityNames: readonly string[], names?: LogColumnNames | null): Slices<CopyProfile> =>
  profiled(traces, [activityNames, names?.case_id, names?.activity, names?.timestamp, names?.resource], () => findProfile(traces, activityNames, names));

function* findProfile(traces: readonly Trace[], activityNames: readonly string[], names?: LogColumnNames | null): Slices<CopyProfile> {
  interface Seen { role: CopyRole; key: string; cases: Map<string, number>; last: Map<string, number> | null; example: string; long: number; texts: number; full: boolean }
  const seen = new Map<string, Seen>();
  const of = (role: CopyRole, key: string): Seen => {
    const id = role === "event" || role === "of case" ? `${role}:${key}` : role;
    let own = seen.get(id);
    if (!own) seen.set(id, own = { role, key, cases: new Map(), last: new Map(), example: "", long: 0, texts: 0, full: false });
    return own;
  };
  const note = (own: Seen, value: string | null | undefined, of: number) => {
    if (!value) return;
    if (!own.example) own.example = value;
    if (own.full) return;
    const last = own.last!.get(value);
    if (last === of) return;
    if (last === undefined) {
      if (own.cases.size === MOST_VALUES) { own.full = true; own.last = null; return; }
      own.texts++;
      if (value.length > LONG_TEXT) own.long++;
    }
    own.last!.set(value, of);
    own.cases.set(value, (own.cases.get(value) ?? 0) + 1);
  };
  const pathOf = new Int32Array(traces.length), pathCases: number[] = [], paths = new Map<string, number>();
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const trace = traces[c], steps: number[] = [];
    for (const [key, value] of Object.entries(trace.attributes ?? {})) note(of("of case", key), value, c);
    for (const event of trace.events) {
      steps.push(event.activity);
      if (event.resource !== undefined) note(of("resource", ""), event.resource, c);
      const own = event.attributes;
      if (own) for (const key in own) note(of("event", key), own[key], c);
    }
    const path = steps.join();
    let number = paths.get(path);
    if (number === undefined) { paths.set(path, number = pathCases.length); pathCases.push(0); }
    pathOf[c] = number;
    pathCases[number]++;
  } });
  const people = new Set(seen.get("resource")?.cases.keys());
  const first = traces.find((trace) => trace.events.length), columns: CopyColumn[] = [
    { id: "case", role: "case", key: "", name: names?.case_id ?? "case_id", kind: "case", values: traces.length, example: first?.case_id ?? "", dayFirst: false },
    { id: "activity", role: "activity", key: "", name: names?.activity ?? "activity", kind: "step", values: activityNames.length, example: activityNames[first?.events[0].activity ?? 0] ?? "", dayFirst: false },
    { id: "time", role: "time", key: "", name: names?.timestamp ?? "timestamp", kind: "time", values: 0, example: first?.events[0].timestamp ?? "", dayFirst: false },
  ];
  const casesWith = new Map<string, ReadonlyMap<string, number>>();
  const ranked = [...seen].sort(([, a], [, b]) => (a.role === "resource" ? 0 : 1) - (b.role === "resource" ? 0 : 1));
  for (const [id, own] of ranked) {
    const values = [...own.cases.keys()], name = own.role === "resource" ? names?.resource ?? "resource" : own.key;
    const kind = own.role === "resource" ? "people" : kindOf(name, values, own.full, own.long / Math.max(1, own.texts), people, traces.length);
    columns.push({ id, role: own.role, key: own.key, name, kind, values: values.length, example: own.example, dayFirst: kind === "date" && dayFirstColumn(values) });
    if (!own.full) casesWith.set(id, own.cases);
  }
  return { columns, casesWith, pathOf, pathCases };
}

function kindOf(name: string, values: readonly string[], full: boolean, long: number, people: ReadonlySet<string>, cases: number): CopyKind {
  const said = spaced(name), few = values.length;
  if (!few) return "empty";
  const share = (test: (value: string) => boolean) => { const some = values.slice(0, 500); return some.filter(test).length / some.length; };
  if (BIRTH_NAME.test(said.toLowerCase()) || share(looksReachable) > 0.5) return "contact";
  if (share((value) => looksLikeDate(value)) > 0.9) return "date";
  if (CONTACT.test(said) && !KIND_OF.test(said) && (full || few > 12) || long > 0.5) return "contact";
  // "Autohaus Kern" repairs the car and is named again as the case's shop: one name, one number.
  if (values.filter((value) => people.has(value)).length * 2 >= few && few > 1 || personNamed(said) && !(TRAIT.test(said) && !full && few <= MOST_TRAITS)) return "people";
  if (PARTY.test(said) && !KIND_OF.test(said)) return share((value) => NUMBER.test(value)) > 0.9 && !/ (?:id|no|nr|number|nummer)$/i.test(said) ? "number" : "many";
  if (share((value) => NUMBER.test(value) && !/^0\d/.test(value)) === 1 && !/(?:^| )(?:id|no|nr|number|nummer|code|zip|plz|postcode)$/i.test(said)) return "number";
  return full || few > 50 && few * 4 > cases ? "many" : "group";
}

/** What can become of a column, the first one proposed. */
export function treatmentsOf(column: CopyColumn): readonly Treatment[] {
  switch (column.kind) {
    case "case": case "people": case "many": return column.role === "case" ? ["names", "keep"] : ["names", "drop", "keep"];
    case "step": return ["keep", "names"];
    case "time": return ["moved", "keep"];
    case "contact": return ["drop", "names", "keep"];
    case "number": return column.values > FEW_NUMBERS ? ["round", "keep", "drop"] : ["keep", "round", "drop"];
    // Kept as it is, a date would tell by how much the times were moved.
    case "date": return ["moved", "drop"];
    case "empty": return ["drop", "keep"];
    default: return ["keep", "names", "drop"];
  }
}
export const proposedPlan = (profile: CopyProfile, days: number): CopyPlan =>
  ({ treatments: Object.fromEntries(profile.columns.map((column) => [column.id, treatmentsOf(column)[0]])), days, hideRare: true, commonPathsOnly: false });
/** Whole weeks, a quarter to two years back: weekdays and hours stay as they are. */
export const drawnDays = (random = Math.random): number => -7 * (13 + Math.floor(random() * 92));

/** What stands before the number: "Person", or the column's own name. */
export function aliasWord(column: CopyColumn): string {
  if (column.kind === "people") return "Person";
  if (column.role === "case") return "Case";
  if (column.role === "activity") return "Step";
  const word = spaced(column.name).replace(/\s+(?:id|no|nr|number|nummer|name|code)$/i, "");
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : "Value";
}

/** A time moved by days: its first ten letters where it is written year first, so that the clock and the zone stay as they are. */
export function movedTime(text: string | null | undefined, days: number, dayFirst = false): string {
  if (!text || !days) return text ?? "";
  const iso = /^(\d{4})-(\d\d)-(\d\d)(?!\d)/.exec(text);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3] + days)).toISOString().slice(0, 10) + text.slice(10);
  const time = parseStartTime(text, dayFirst);
  if (!Number.isFinite(time)) return "";
  const moved = new Date(time + days * 86_400_000).toISOString();
  return /\d:\d\d/.test(text) || !moved.includes("T00:00:00") ? moved.slice(0, 19).replace("T", " ") : moved.slice(0, 10);
}
/** A number told coarsely: 391.78 as 390, 47 as 50, 3.2 as 3. */
export function rounded(text: string | null | undefined): string {
  if (!text) return "";
  const value = Number(text);
  if (!NUMBER.test(text) || !Number.isFinite(value)) return "";
  const size = Math.abs(value), step = size < 10 ? 1 : 10 ** (Math.floor(Math.log10(size)) - (size < 100 ? 0 : 1));
  return String(Math.round(value / step) * step || 0);
}

export interface KeyLine { column: string; before: string; after: string }
export interface SharedCopy { traces: readonly Trace[]; activityNames: readonly string[]; names: LogColumnNames | null; /** What the numbers stand for. */ key: readonly KeyLine[]; cases: number; events: number }

/** The copy: its cases are made when they are read, so that a log of a million events is not held twice. */
export function* sharedCopySlices(traces: readonly Trace[], activityNames: readonly string[], names: LogColumnNames | null | undefined, profile: CopyProfile, plan: CopyPlan): Slices<SharedCopy> {
  const key: KeyLine[] = [], numbers = new Map<string, Map<string, string>>(), counts = new Map<string, number>();
  const does = (column: CopyColumn) => plan.treatments[column.id] ?? treatmentsOf(column)[0];
  const aliases = (column: CopyColumn) => {
    const word = aliasWord(column);
    let known = numbers.get(word);
    if (!known) numbers.set(word, known = new Map());
    return (value: string | null | undefined): string => {
      if (!value) return "";
      let own = known.get(value);
      if (own === undefined) {
        const number = (counts.get(word) ?? 0) + 1;
        counts.set(word, number);
        known.set(value, own = `${word} ${number}`);
        key.push({ column: column.name, before: value, after: own });
      }
      return own;
    };
  };
  const cell = (column: CopyColumn): ((value: string | null | undefined) => string) | null => {
    const what = does(column);
    if (what === "drop") return null;
    if (what === "names") return aliases(column);
    if (what === "round") return rounded;
    if (what === "moved") return (value) => movedTime(value, plan.days, column.dayFirst);
    const rare = plan.hideRare && column.kind === "group" ? profile.casesWith.get(column.id) : undefined;
    return rare ? (value) => !value ? "" : (rare.get(value) ?? 0) < FEW ? OTHER : value : (value) => value ?? "";
  };
  const roles = new Map(profile.columns.filter(({ role }) => role !== "event" && role !== "of case").map((column) => [column.role, cell(column)]));
  const cells = (role: CopyRole) => profile.columns.filter((column) => column.role === role).flatMap((column) => { const write = cell(column); return write ? [[column.key, write] as const] : []; });
  const ofEvent = cells("event"), ofCase = cells("of case"), caseName = roles.get("case")!, who = roles.get("resource");
  const steps = roles.get("activity")!, shownSteps = activityNames.map((name) => steps(name));
  const when = plan.treatments.time === "keep" ? (value: string) => value : (value: string) => movedTime(value, plan.days);
  const written = (values: Trace["attributes"], columns: typeof ofEvent) => {
    const own: Record<string, string | null> = {};
    for (const [name, write] of columns) if (values && name in values) own[name] = write(values[name]) || null;
    return own;
  };
  const copied = (trace: Trace): Trace => ({
    case_id: caseName(trace.case_id),
    ...(ofCase.length ? { attributes: written(trace.attributes, ofCase) } : {}),
    events: trace.events.map((event): TraceEvent => ({
      activity: event.activity, timestamp: when(event.timestamp),
      ...(who && event.resource !== undefined ? { resource: who(event.resource) } : {}),
      ...(event.lifecycle !== undefined ? { lifecycle: event.lifecycle } : {}),
      ...(ofEvent.length ? { attributes: written(event.attributes, ofEvent) } : {}),
    })),
  });
  // Gone through once before anything is written: every name has its number, whichever file is written first, and with or without the rare paths.
  const kept: number[] = [];
  let events = 0;
  yield* inChunks(traces.length, (from, to) => { for (let c = from; c < to; c++) {
    const copy = copied(traces[c]);
    if (plan.commonPathsOnly && profile.pathCases[profile.pathOf[c]] < FEW) continue;
    kept.push(c);
    events += copy.events.length;
  } });
  // People first, then what has a name of its own, the cases last: a list of thousands of cases hid the thirty people.
  const caseColumn = roleName(profile, "case"), last = ({ column }: KeyLine) => column === caseColumn ? 1 : 0;
  const order = new Map([...numbers.keys()].map((word, at) => [word, word === "Person" ? -1 : at]));
  const wordOf = ({ after }: KeyLine) => order.get(after.slice(0, after.lastIndexOf(" "))) ?? 0;
  key.sort((a, b) => last(a) - last(b) || wordOf(a) - wordOf(b));
  if (plan.days && plan.treatments.time !== "keep") key.unshift({ column: roleName(profile, "time"), before: "all times", after: `${Math.abs(plan.days)} days ${plan.days < 0 ? "earlier" : "later"}` });
  return { traces: madeWhenRead(kept.length, (at) => copied(traces[kept[at]])), activityNames: shownSteps, names: names ?? null, key, cases: kept.length, events };
}
const roleName = (profile: CopyProfile, role: CopyRole) => profile.columns.find((column) => column.role === role)?.name ?? role;

/** A list whose items are made as they are asked for; the last one is kept, as it is mostly asked for again. */
function madeWhenRead<T extends object>(length: number, make: (at: number) => T): readonly T[] {
  let last = -1, held: T | null = null;
  const place = (key: string | symbol) => typeof key === "string" && /^\d+$/.test(key) ? Number(key) : -1;
  return new Proxy(new Array<T>(length), {
    get(target, key, self) {
      const at = place(key);
      if (at < 0) return Reflect.get(target, key, self);
      if (at >= length) return undefined;
      if (at !== last) { held = make(at); last = at; }
      return held;
    },
    has: (target, key) => { const at = place(key); return at >= 0 ? at < length : Reflect.has(target, key); },
  });
}

/** One cell as the copy has it, for the table of columns; numbers in place of names are only like those of the file. */
export function shownInCopy(column: CopyColumn, plan: CopyPlan, profile: CopyProfile): string {
  const what = plan.treatments[column.id] ?? treatmentsOf(column)[0];
  if (what === "drop") return "left out";
  if (what === "names") {
    // "customer" and "Autohaus Kern" are two people, also here.
    const word = aliasWord(column), before = new Set(profile.columns.filter((other) => plan.treatments[other.id] === "names" && aliasWord(other) === word).map(({ example }) => example));
    return `${word} ${Math.max(0, [...before].indexOf(column.example)) + 1}`;
  }
  if (what === "round") return rounded(column.example);
  if (what === "moved") return movedTime(column.example, plan.days, column.dayFirst);
  return plan.hideRare && column.kind === "group" && (profile.casesWith.get(column.id)?.get(column.example) ?? FEW) < FEW ? OTHER : column.example;
}

/** Cases whose path fewer than FEW cases take. */
export const rarePathCases = ({ pathCases }: CopyProfile): number => pathCases.reduce((all, cases) => all + (cases < FEW ? cases : 0), 0);

/** Names replaced in one column that can still be read in another, which stays: "Autohaus Kern" of the people in the shops. */
export function stillNamed(profile: CopyProfile, plan: CopyPlan, activityNames: readonly string[]): { name: string; column: string }[] {
  const what = (column: CopyColumn) => plan.treatments[column.id] ?? treatmentsOf(column)[0];
  const names = profile.columns.filter((column) => (column.kind === "people" || column.kind === "many") && what(column) !== "keep")
    .flatMap((column) => [...profile.casesWith.get(column.id)?.keys() ?? []].slice(0, 500)).filter((name) => /\p{L}{3}/u.test(name));
  const people = new Set(names), whole = names.filter((name) => /\p{L}\S*\s+\S*\p{L}{2}/u.test(name));
  const found: { name: string; column: string }[] = [];
  for (const column of profile.columns) {
    if (what(column) !== "keep" || !["group", "people", "many", "contact", "step"].includes(column.kind)) continue;
    const values = column.role === "activity" ? activityNames : [...profile.casesWith.get(column.id)?.keys() ?? []];
    for (const value of values) {
      // A step called "Check" and a robot called "Check" are no name given away; a whole name within a step is.
      const name = column.role !== "activity" && people.has(value) ? value : whole.find((one) => value.includes(one));
      if (name) { found.push({ name, column: column.name }); break; }
    }
  }
  return found;
}

/** The key as a CSV: what stood in the log, and what the copy says. */
export const keyCsv = (key: readonly KeyLine[]): string => ["column,in the log,in the copy", ...key.map(({ column, before, after }) => [column, before, after].map(csvField).join(","))].join("\r\n") + "\r\n";
