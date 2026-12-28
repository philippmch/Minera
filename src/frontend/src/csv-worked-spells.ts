// Round LM-C267: a step worked on in several spells.
//
// Job cards, time clocks and shop floor terminals write a row each time somebody clocks on and off: "Fit-up" from 7:30 to
// 11:45, again after lunch and again the next morning. Each spell was a step, so nearly every step looped to itself (a
// shipyard's 260 jobs had 238 ways through eight steps) and "is done again right away" was told of all of them. How many
// rows go on with a step is said, and one click reads the spells of a step as one: from the first clock-on to the last
// clock-off, the breaks and nights between them kept as its time on hold, which Timing leaves out of the working time.
//
// Round LM-C268: where work goes round the clock the next shift goes on with the step under its own names. 96% of a
// brewery's batches seemed to do a step more than once, "Maischen" above all where it was begun shortly before six. Such
// rows are told from a step done again by somebody else by when it happens: at the few times a day at which shifts change.
//
// Round LM-C272: and what two do side by side. A hotel's suites are cleaned by two at once, each with a row, a cast is poured by a crew: "Cleaning" was
// done more than once by all of the suites. Where nearly every row that comes again for a step is of somebody else at the same time, they are one step.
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

/** Whether a step that one person stopped and another began at these times (ms) was handed over at the end of a shift. */
type Handed = (stopped: number, begun: number) => boolean;

/** Whether a row can go on with the one at `before`: begun after it was stopped, not long after, and no other step of the case begun in between. */
function follows(rows: readonly Spell[], before: number, at: number): boolean {
  const row = rows[at];
  if (row.start < rows[before].end || row.start - rows[before].end > LONGEST_BREAK) return false;
  for (let other = before + 1; other < rows.length && rows[other].end <= row.end; other++) if (rows[other].step !== row.step && rows[other].start >= rows[before].end && rows[other].start <= row.start) return false;
  return true;
}

/** Whether two people were at the step at once, for at least half of the shorter of the two times. */
const sideBySide = (one: Spell, other: Spell): boolean => {
  const shorter = Math.min(one.end - one.start, other.end - other.start);
  return shorter > 0 && one.step === other.step && one.who !== "" && other.who !== "" && one.who !== other.who && Math.min(one.end, other.end) - Math.max(one.start, other.start) >= shorter / 2;
};
/** Round LM-C272: how often a step comes again in a case, and how often that is somebody else beside the one before. */
type Beside = Map<Spell["step"], { again: number; beside: number }>;
function countBeside(rows: readonly Spell[], counts: Beside): void {
  const last = new Map<Spell["step"], Spell>();
  for (const row of rows) {
    const before = last.get(row.step);
    last.set(row.step, row);
    if (!before) continue;
    let own = counts.get(row.step);
    if (!own) counts.set(row.step, own = { again: 0, beside: 0 });
    own.again++;
    if (sideBySide(before, row)) own.beside++;
  }
}
/** The part of a step's further rows that must be so, and how many of them; and of all rows, for it to be said. */
const MOSTLY_BESIDE = 0.7, FEWEST_BESIDE = 20, BESIDE_ROWS = 0.01;
const jointSteps = (counts: Beside): Set<Spell["step"]> => new Set([...counts].filter(([, { again, beside }]) => beside >= FEWEST_BESIDE && beside >= MOSTLY_BESIDE * again).map(([step]) => step));

/**
 * For each row of a case (in the order they ended) the first row of the step it goes on with, or its own place: the same
 * step by the same person, begun after they had stopped, with no other step of the case begun in between. Where one was,
 * they came back to the step, which is its own news. With `handed` also by the next shift's person.
 */
export function goesOnWith(rows: readonly Spell[], handed?: Handed, /** Round LM-C272: the steps that several people do side by side. */ joint?: ReadonlySet<Spell["step"]>, /** Only what is done side by side, no spells. */ alone = false): Int32Array {
  const first = Int32Array.from(rows, (_, at) => at), last = new Map<string, number>(), lastOf = new Map<number | string, number>();
  rows.forEach((row, at) => {
    if (!(row.start <= row.end)) return;
    const key = `${row.step}\u0001${row.who}`, own = last.get(key), before = lastOf.get(row.step);
    last.set(key, at); lastOf.set(row.step, at);
    if (!alone && own !== undefined && follows(rows, own, at)) first[at] = first[own];
    else if (joint?.has(row.step) && before !== undefined && sideBySide(rows[before], row)) first[at] = first[before];
    else if (handed && before !== undefined && rows[before].who && row.who && rows[before].who !== row.who && handed(rows[before].end, row.start) && follows(rows, before, at)) first[at] = first[before];
  });
  return first;
}

/** A day in slots of five minutes; a shift ends and begins within a quarter of an hour of its time. */
const SLOT = 300_000, SLOTS = 288, NEAR = 3;
/** Three shifts, each at one time in summer and at another in winter where the times are in UTC. */
const MOST_CHANGES = 6, OF_CHANGES = 0.05;
/** The part of the steps gone on with by somebody else that must be at such times, and how many it takes to see it. */
const AT_CHANGES = 0.7, SEEN = 20;
const slotOf = (time: number) => Math.floor((((time % 86_400_000) + 86_400_000) % 86_400_000) / SLOT);

/** The slots of the day around the few times at which most of these times lie. */
function changeSlots(times: readonly number[]): Uint8Array {
  const counts = new Uint32Array(SLOTS), taken = new Uint8Array(SLOTS);
  for (const time of times) counts[slotOf(time)]++;
  for (let change = 0; change < MOST_CHANGES; change++) {
    let best = -1, most = 0;
    for (let slot = 0; slot < SLOTS; slot++) {
      let sum = 0;
      for (let by = -NEAR; by <= NEAR; by++) sum += counts[(slot + by + SLOTS) % SLOTS];
      // Of equal ones the middle: an hour sharp has nothing on one side of it.
      if (sum > most || sum === most && best >= 0 && counts[slot] > counts[best]) { best = slot; most = sum; }
    }
    if (best < 0 || most < times.length * OF_CHANGES) break;
    for (let by = -NEAR; by <= NEAR; by++) { const slot = (best + by + SLOTS) % SLOTS; taken[slot] = 1; counts[slot] = 0; }
  }
  return taken;
}

/** From when steps were stopped and gone on with by somebody else: how to tell those handed over, or undefined where they lie anywhere in the day. */
export function shiftChanges(pairs: readonly (readonly [stopped: number, begun: number])[]): Handed | undefined {
  if (pairs.length < SEEN) return undefined;
  const ends = changeSlots(pairs.map(([stopped]) => stopped)), begins = changeSlots(pairs.map(([, begun]) => begun));
  const handed: Handed = (stopped, begun) => ends[slotOf(stopped)] === 1 && begins[slotOf(begun)] === 1;
  return pairs.filter(([stopped, begun]) => handed(stopped, begun)).length >= pairs.length * AT_CHANGES ? handed : undefined;
}

/** The rows of a case that go on with a step somebody else had stopped, at whatever time: [the row, when it was stopped, when gone on with]. */
function byAnother(rows: readonly Spell[]): [at: number, stopped: number, begun: number][] {
  const found: [number, number, number][] = [], alone = goesOnWith(rows);
  goesOnWith(rows, () => true).forEach((first, at) => {
    if (first === at || alone[at] !== at) return;
    let before = at - 1;
    while (rows[before].step !== rows[at].step || !(rows[before].start <= rows[before].end)) before--;
    found.push([at, rows[before].end, rows[at].start]);
  });
  return found;
}

/** `begun`: the column each row's start is in; `handed`: how many of the rows are by another person, of the next shift; `beside`: round LM-C272: how many more are of somebody at the same step at the same time. */
export interface WorkedSpells { again: number; handed: number; beside: number; rows: number; begun: string }
/** The part of the rows that go on with a step, and of the steps where some do: one step that is often tried again is no break in the work. */
const ENOUGH = 0.1, MOST_STEPS = 0.5, OF_STEP = 0.05, OFTEN = 20;
/** The part of the rows that must go on with a step of the shift before: when they were begun already says that they are no steps done again. */
const HANDED = 0.04;
/** Rows of the first cases that say whether the others are looked at: most logs with starts have no such rows. */
const ASKED_FIRST = 20_000;

/** How many rows go on with a step its own person or the shift before had stopped, where that is how the log is written; else null. */
export function* workedSpellSlices(traces: readonly Trace[]): Slices<WorkedSpells | null> {
  const source = findStartSource(traces);
  if (source?.kind !== "column") return null;
  const steps = new Map<number, { rows: number; again: number }>();
  const others: [activity: number, stopped: number, begun: number][] = [];
  const besides: Beside = new Map();
  let rows = 0, again = 0, asked = false, few = false;
  yield* inChunks(traces.length, (from, to) => {
    for (let place = from; place < to && !few; place++) {
      if (!asked && rows >= ASKED_FIRST) { asked = true; few = again < rows * ENOUGH / 2 && others.length < rows * HANDED / 2 && [...besides.values()].reduce((sum, { beside }) => sum + beside, 0) < rows * BESIDE_ROWS / 2; }
      const trace = traces[place], ends = eventTimes(trace), starts = eventStarts(trace, source);
      const spells = trace.events.map(({ activity, resource }, at) => ({ step: activity, who: resource ?? "", start: starts[at], end: ends[at] })), first = goesOnWith(spells);
      countBeside(spells, besides);
      for (const [at, stopped, begun] of byAnother(spells)) others.push([trace.events[at].activity, stopped, begun]);
      trace.events.forEach(({ activity }, at) => {
        let own = steps.get(activity);
        if (!own) steps.set(activity, own = { rows: 0, again: 0 });
        rows++; own.rows++;
        if (first[at] !== at) { again++; own.again++; }
      });
    }
  });
  if (few) return null;
  const changed = shiftChanges(others.map(([, stopped, begun]) => [stopped, begun]));
  let handed = 0;
  if (changed) for (const [activity, stopped, begun] of others) if (changed(stopped, begun)) { handed++; again++; steps.get(activity)!.again++; }
  const joint = [...jointSteps(besides)].reduce<number>((sum, step) => sum + besides.get(step)!.beside, 0), beside = joint >= rows * BESIDE_ROWS ? joint : 0, atOnce = beside ? { again: 0, handed: 0, beside, rows, begun: source.key } : null;
  if (handed >= rows * HANDED) return { again, handed, beside, rows, begun: source.key };
  const often = [...steps.values()].filter((step) => step.rows >= OFTEN);
  if (again < rows * ENOUGH || often.length < 2 || often.filter((step) => step.again >= step.rows * OF_STEP).length < often.length * MOST_STEPS) return atOnce;
  return { again, handed, beside, rows, begun: source.key };
}

const HOURS = /(^|[^a-z])(hours?|hrs?|minutes?|mins?|duration|stunden|std|minuten|dauer|heures?|duree|horas?|minutos|duracion|uren|duur)([^a-z]|$)/, RATE = /(^|[^a-z])(per|pro|par|por|rate|satz|planned|plan|soll|budget|estimated|standard|allowed|quoted|target)([^a-z]|$)|%/;
const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const NUMBER = /^-?\d+(\.\d+)?$/;
const JOIN = "\u0001";
const hours = (ms: number) => String(Math.round(ms / 3_600_000 * 10_000) / 10_000);

/** The table with the spells of each step as one row; `begun` is the column each row's start is in, `apart` the file as picked, to go back to. */
export async function fileWithSpellsTogether(file: File, delimiter: string, roles: StepRoles, begun: string, apart: File, /** Round LM-C272: only what several people did at the same time. */ alone = false): Promise<File> {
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
  const spellsOf = (own: readonly number[]) => own.map((at) => ({ step: rows[at][step].trim(), who: who < 0 ? "" : rows[at][who].trim(), start: starts[at], end: ends[at] }));
  const others: [number, number][] = [], besides: Beside = new Map();
  for (const own of cases.values()) {
    own.sort((a, b) => ends[a] - ends[b] || a - b);
    if (who >= 0) countBeside(spellsOf(own), besides);
    if (who >= 0 && !alone) for (const [, stopped, begunAgain] of byAnother(spellsOf(own))) others.push([stopped, begunAgain]);
  }
  const handed = shiftChanges(others), joint = jointSteps(besides);
  for (const own of cases.values()) goesOnWith(spellsOf(own), handed, joint, alone).forEach((first, place) => { firstOf[own[place]] = own[first]; });
  const inTurn = [...cases.values()].flat(), told = new Set(inTurn), order = [...inTurn, ...rows.flatMap((_, at) => told.has(at) ? [] : [at])];
  for (const at of order) { const own = spells.get(firstOf[at]); if (own) own.push(at); else spells.set(firstOf[at], [at]); }
  const groups = [...spells.values()];
  const gathered = await inSlices((function* () {
    const keyed: string[][] = [];
    for (const [group, own] of groups.entries()) { for (const at of own) keyed.push([...rows[at].slice(0, names.length), String(group)]); if (group % 20_000 === 19_999) yield; }
    return yield* gatheredLineSlices({ name: "spells", names: [...names, JOIN], rows: keyed }, names.length, roleColumns);
  })());
  // A step of two shifts is that of whoever worked on it longest; the others stand beside it.
  const helped = who >= 0 && groups.some((own) => own.some((at) => rows[at][who].trim() !== rows[own[0]][who].trim())), withColumn = `${names[who]} (also)`;
  const place = (column: number) => gathered.names.indexOf(names[column]), worked = names.flatMap((name, index) => !roleColumns.has(index) && HOURS.test(plain(name)) && !RATE.test(plain(name)) && place(index) >= 0 && rows.every((row) => !row[index].trim() || NUMBER.test(row[index].trim())) ? [index] : []);
  gathered.rows.forEach((row, group) => {
    const own = groups[group];
    row[place(from)] = rows[own.reduce((first, at) => starts[at] < starts[first] ? at : first, own[0])][from]; row[place(until)] = rows[own.at(-1)!][until];
    for (const index of worked) { const values = own.map((at) => rows[at][index].trim()).filter(Boolean); if (values.length) row[place(index)] = String(Number(values.reduce((sum, value) => sum + Number(value), 0).toFixed(6))); }
    if (helped) {
      const worked = new Map<string, number>();
      for (const at of own) { const name = rows[at][who].trim(); worked.set(name, (worked.get(name) ?? 0) + (ends[at] - starts[at] || 0)); }
      const [most, ...rest] = [...worked].sort((a, b) => b[1] - a[1]);
      row[place(who)] = most[0]; row.push(rest.map(([name]) => name).filter(Boolean).join(", "));
    }
    if (!alone) {
      // Two at once: the time between is where neither works.
      let until = ends[own[0]], held = 0;
      for (const at of [...own].sort((a, b) => starts[a] - starts[b])) { if (starts[at] > until) held += starts[at] - until; if (!(ends[at] <= until)) until = ends[at]; }
      row.push(Number.isNaN(starts[own[0]]) ? "" : hours(held));
    }
  });
  gathered.names.push(...(helped ? [withColumn] : []), ...(alone ? [] : [HOLD_COLUMN]));
  // How many spells it took only says again how long it took.
  const drop = new Set([JOIN, "spells (count)"].map((name) => gathered.names.lastIndexOf(name))), cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const line = (row: readonly string[]) => row.filter((_, index) => !drop.has(index)).map(cell).join(delimiter), parts = [`${line(gathered.names)}\n`];
  await inSlices((function* () { for (let at = 0; at < gathered.rows.length; at += 5000) { parts.push(`${gathered.rows.slice(at, at + 5000).map(line).join("\n")}\n`); yield; } })());
  const written = new File(parts, file.name, { type: file.type, lastModified: file.lastModified }), sums = worked.map((index) => `“${names[index]}”`);
  keepStepsTogether(written, { apart, text: `${alone ? "What several people did at one step at the same time is read as one" : "The spells of work on one step are read as one"}: ${gathered.rows.length.toLocaleString("en-US")} steps from ${rows.length.toLocaleString("en-US")} rows, each from the first start to the last end${alone ? "" : `, the time between as “${HOLD_COLUMN}”`}.${sums.length ? ` ${sums.join(" and ")} ${sums.length > 1 ? "are" : "is"} added up.` : ""}${helped ? ` Where several people worked on a step, it is that of the one who did most of it, with the others in “${withColumn}”.` : ""}`, back: alone ? "Read each row" : "Read each spell" });
  return written;
}
