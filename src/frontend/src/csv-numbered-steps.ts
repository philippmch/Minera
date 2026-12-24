// Round LM-C82: the steps of a case side by side, numbered.
//
// Sheets kept by hand and form exports write a case on one row with "Step 1,
// Date 1, User 1, Step 2, Date 2, User 2, …" (or the same three names over
// and over). Their dates were read as steps called "Date 1" and "Date 2",
// their real names kept as columns. Each numbered group is a row of its own
// here: the step, its date and who did it, beside the columns of the case.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { caseLevelDate, looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";

const STEP_WORD = /(?:^|[^\p{L}])(?:step|status|state|activity|action|event|stage|phase|task|operation|process|milestone|station|department|ward|location|schritt|aktivitat|aktion|ereignis|vorgang|arbeitsgang|arbeitsschritt|prozessschritt|abteilung|etape|paso|estado|actividad|statut|activite|stap|activiteit)s?(?:$|[^\p{L}])/iu;
/** What is said of a step, not which one it is. */
const ABOUT_WORD = /(?:^|[^\p{L}])(?:date|time|datum|zeit|uhrzeit|fecha|hora|heure|start|end|ende|beginn|by|user|von|durch|person|owner|comment|note|notes|kommentar|bemerkung|duration|dauer|id|nr|no|number|code|cost|costs)(?:$|[^\p{L}])/iu;
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");
const words = (name: string) => plain(name).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.\-#]+/g, " ");

export interface NumberedSteps {
  /** The columns of the case, by place. */
  kept: number[];
  /** What each step has ("Step", "Date", "User"): the new column's name and its place in the group. */
  fields: string[];
  /** Each numbered group in order: the place of each of `fields` (-1: this group has none). */
  groups: number[][];
  /** Which of `fields` is the step, and which its dates. */
  step: number;
  dates: number[];
  /** The first group's columns by name, for the note. */
  shown: string[];
}

/** A column's name without its number, and the number: "Step 2 date" is "Step # date" 2. Null for a name with none, or several. */
function numbered(name: string): { stem: string; index: number } | null {
  const found = [...name.matchAll(/\d+/g)];
  if (found.length !== 1 || found[0][0].length > 3) return null;
  return { stem: `${name.slice(0, found[0].index)}#${name.slice(found[0].index + found[0][0].length)}`.trim(), index: Number(found[0][0]) };
}
const withoutNumber = (stem: string) => stem.replace(/[\s_.\-(]*#[\s_.\-)]*/, (gap, at: number, whole: string) => at === 0 || at + gap.length === whole.length ? "" : /_/.test(gap) ? "_" : " ").trim();

/** The numbered steps of a table's columns, or null where it has none. */
export function numberedSteps(names: readonly string[], rows: readonly string[][]): NumberedSteps | null {
  if (names.length < 5 || !rows.length) return null;
  const stems = new Map<string, Map<number, number>>(), times = new Map<string, number>();
  const count = new Map<string, number>();
  for (const name of names) count.set(name.trim().toLowerCase(), (count.get(name.trim().toLowerCase()) ?? 0) + 1);
  names.forEach((raw, place) => {
    const name = raw.trim(), key = name.toLowerCase();
    let found = numbered(name);
    // The same names over and over: a group ends where its first name comes again.
    if (!found && name && count.get(key)! > 1) { times.set(key, (times.get(key) ?? 0) + 1); found = { stem: name, index: times.get(key)! }; }
    if (!found) return;
    const stem = found.stem.toLowerCase(), places = stems.get(stem) ?? new Map<number, number>();
    if (!places.size) stems.set(stem, places);
    places.set(found.index, places.has(found.index) ? -1 : place);
  });
  const groups = [...stems].filter(([, places]) => places.size > 1 && ![...places.values()].includes(-1)).map(([, places]) => {
    const values = [...places.values()].flatMap((place) => rows.map((row) => (row[place] ?? "").trim()).filter(Boolean));
    const first = names[[...places.values()][0]].trim(), stem = numbered(first)?.stem;
    return { places, values, name: stem ? withoutNumber(stem) || first : first, date: values.length > 0 && values.filter(looksLikeDate).length >= values.length * 0.8 };
  });
  const dates = groups.filter((group) => group.date);
  const steps = groups.filter((group) => !group.date && STEP_WORD.test(words(group.name)) && group.values.some((value) => /\p{L}/u.test(value)) && new Set(group.values).size <= Math.max(3, group.values.length * 0.5));
  // "Step 1" before "Step 1 comment".
  const step = steps.find((group) => !ABOUT_WORD.test(words(group.name)));
  if (!step) return null;
  // Round LM-C90: "Step 1, Step 2, Step 3" without a date for each, filled from the first on.
  const all = [...step.places.keys()].sort((a, b) => a - b), stepped = new Set(step.places.values());
  const rowEach = () => names.some((_, at) => !stepped.has(at) && new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)).size === rows.length);
  if (!dates.length && (all.length < 3 || !rowEach() || rows.filter((row) => { const held = all.map((index) => (row[step.places.get(index)!] ?? "").trim() !== ""); return !held.includes(true, held.indexOf(false) + 1 || held.length); }).length < rows.length * 0.9)) return null;
  const indexes = dates.length ? all.filter((index) => dates.some((date) => date.places.has(index))) : all;
  if (indexes.length < 2) return null;
  // Round LM-C148: "id, status, created_at, id, status, created_at" of a query over orders and their history is no order with two steps a
  // row: the order's own status and date come again on each of its rows, where those beside them go on.
  const perCase = (index: number, place: number) => { const own = [step, ...dates].map((group) => group.places.get(index)).filter((at): at is number => at !== undefined); return own.every((at) => at === place || caseLevelDate(rows, place, at)); };
  if (dates.length && names.some((_, place) => indexes.some((index) => perCase(index, place)) && indexes.some((index) => !perCase(index, place)))) return null;
  // Numbered columns that do not go along with the steps ("Address 1", "Address 2" beside seven steps) are the case's.
  const fields = groups.filter((group) => group === step || [...group.places.keys()].every((index) => step.places.has(index)) && group.places.size >= Math.min(indexes.length, Math.max(2, indexes.length * 0.5)));
  const used = new Set(fields.flatMap((group) => [...group.places.values()]));
  const kept = names.map((_, place) => place).filter((place) => !used.has(place)), taken = new Set(kept.map((place) => names[place].trim().toLowerCase()));
  // "Step 1 Name", "Step 1 Start", "Step 1 Owner" are the step, its start and its owner.
  const first = (name: string) => /^[^\s_.\-]+/.exec(name)?.[0].toLowerCase(), shared = fields.length > 1 && fields.every((group) => first(group.name) === first(fields[0].name) && /[\s_.\-]/.test(group.name));
  const named = fields.map((group) => {
    let name = !shared ? group.name : group === step ? /^[^\s_.\-]+/.exec(group.name)![0] : group.name.replace(/^[^\s_.\-]+[\s_.\-]+/, "");
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = n === 2 ? `Step ${group.name}` : `Step ${group.name} ${n}`;
    taken.add(name.toLowerCase());
    return name;
  });
  if (!kept.length) return null;
  const inOrder = [...step.places.keys()].sort((a, b) => a - b);
  return { kept, fields: named, groups: inOrder.map((index) => fields.map((group) => group.places.get(index) ?? -1)), step: fields.indexOf(step), dates: fields.flatMap((group, at) => group.date ? [at] : []),
    shown: fields.map((group) => group.places.get(inOrder[0])).filter((place): place is number => place !== undefined).map((place) => names[place].trim()) };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text with a row for each numbered step that has a name and a date. */
export function withNumberedSteps(text: string, delimiter: string, plan: NumberedSteps): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY), names = csvHeaderNames(records[0] ?? "", delimiter);
  // Steps without dates carry their number: a step taken twice is not a row held twice.
  const counted = !plan.dates.length;
  const lines = [[...plan.kept.map((place) => names[place]), ...plan.fields, ...(counted ? ["Step no"] : [])].map((value) => cell(value, delimiter)).join(delimiter)];
  for (let at = 1; at < records.length; at++) {
    const values = csvHeaderNames(records[at], delimiter), own = plan.kept.map((place) => cell(values[place] ?? "", delimiter)).join(delimiter);
    let count = 0;
    for (const group of plan.groups) {
      const step = group.map((place) => place < 0 ? "" : values[place] ?? "");
      if (!step[plan.step].trim() || plan.dates.length && !plan.dates.some((date) => step[date].trim())) continue;
      lines.push(`${own}${delimiter}${[...step, ...(counted ? [String(++count)] : [])].map((value) => cell(value, delimiter)).join(delimiter)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

const read = new WeakMap<File, { shown: string[]; groups: number; dated: boolean }>();
export function keepNumberedSteps(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }

/** The table with a row for each numbered step, or null for one without them. */
export async function fileWithNumberedSteps(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rows = csvDataRows(sample, truncated, 200), delimiter = delimiterForHeader(file.name, header, rows) ?? ",";
  const plan = numberedSteps(csvHeaderNames(header, delimiter), rows.map((row) => csvHeaderNames(row, delimiter)));
  if (!plan) return null;
  const written = await fileRewrittenInPieces(file, (text) => withNumberedSteps(text, delimiter, plan));
  read.set(written, { shown: plan.shown, groups: plan.groups.length, dated: plan.dates.length > 0 });
  return written;
}

/** What is said of a table read so, or null. */
export function numberedStepsText(file: File | null | undefined): string | null {
  const found = file && read.get(file);
  if (!found) return null;
  const quoted = found.shown.map((name) => `“${name}”`), listed = quoted.length > 1 ? `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}` : quoted[0];
  return `Each row of this file holds up to ${found.groups} steps side by side (the first in ${listed}). Each of them is read as an event of its own, with the other columns of its row; ${found.dated ? "a step without a name or a date makes no event" : "the file says nothing about when each of them happened"}.`;
}
