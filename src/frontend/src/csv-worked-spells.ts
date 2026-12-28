// Round LM-C267: a step worked on in several spells.
//
// Job cards, time clocks and shop floor terminals write a row each time somebody clocks on and off: "Fit-up" from 7:30 to
// 11:45, again after lunch and again the next morning. Each spell was a step, so nearly every step looped to itself (a
// shipyard's 260 jobs had 238 ways through eight steps) and "is done again right away" was told of all of them. How many
// rows go on with a step is said, and one click reads the spells of a step as one: from the first clock-on to the last
// clock-off, the breaks and nights between them kept as its time on hold, which Timing leaves out of the working time.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { eventTimes } from "./attribute-breakdown";
import { gatheredLineSlices } from "./case-lines";
import { forEachPieceOf } from "./csv-date-time";
import { MOST_LINE_BYTES, withPlainDecimals, type StepRoles } from "./csv-step-lines";
import { keepStepsTogether } from "./csv-step-marks";
import { inChunks, inSlices, type Slices } from "./slices";
import { dayFirstColumn, eventStarts, findStartSource, HOLD_COLUMN, parseStartTime } from "./step-durations";
import type { Trace } from "./types";

/** One row of a case, its times in ms. */
interface Spell { step: number | string; who: string; start: number; end: number }

/** Somebody back at a step after longer than this does it again: a long weekend or a few days off are shorter. */
const LONGEST_BREAK = 7 * 86_400_000;

/**
 * For each row of a case (in the order they ended) the first row of the step it goes on with, or its own place: the same
 * step by the same person, begun after they had stopped, with no other step of the case begun in between. Where one was,
 * they came back to the step, which is its own news.
 */
export function goesOnWith(rows: readonly Spell[]): Int32Array {
  const first = Int32Array.from(rows, (_, at) => at), last = new Map<string, number>();
  rows.forEach((row, at) => {
    if (!(row.start <= row.end)) return;
    const key = `${row.step}\u0001${row.who}`, before = last.get(key);
    last.set(key, at);
    if (before === undefined || row.start < rows[before].end || row.start - rows[before].end > LONGEST_BREAK) return;
    for (let other = before + 1; other < rows.length && rows[other].end <= row.end; other++) if (rows[other].step !== row.step && rows[other].start >= rows[before].end && rows[other].start <= row.start) return;
    first[at] = first[before];
  });
  return first;
}

/** `begun`: the column each row's start is in. */
export interface WorkedSpells { again: number; rows: number; begun: string }
/** The part of the rows that go on with a step, and of the steps where some do: one step that is often tried again is no break in the work. */
const ENOUGH = 0.1, MOST_STEPS = 0.5, OF_STEP = 0.05, OFTEN = 20;
/** Rows of the first cases that say whether the others are looked at: most logs with starts have no such rows. */
const ASKED_FIRST = 20_000;

/** How many rows go on with a step its own person had stopped, where that is how the log is written; else null. */
export function* workedSpellSlices(traces: readonly Trace[]): Slices<WorkedSpells | null> {
  const source = findStartSource(traces);
  if (source?.kind !== "column") return null;
  const steps = new Map<number, { rows: number; again: number }>();
  let rows = 0, again = 0, asked = false, few = false;
  yield* inChunks(traces.length, (from, to) => {
    for (let place = from; place < to && !few; place++) {
      if (!asked && rows >= ASKED_FIRST) { asked = true; few = again < rows * ENOUGH / 2; }
      const trace = traces[place], ends = eventTimes(trace), starts = eventStarts(trace, source);
      const first = goesOnWith(trace.events.map(({ activity, resource }, at) => ({ step: activity, who: resource ?? "", start: starts[at], end: ends[at] })));
      trace.events.forEach(({ activity }, at) => {
        let own = steps.get(activity);
        if (!own) steps.set(activity, own = { rows: 0, again: 0 });
        rows++; own.rows++;
        if (first[at] !== at) { again++; own.again++; }
      });
    }
  });
  const often = [...steps.values()].filter((step) => step.rows >= OFTEN);
  if (few || again < rows * ENOUGH || often.length < 2 || often.filter((step) => step.again >= step.rows * OF_STEP).length < often.length * MOST_STEPS) return null;
  return { again, rows, begun: source.key };
}

const HOURS = /(^|[^a-z])(hours?|hrs?|minutes?|mins?|duration|stunden|std|minuten|dauer|heures?|duree|horas?|minutos|duracion|uren|duur)([^a-z]|$)/, RATE = /(^|[^a-z])(per|pro|par|por|rate|satz|planned|plan|soll|budget|estimated|standard|allowed|quoted|target)([^a-z]|$)|%/;
const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const NUMBER = /^-?\d+(\.\d+)?$/;
const JOIN = "\u0001";
const hours = (ms: number) => String(Math.round(ms / 3_600_000 * 10_000) / 10_000);

/** The table with the spells of each step as one row; `begun` is the column each row's start is in, `apart` the file as picked, to go back to. */
export async function fileWithSpellsTogether(file: File, delimiter: string, roles: StepRoles, begun: string, apart: File): Promise<File> {
  if (file.size > MOST_LINE_BYTES) return file;
  const rows: string[][] = [];
  let names: string[] = [];
  await forEachPieceOf(file, (text) => {
    const [header, ...records] = csvRecords(text, false, Number.POSITIVE_INFINITY);
    names = csvHeaderNames(header, delimiter);
    for (const record of records) rows.push(csvHeaderNames(record, delimiter));
  });
  const [id, step, until, from] = [roles.caseColumn, roles.activityColumn, roles.timestampColumn, begun].map((name) => name ? names.indexOf(name) : -1), who = roles.resourceColumn ? names.indexOf(roles.resourceColumn) : -1;
  if ([id, step, until, from].some((index) => index < 0)) return file;
  const roleColumns = new Set([id, step, until, from, who].filter((index) => index >= 0));
  withPlainDecimals(rows, names.length, roleColumns);
  const timesOf = (column: number) => { const dayFirst = dayFirstColumn(rows.slice(0, 5000).map((row) => row[column] ?? "")); return Float64Array.from(rows, (row) => parseStartTime(row[column] ?? "", dayFirst)); };
  const starts = timesOf(from), ends = timesOf(until), cases = new Map<string, number[]>();
  rows.forEach((row, at) => {
    while (row.length < names.length) row.push("");
    const own = (row[id] ?? "").trim();
    if (!own || Number.isNaN(ends[at])) return;
    const list = cases.get(own);
    if (list) list.push(at); else cases.set(own, [at]);
  });
  // The rows of each step, by its first; a row without a case or a time stays one of its own.
  const spells = new Map<number, number[]>(), firstOf = Int32Array.from(rows, (_, at) => at);
  for (const own of cases.values()) {
    own.sort((a, b) => ends[a] - ends[b] || a - b);
    goesOnWith(own.map((at) => ({ step: rows[at][step].trim(), who: who < 0 ? "" : rows[at][who].trim(), start: starts[at], end: ends[at] }))).forEach((first, place) => { firstOf[own[place]] = own[first]; });
  }
  const inTurn = [...cases.values()].flat(), told = new Set(inTurn), order = [...inTurn, ...rows.flatMap((_, at) => told.has(at) ? [] : [at])];
  for (const at of order) { const own = spells.get(firstOf[at]); if (own) own.push(at); else spells.set(firstOf[at], [at]); }
  const groups = [...spells.values()];
  const gathered = await inSlices((function* () {
    const keyed: string[][] = [];
    for (const [group, own] of groups.entries()) { for (const at of own) keyed.push([...rows[at].slice(0, names.length), String(group)]); if (group % 20_000 === 19_999) yield; }
    return yield* gatheredLineSlices({ name: "spells", names: [...names, JOIN], rows: keyed }, names.length, roleColumns);
  })());
  const place = (column: number) => gathered.names.indexOf(names[column]), worked = names.flatMap((name, index) => !roleColumns.has(index) && HOURS.test(plain(name)) && !RATE.test(plain(name)) && place(index) >= 0 && rows.every((row) => !row[index].trim() || NUMBER.test(row[index].trim())) ? [index] : []);
  gathered.rows.forEach((row, group) => {
    const own = groups[group];
    row[place(from)] = rows[own[0]][from]; row[place(until)] = rows[own.at(-1)!][until];
    for (const index of worked) { const values = own.map((at) => rows[at][index].trim()).filter(Boolean); if (values.length) row[place(index)] = String(Number(values.reduce((sum, value) => sum + Number(value), 0).toFixed(6))); }
    row.push(Number.isNaN(starts[own[0]]) ? "" : hours(own.slice(1).reduce((sum, at, before) => sum + starts[at] - ends[own[before]], 0)));
  });
  gathered.names.push(HOLD_COLUMN);
  // How many spells it took only says again how long it took.
  const drop = new Set([JOIN, "spells (count)"].map((name) => gathered.names.lastIndexOf(name))), cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (row: readonly string[]) => row.filter((_, index) => !drop.has(index)).map(cell).join(delimiter), parts = [`${line(gathered.names)}\n`];
  await inSlices((function* () { for (let at = 0; at < gathered.rows.length; at += 5000) { parts.push(`${gathered.rows.slice(at, at + 5000).map(line).join("\n")}\n`); yield; } })());
  const written = new File(parts, file.name, { type: file.type, lastModified: file.lastModified }), sums = worked.map((index) => `“${names[index]}”`);
  keepStepsTogether(written, { apart, text: `The spells of work on one step are read as one: ${gathered.rows.length.toLocaleString("en-US")} steps from ${rows.length.toLocaleString("en-US")} rows, each from the first start to the last end, the time between as “${HOLD_COLUMN}”.${sums.length ? ` ${sums.join(" and ")} ${sums.length > 1 ? "are" : "is"} added up.` : ""}`, back: "Read each spell" });
  return written;
}
