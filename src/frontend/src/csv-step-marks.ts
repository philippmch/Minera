// Round LM-C78: words that say whether a row is the start or the end of a step.
//
// Tools write a step as two rows, "started" and "completed", "Begin" and
// "End", "Beginn" and "Ende"; the log's readers (the server's and Timing's)
// know "start" and "complete". Such a log opened with every step counted
// twice, no step durations, and an offer to name the steps by "status". The
// words are now written as "start" and "complete" when the log opens. Where
// they are part of the step's name ("Assess credit started", "Assess credit
// completed"), the steps can be read together in one click.

import { csvHeaderLine, csvHeaderNames } from "./app-logic";
import { CellRows, csvCell as cell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, fileWithReadableTimes, forEachPieceOf } from "./csv-date-time";
import { inChunks, inSlices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";

export type StepMark = "start" | "complete";

const START_WORDS = ["start", "started", "starting", "begin", "began", "begun", "beginning", "beginn", "begonnen", "gestartet", "angefangen", "anfang", "début", "debut", "commencé", "commence", "démarré", "demarre", "démarrage",
  "inicio", "início", "iniciado", "iniciada", "comienzo", "inizio", "iniziato", "avviato", "gestart", "rozpoczęto", "rozpoczęcie", "startad", "startet"];
const END_WORDS = ["complete", "completed", "completion", "succeeded", "end", "ended", "ending", "finish", "finished", "stop", "stopped", "done", "ende", "beendet", "abgeschlossen", "fertig", "fertiggestellt", "fin", "terminé", "termine", "terminée", "achevé",
  "finalizado", "finalizada", "terminado", "terminada", "completado", "fim", "concluído", "concluido", "concluída", "fine", "completato", "terminato", "finito", "einde", "voltooid", "afgerond", "beëindigd", "koniec", "zakończono", "zakończenie", "slut", "avslutad", "afsluttet"];
const MARKS = new Map<string, StepMark>([...START_WORDS.map((word) => [word, "start"] as const), ...END_WORDS.map((word) => [word, "complete"] as const)]);

/**
 * Round LM-C302: what a factory's control system writes ("TrackIn" and "TrackOut" of a lot at a machine, "MOVE_IN", "Op Start"): the lots of a chip
 * maker opened with these two as their only steps, and the twelve things done to each were nowhere.
 */
const PLANT_MARKS = new Map<string, StepMark>([...["track", "move", "step", "op", "operation", "process", "job", "lot"].flatMap((word) => [[`${word}in`, "start"], [`${word}out`, "complete"], [`${word}start`, "start"], [`${word}end`, "complete"], [`${word}complete`, "complete"]] as [string, StepMark][])]);
/** What a word says of its row, or null: "Started" is the start of a step, "END" its end. */
export const stepMark = (value: string): StepMark | null => { const word = value.trim().toLocaleLowerCase("en"); return MARKS.get(word) ?? PLANT_MARKS.get(word.replace(/[\s_-]+/g, "")) ?? null; };

/**
 * Round LM-C378: that something came to a place and left it, as a tracker writes of a container and a gate of a lorry ("ENTER", "EXIT" beside the
 * "Geofence"). Only read where a column of places stands beside them: "Enter details" is a step, and so is "Departed".
 */
const PLACE_MARKS = new Map<string, StepMark>([...["enter", "entered", "entry", "entrance", "arrive", "arrived", "arrival", "in", "gate in", "check in", "inside", "ankunft", "einfahrt", "eingang", "entree", "arrivee", "entrada", "llegada"].map((word) => [word, "start"] as const),
  ...["exit", "exited", "leave", "left", "departed", "departure", "out", "gate out", "check out", "outside", "abfahrt", "ausfahrt", "ausgang", "sortie", "depart", "salida", "saida"].map((word) => [word, "complete"] as const)]);
export const placeMark = (value: string): StepMark | null => PLACE_MARKS.get(value.trim().toLocaleLowerCase("en").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s_-]+/g, " ").replace(/^(?:geofence|zone|site|geo) /, "").replace(/ (?:geofence|zone|site)$/, "")) ?? null;
/** What the place is called that is entered and left. */
const PLACE_NAME = /(^|[^a-z])(?:geo ?fence|geo ?zone|zone|place|location|site|station|area|gate|terminal|stop|checkpoint|facility|yard|room|ward|bay|dock|waypoint|landmark|poi|depot|ort|standort|bereich|haltestelle|lieu|lugar|zona)(?: ?(?:name|title|label))?$/;
/** How many kinds of places there are at most, and the share of the ways out that must have their way in. */
const MOST_PLACES = 80, PLACES_PAIRED = 0.6;

/** The column of the places a case enters and leaves, where the step picked says only that it did; null for any other table. */
export function placeEntered(names: readonly string[], rows: readonly string[][], caseColumn: string | undefined, step: string | undefined): string | null {
  const id = names.indexOf(caseColumn ?? ""), at = names.indexOf(step ?? "");
  if (id < 0 || at < 0 || rows.length < 10) return null;
  const words = new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)), marks = new Set([...words].map(placeMark));
  if (words.size !== 2 || marks.size !== 2 || marks.has(null)) return null;
  for (const [place, name] of names.entries()) {
    if (place === id || place === at || !PLACE_NAME.test(name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/[_-]+/g, " ").trim())) continue;
    const held = rows.map((row) => (row[place] ?? "").trim()).filter(Boolean), kinds = new Set(held).size;
    if (held.length < rows.length * 0.95 || kinds < 2 || kinds > Math.min(MOST_PLACES, rows.length / 3)) continue;
    const seen = rows.map((row) => ({ id: row[id] ?? "", step: row[place] ?? "", mark: placeMark(row[at] ?? "")! })).filter(({ mark }) => mark !== null);
    if (paired(seen) >= PLACES_PAIRED) return name;
  }
  return null;
}

/** Rows of one step of a case that are its start, each followed by its end, among those with one or the other (0 to 1). */
function paired(rows: readonly { id: string; step: string; mark: StepMark }[]): number {
  const open = new Map<string, number>();
  let pairs = 0, ends = 0;
  // An export may list the latest row first: whichever of the two comes first is held for the other.
  for (const { id, step, mark } of rows) {
    const key = `${id}\u0000${step}`, held = open.get(key) ?? 0, one = mark === "start" ? 1 : -1;
    if (mark === "complete") ends++;
    if (held && Math.sign(held) !== one) pairs++;
    open.set(key, held + one);
  }
  return ends ? pairs / ends : 0;
}

/** Share of the sample's ends that must have their start: the sample cuts cases off, and a few starts are never written. */
const PAIRED = 0.3;

/** The start and end words of a lifecycle column that the readers do not know ("started", "completed"), and what they are read as; null where there is nothing to write anew. */
export function lifecycleWords(names: readonly string[], rows: readonly string[][], columns: { id: string; step: string; lifecycle: string }): Map<string, StepMark> | null {
  const [id, step, lifecycle] = [columns.id, columns.step, columns.lifecycle].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || lifecycle < 0) return null;
  const words = new Map<string, StepMark>(), marked: { id: string; step: string; mark: StepMark }[] = [];
  // Round LM-C108: a column of 0 and 1 alone (jBPM's "type"): entered and left.
  const numbered = rows.every((row) => /^\s*[01]?\s*$/.test(row[lifecycle] ?? ""));
  for (const row of rows) {
    const value = (row[lifecycle] ?? "").trim(), mark = numbered && value ? value === "0" ? "start" : "complete" : stepMark(value) ?? placeMark(value);
    if (!mark) continue;
    words.set(value, mark);
    marked.push({ id: row[id] ?? "", step: row[step] ?? "", mark });
  }
  const known = [...words].every(([word, mark]) => word.toLowerCase() === mark);
  // One word for each: "finished" beside "completed" are two statuses.
  if (known || new Set(words.values()).size < 2 || [...words.values()].filter((mark) => mark === "complete").length > 1 || [...words.values()].filter((mark) => mark === "start").length > 1) return null;
  return paired(marked) >= PAIRED ? words : null;
}

/** Share of the sample's starts that must have their end for the two to be read together as the log opens. */
const MOSTLY_PAIRED = 0.8;
const PAIR_SAMPLE = 20;
/**
 * Round LM-C91: whether a log's rows are starts and ends only, each start with its end (bupaR's "registration_type",
 * "lifecycle:transition"): it opened with every step counted twice, loops from each step to itself, until a click.
 */
export function startsAndEnds(names: readonly string[], rows: readonly string[][], columns: { id: string; step: string; lifecycle: string }): boolean {
  const [id, step, lifecycle] = [columns.id, columns.step, columns.lifecycle].map((name) => names.indexOf(name));
  if (id < 0 || step < 0 || lifecycle < 0) return false;
  const marks = rows.map((row) => ({ id: row[id] ?? "", step: row[step] ?? "", mark: /^\s*(start|complete)\s*$/i.test(row[lifecycle] ?? "") ? stepMark(row[lifecycle]) : null }));
  const starts = marks.filter(({ mark }) => mark === "start").length, ends = marks.length - starts;
  if (starts < Math.min(PAIR_SAMPLE, marks.length * 0.3) || !marks.every(({ mark }) => mark !== null)) return false;
  return paired(marks as { id: string; step: string; mark: StepMark }[]) * ends >= MOSTLY_PAIRED * starts;
}

const asWritten = new WeakSet<File>();
/** The person went back to every event of this file: it opens as it is. */
export function keepEveryEvent(file: File): File { asWritten.add(file); return file; }
export const keepsEveryEvent = (file: File): boolean => asWritten.has(file);

/** The file with the words of `column` written as "start" and "complete". */
export async function fileWithStepMarks(file: File, delimiter: string, column: string, words: ReadonlyMap<string, StepMark>): Promise<File> {
  const written = await fileWithReadableTimes(file, delimiter, column, (value) => words.get(value.trim()) ?? null);
  readWords.set(written, { column, words });
  return written;
}

const readWords = new WeakMap<File, { column: string; words: ReadonlyMap<string, StepMark> }>();

/** "“started” and “completed” read as its start and end", for the line that names the columns; "" for any other file. */
export function stepMarksText(file: File): string {
  const read = readWords.get(file);
  if (!read) return "";
  const word = (mark: StepMark) => [...read.words].find(([, as]) => as === mark)![0];
  return `“${word("start")}” and “${word("complete")}” in “${read.column}” are the start and the end of a step.`;
}

/** The words a step's name may begin or end with, apart from it: "started", "(start)", "- END", "Begin". */
const AROUND = /^[\s\-–—:._/()[\]]+|[\s\-–—:._/()[\]]+$/gu;

/** A step's name without the word that says which end of it this is ("Assess credit started": "Assess credit", its start); null for any other name. */
export function namedMark(name: string): { step: string; mark: StepMark } | null {
  const text = name.trim(), last = /^(.*[\s\-–—:._/([])([^\s\-–—:._/()[\]]+)[)\]]?$/u.exec(text), first = /^([^\s\-–—:._/()[\]]+)([\s\-–—:._/].*)$/u.exec(text);
  for (const [word, rest] of [[last?.[2], last?.[1]], [first?.[1], first?.[2]]]) {
    const mark = word ? stepMark(word) : null, step = (rest ?? "").replace(AROUND, "").trim();
    if (mark && step) return { step, mark };
  }
  return null;
}

/** "Start time" and "End time" name no step (round LM-C92: the two were offered as the start and end of “time”). */
const TIME_ONLY = /^(?:time|date|datetime|timestamp|zeit|datum|uhrzeit)$/i;
/** The part of a log's events that must be of steps written as a start and an end before they are offered to be read together. */
const MOST_NAMED = 0.5;
/** Round LM-C215: or this part, where the end comes right after its start in nearly every case: a consultation among bookings, reminders and invoices. */
const SOME_NAMED = 0.1, NEARLY_NEXT = 0.9;

/**
 * The steps whose start and end are two steps of their names ("Triage started", "Triage completed"), each with both
 * names: null where they are few, or where the end does not come next in most cases (an "Order started" that begins
 * the case and an "Order completed" that closes it are no one step).
 */
export function stepsNamedTwice(activities: readonly string[], traces: Iterable<{ events: readonly { activity: number }[] }>): Map<string, readonly [string, string]> | null {
  const marks = activities.map(namedMark), found = new Map<string, [string | null, string | null]>();
  marks.forEach((mark, index) => {
    if (!mark) return;
    const names = found.get(mark.step) ?? [null, null];
    names[mark.mark === "start" ? 0 : 1] ??= activities[index];
    found.set(mark.step, names);
  });
  const both = new Map([...found].flatMap(([step, [start, end]]) => start !== null && end !== null && !TIME_ONLY.test(step) && !activities.includes(step) ? [[step, [start, end] as const]] : []));
  if (!both.size) return null;
  let events = 0, named = 0, starts = 0, next = 0;
  const each = new Map<string, { named: number; starts: number; next: number }>([...both.keys()].map((step) => [step, { named: 0, starts: 0, next: 0 }]));
  for (const trace of traces) trace.events.forEach((event, at) => {
    events++;
    const mark = marks[event.activity];
    if (!mark || !both.has(mark.step)) return;
    const own = each.get(mark.step)!;
    named++; own.named++;
    if (mark.mark !== "start") return;
    starts++; own.starts++;
    const after = trace.events[at + 1] ? marks[trace.events[at + 1].activity] : null;
    if (after?.step === mark.step && after.mark === "complete") { next++; own.next++; }
  });
  if (named >= MOST_NAMED * events && next >= 0.6 * starts) return both;
  const sure = new Map([...both].filter(([step]) => { const own = each.get(step)!; return own.starts > 0 && own.next >= NEARLY_NEXT * own.starts; }));
  return sure.size && [...sure.keys()].reduce((sum, step) => sum + each.get(step)!.named, 0) >= SOME_NAMED * events ? sure : null;
}


/** The columns a log was read by, and how each row says which end of its step it is: a lifecycle column, or the steps' names. */
export interface TogetherColumns {
  id: string; step: string; time: string;
  lifecycle?: string;
  steps?: ReadonlyMap<string, readonly [string, string]>;
}

/** `back`: what going back to the file as it was is called, where that is not “Show every event”. */
export interface ReadTogether { apart: File; text: string; back?: string; /** Round LM-C94: the pause (0: each day) after which a new case starts. */ pause?: number; /** Round LM-C91: the columns that file was opened by, where they were chosen. */ roles?: Readonly<Record<string, string>>; }
const together = new WeakMap<File, ReadTogether>();
/** The log a file with its steps read together came from, and what was read together in words; null for any other file. */
export const stepsReadTogether = (file: File | null | undefined) => (file && together.get(file)) ?? null;

/** Round LM-C79: a log kept over a reload was read together from that file. */
export function keepStepsTogether(file: File, read: ReadTogether): void { together.set(file, read); }

export function togetherText({ lifecycle, steps }: Pick<TogetherColumns, "lifecycle" | "steps">): string {
  if (!steps) return `The start and end of each step are read together: a step is one event at its end, with when it started beside it (as “${lifecycle}” had them).`;
  const [step, [start, end]] = [...steps][0];
  return `${steps.size === 1 ? "A step's start and end are" : `The start and end of ${steps.size} steps are`} read together: “${start}” and “${end}” are the start and the end of “${step}”.`;
}

const PLAIN_TIME = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/;
/** Whether a step's start is not after its end. Two plain times of one month say so as they are written. */
const inTurn = (start: string, end: string, dayFirst: boolean) => start.length === end.length && start <= end && start.startsWith(end.slice(0, 8)) && PLAIN_TIME.test(start) && PLAIN_TIME.test(end)
  || !(parseStartTime(start, dayFirst) > parseStartTime(end, dayFirst));

/** The names a step's start is written under, the first the table does not have yet. */
export const START_COLUMNS = ["start_timestamp", "step start", "step start time"];

/**
 * The file with one row for each step: its end, and the time it started in a column of its own. In each case the first
 * start of a step goes with its first end (as Timing pairs them); a start without an end stays a row, as a step
 * begun and not yet done. `apart` is the file as it was picked, to go back to.
 */
export async function fileWithStepsTogether(file: File, delimiter: string, columns: TogetherColumns, apart: File): Promise<File>;
/** `whole`: null where a row is neither a start nor an end (a "suspend" far down would be lost with the column). */
export async function fileWithStepsTogether(file: File, delimiter: string, columns: TogetherColumns, apart: File, whole: true): Promise<File | null>;
export async function fileWithStepsTogether(file: File, delimiter: string, columns: TogetherColumns, apart: File, whole = false): Promise<File | null> {
  const named = new Map<string, readonly [string, StepMark]>();
  for (const [step, [start, end]] of columns.steps ?? []) { named.set(start, [step, "start"]); named.set(end, [step, "complete"]); }
  type Ends = { times: string[]; rows: number[] };
  // Round ND: nearly every step of a case has one start and one end. 864,295 of them, each with four lists and a key of
  // its own, took 4 s and 700 MB: they are kept as they are, by case and step, and only what comes again makes lists.
  type Step = { start: string; startRow: number; end: string; endRow: number; again?: Record<StepMark, Ends> };
  const steps = new Map<string, Map<string, Step>>(), all: Step[] = [];
  const at = (names: readonly string[]) => ({ id: names.indexOf(columns.id), step: names.indexOf(columns.step), time: names.indexOf(columns.time), lifecycle: columns.lifecycle ? names.indexOf(columns.lifecycle) : -1 });
  // The columns read, in the file's order, and where among them each part is.
  const cells = (where: ReturnType<typeof at>) => {
    const read = [...new Set([where.id, where.step, where.time, where.lifecycle])].filter((column) => column >= 0).sort((a, b) => a - b);
    return { read, id: read.indexOf(where.id), step: read.indexOf(where.step), time: read.indexOf(where.time), lifecycle: read.indexOf(where.lifecycle) };
  };
  const plainText = eachOnce((text) => text.trim()), markText = eachOnce((text) => stepMark(text));
  const read = (of: (part: "step" | "lifecycle") => string): readonly [string, StepMark | null] => {
    const step = plainText(of("step"));
    return columns.steps ? named.get(step) ?? [step, null] : [step, markText(of("lifecycle"))];
  };
  const sample: string[] = [];
  let row = 0, other = false, idBefore: string | undefined, ofCase = new Map<string, Step>();
  await forEachPieceOf(file, (text) => {
    const where = cells(at(csvHeaderNames(csvHeaderLine(text), delimiter))), records = new CellRows(text, delimiter, where.read);
    const cellOf = (part: "id" | "step" | "time" | "lifecycle") => where[part] < 0 ? "" : records.cell(where[part]) ?? "";
    records.next();
    while (records.next()) {
      const [step, mark] = read(cellOf);
      if (mark) {
        const time = cellOf("time").trim(), id = cellOf("id").trim();
        if (id !== idBefore) { idBefore = id; const known = steps.get(id); if (known) ofCase = known; else steps.set(id, ofCase = new Map()); }
        let own = ofCase.get(step);
        if (!own) { ofCase.set(step, own = { start: "", startRow: -1, end: "", endRow: -1 }); all.push(own); }
        if (own.again) { own.again[mark].times.push(time); own.again[mark].rows.push(row); }
        else if (mark === "start" && own.startRow < 0) { own.start = time; own.startRow = row; }
        else if (mark === "complete" && own.endRow < 0) { own.end = time; own.endRow = row; }
        else {
          own.again = { start: own.startRow < 0 ? { times: [], rows: [] } : { times: [own.start], rows: [own.startRow] }, complete: own.endRow < 0 ? { times: [], rows: [] } : { times: [own.end], rows: [own.endRow] } };
          own.again[mark].times.push(time); own.again[mark].rows.push(row);
        }
        if (sample.length < 1000) sample.push(time);
      }
      else if (whole) { other = true; return false; }
      row++;
    }
    return true;
  });
  if (other) return null;
  steps.clear();
  // In the order of time, whatever order the file is in; of one time, the row written first.
  const dayFirst = dayFirstColumn(sample), startOf: (string | undefined)[] = new Array<string | undefined>(row), paired = new Uint8Array(row);
  const inOrder = ({ times, rows }: Ends) => times.map((text, index) => ({ text, row: rows[index], time: parseStartTime(text, dayFirst) })).sort((a, b) => a.time - b.time || a.row - b.row);
  await inSlices(inChunks(all.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const own = all[index];
      if (!own.again) {
        if (own.startRow < 0 || own.endRow < 0 || !inTurn(own.start, own.end, dayFirst)) continue;
        startOf[own.endRow] = own.start; paired[own.startRow] = 1;
        continue;
      }
      const { start, complete } = own.again;
      if (!start.rows.length || !complete.rows.length) continue;
      const starts = inOrder(start);
      let next = 0;
      for (const end of inOrder(complete)) {
        if (next >= starts.length) break;
        // An end before any start left is one whose start was never written.
        if (starts[next].time > end.time) continue;
        startOf[end.row] = starts[next].text; paired[starts[next].row] = 1; next++;
      }
    }
  }));
  row = 0;
  const written = await fileRewrittenInPieces(file, (text) => {
    const names = csvHeaderNames(csvHeaderLine(text), delimiter), where = at(names), own = cells(where), records = new CellRows(text, delimiter, own.read);
    const begun = START_COLUMNS.find((name) => !names.includes(name)) ?? "begun";
    const line = (values: readonly string[], start: string) => [...values.filter((_, index) => index !== where.lifecycle), start].map((value) => cell(value, delimiter)).join(delimiter);
    records.next();
    records.write(line(names, begun));
    while (records.next()) {
      const index = row++;
      if (paired[index]) continue;
      if (!columns.steps && own.lifecycle >= 0) { records.move(own.lifecycle, names.length, startOf[index] ?? ""); continue; }
      const values = csvHeaderNames(records.record, delimiter);
      while (values.length < names.length) values.push("");
      if (columns.steps) values[where.step] = read((part) => values[where[part]] ?? "")[0];
      records.write(line(values, startOf[index] ?? ""));
    }
    return records.written();
  });
  together.set(written, { apart, text: togetherText(columns) });
  return written;
}
