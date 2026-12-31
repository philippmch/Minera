// Round LM-C64: a step's start (or end) and the time it took.
//
// A machine log, a call list or a trace export often writes when a step
// started and how long it ran ("Start Time, Duration (min)", "Beginn, Dauer
// (Std)", "completed_at, duration_seconds") instead of its start and its
// end. Such a log opened without a step's duration, the work counted as
// waiting for the next step. The missing end (or start) is written beside
// the other here, so Timing reads the log as one with a start and an end.

import { csvHeaderNames, csvRecords } from "./app-logic";
import { changeTime } from "./csv-activity-join";
import { caseLevelDate, looksLikeDate, peopleColumn } from "./csv-column-guess";
import { anyUnixTimeText, fileRewrittenInPieces, forEachPieceOf, unixTimeUnit, writtenTimeColumn } from "./csv-date-time";
import { DURATION_UNIT_WORDS, durationColumn, durationSeconds, tookName, wallTimeText, writtenZone, type DurationColumn, type DurationReading } from "./csv-durations";
import { sampleStartColumn, startNamed } from "./step-durations";

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const END_NAME = /end|complet|finish|stop|closed|done|fertig|abschluss|erledigt|(^|[^a-z])bis([^a-z]|$)/;

/** Whether the timestamp is when each step started or when it ended. */
export type TimestampSide = "start" | "end";

export interface StepDurationColumn extends DurationColumn {
  name: string;
  /** Read as the steps' durations at first: named as one, with its unit known. */
  picked: boolean;
  side: TimestampSide;
}

/** Whether the timestamp is a step's start or its end: by its name, else by which of the two makes the fewer steps of a case overlap (its end where neither does). */
function timestampSide(names: readonly string[], rows: readonly string[][], timeColumn: string, caseColumn: string | undefined, column: DurationColumn, index: number): TimestampSide {
  const name = plain(timeColumn);
  if (END_NAME.test(name)) return "end";
  if (startNamed(timeColumn)) return "start";
  const at = names.indexOf(timeColumn), byCase = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  // Round LM-C218: of a list of calls, a case each, the steps of who took them do not overlap.
  const alone = byCase < 0 || new Set(rows.map((row) => row[byCase])).size === rows.length, who = alone ? peopleColumn(names, rows, [caseColumn, timeColumn, names[index]]) : undefined, caseAt = who === undefined ? byCase : names.indexOf(who);
  const reading = { ...column.reading, unit: column.reading.unit ?? "s" as const };
  const cases = new Map<string, Array<{ time: number; took: number }>>();
  for (const row of rows) {
    const time = changeTime(row[at] ?? ""), took = durationSeconds(row[index] ?? "", reading);
    if (!Number.isFinite(time) || took === null) continue;
    const key = caseAt < 0 ? "" : row[caseAt] ?? "";
    const list = cases.get(key);
    if (list) list.push({ time, took: took * 1000 }); else cases.set(key, [{ time, took: took * 1000 }]);
  }
  let asStart = 0, asEnd = 0;
  for (const list of cases.values()) {
    list.sort((a, b) => a.time - b.time);
    for (let i = 1; i < list.length; i++) {
      if (list[i - 1].time + list[i - 1].took > list[i].time) asStart++;
      if (list[i].time - list[i].took < list[i - 1].time) asEnd++;
    }
  }
  return asStart < asEnd ? "start" : "end";
}

/** Rows of a case with one after them that tell, and the part of them whose days are the ones until it. */
const STAYS = 8, STAYED = 0.95;

/**
 * Round LM-C329: "Stage Duration (Calendar Days)" of a CRM's history of its deals only counts the days until the deal's next row, which the times say
 * to the minute. Read as a step's length it ended every stage at a whole number of days, and what was left over came out as waits: "From “Needs
 * Analysis” to “Value Proposition” it typically takes 1 day where “Needs Analysis” is on a Sunday".
 */
function daysToNextRow(rows: readonly string[][], timeAt: number, caseAt: number, index: number, column: DurationColumn): boolean {
  if (caseAt < 0 || column.written || column.reading.unit !== "d") return false;
  const cases = new Map<string, Array<{ time: number; days: number }>>();
  for (const row of rows) {
    const time = changeTime(row[timeAt] ?? ""), text = (row[index] ?? "").trim(), days = text === "" ? NaN : Number(text), key = row[caseAt] ?? "";
    if (!Number.isFinite(time)) continue;
    if (Number.isFinite(days) && !Number.isInteger(days)) return false;
    const list = cases.get(key);
    if (list) list.push({ time, days }); else cases.set(key, [{ time, days }]);
  }
  let told = 0, same = 0;
  for (const list of cases.values()) {
    list.sort((a, b) => a.time - b.time);
    for (let i = 1; i < list.length; i++) {
      const { time, days } = list[i - 1], until = (list[i].time - time) / 86_400_000;
      if (Number.isNaN(days) || until < 2 && days < 2) continue;
      told++; if (Math.abs(days - until) <= 1) same++;
    }
  }
  return told >= STAYS && same >= STAYED * told;
}

/**
 * The columns that may hold how long each step took beside the timestamp column, the likeliest first; none where the
 * log has a start (or an end) beside it, or where its times are dates without a time of day.
 */
export function stepDurationColumns(names: readonly string[], rows: readonly string[][], timeColumn: string | undefined, caseColumn?: string): StepDurationColumn[] {
  const at = timeColumn === undefined ? -1 : names.indexOf(timeColumn);
  if (at < 0) return [];
  // Round LM-C70: Jenkins, traces and other machine logs write the time in seconds or milliseconds since 1970.
  if (unixTimeUnit(rows, at) && !writtenTimeColumn(rows, at)) rows = rows.map((row) => row.map((value, index) => index === at ? anyUnixTimeText(value) ?? value : value));
  const times = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
  if (!times.length || times.filter((time) => looksLikeDate(time) && /\d:\d\d/.test(time) && Number.isFinite(changeTime(time))).length < times.length * 0.9) return [];
  if (sampleStartColumn(names, rows, timeColumn, caseColumn) !== null) return [];
  if (names.some((name) => name !== timeColumn && sampleStartColumn(names, rows, name, caseColumn) === timeColumn)) return [];
  // A step recorded as a start and a complete event has its length already.
  if (names.some((_, index) => { const seen = new Set(rows.map((row) => (row[index] ?? "").trim().toLowerCase())); return seen.size <= 12 && [...seen].some((value) => /^(complete[d]?|end(ed)?|finish(ed)?)$/.test(value)) && [...seen].some((value) => /^start(ed)?$/.test(value)); })) return [];
  const caseAt = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  const found = names.flatMap((name, index): Array<StepDurationColumn & { score: number }> => {
    if (index === at || index === caseAt) return [];
    const named = tookName(name);
    const column = durationColumn(name, rows.map((row) => row[index] ?? ""));
    if (!column || !named && (!column.written || column.clock) || column.largest <= 0) return [];
    // One value a case is the case's duration, not each step's.
    const ofCase = caseAt >= 0 && caseLevelDate(rows, caseAt, index);
    const picked = named && !ofCase && (column.written || column.reading.unit !== null) && column.filled >= rows.length * 0.2 && !daysToNextRow(rows, at, caseAt, index, column);
    return [{ ...column, name, picked, side: timestampSide(names, rows, timeColumn!, caseColumn, column, index),
      score: (picked ? 4 : 0) + (named ? 2 : 0) + (/durat|dauer|handl/.test(plain(name)) ? 1 : 0) }];
  });
  return found.sort((a, b) => b.score - a.score).map(({ score: _, ...column }) => column);
}

/** How the missing end (or start) of each step is written. */
export interface StepDurationPlan {
  timeColumn: string;
  durationColumn: string;
  reading: DurationReading;
  side: TimestampSide;
  dayFirst: boolean;
  /** The new column of the steps' ends (the timestamp starts them), or null. */
  endName: string | null;
  /** The new column of the steps' starts, or null where the timestamp column itself is read as the start. */
  startName: string | null;
}

/** The choice kept with the opened file, to start from when its columns are chosen again. */
export interface StepDurationChoice { column: string; /** The timestamp column it stands beside, as opened. */ of?: string; side: TimestampSide; unit: DurationReading["unit"]; dayHours: DurationReading["dayHours"] }

const freeName = (names: readonly string[], candidates: readonly string[]): string => {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  const found = candidates.find((candidate) => !taken.has(candidate.toLowerCase()));
  if (found) return found;
  let index = 2;
  while (taken.has(`${candidates[0].toLowerCase()} ${index}`)) index++;
  return `${candidates[0]} ${index}`;
};

export function stepDurationPlan(names: readonly string[], timeColumn: string, choice: StepDurationChoice, dayFirst: boolean): StepDurationPlan {
  const starts = choice.side === "start";
  return { timeColumn, durationColumn: choice.column, reading: { unit: choice.unit, dayHours: choice.dayHours }, side: choice.side, dayFirst,
    endName: starts ? freeName(names, ["End", "Step end", "Ended"]) : null,
    // "Beginn" or "Start Time" is read as the steps' start by its name; a "Date" or "timestamp" is written again as "Start".
    startName: starts && startNamed(timeColumn) ? null : freeName(names, ["Start", "Step start", "Started"]) };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** A written time moved by `seconds`, as an ISO wall time in the zone it was written with; null where it does not read. */
export function movedTime(text: string, seconds: number, dayFirst: boolean): string | null {
  const value = text.trim(), zone = writtenZone(value);
  const from = changeTime(zone ? value.slice(0, -zone.length).trim() : value, dayFirst);
  // "0,913" hours are 3,286.8 seconds: what took a minute or more is kept to the second.
  const moved = Math.abs(seconds) >= 60 ? Math.round(seconds) : seconds;
  return Number.isFinite(from) ? wallTimeText(from + moved * 1000, zone) : null;
}

/** The CSV text with each step's missing end or start written. A step without a duration stands at its time, its start left empty (its duration not known, not zero). */
export function withStepDurations(text: string, delimiter: string, plan: StepDurationPlan): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const timeAt = header.indexOf(plan.timeColumn), tookAt = header.indexOf(plan.durationColumn);
  if (timeAt < 0 || tookAt < 0) throw new Error(`The file has no "${timeAt < 0 ? plan.timeColumn : plan.durationColumn}" column.`);
  const added = [...(plan.startName ? [plan.startName] : []), ...(plan.endName ? [plan.endName] : [])];
  const lines = [[...header, ...added].map((name) => cell(name, delimiter)).join(delimiter)];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    while (values.length < header.length) values.push("");
    const unix = anyUnixTimeText(values[timeAt] ?? "");
    if (unix !== null) values[timeAt] = unix;
    const time = (values[timeAt] ?? "").trim(), took = durationSeconds(values[tookAt] ?? "", plan.reading);
    const moved = time && took !== null ? movedTime(time, plan.side === "start" ? took : -took, plan.dayFirst) : null;
    if (plan.side === "start") {
      if (plan.startName) values.push(moved === null ? "" : time); else if (moved === null) values[timeAt] = "";
      // Both ends of the column in one form, also where a duration is missing.
      values.push(moved ?? (time ? movedTime(time, 0, plan.dayFirst) ?? time : ""));
    } else values.push(moved ?? "");
    lines.push(values.map((value) => cell(value, delimiter)).join(delimiter));
  }
  return lines.join("\n") + "\n";
}

/** Whether a column's slash dates read day first, by the first of them that tells (the whole file read where the sampled rows do not). */
export async function columnDayFirst(file: File, delimiter: string, column: string): Promise<boolean> {
  let told: boolean | null = null;
  await forEachPieceOf(file, (text) => {
    if (told !== null) return;
    const records = csvRecords(text, false, Number.POSITIVE_INFINITY), at = csvHeaderNames(records[0] ?? "", delimiter).indexOf(column);
    for (let index = 1; index < records.length && told === null; index++) {
      const match = /^(\d{1,2})\/(\d{1,2})\//.exec((csvHeaderNames(records[index], delimiter)[at] ?? "").trim());
      if (match && Number(match[1]) > 12) told = true; else if (match && Number(match[2]) > 12) told = false;
      if (!match && index > 200) told = false;
    }
  });
  return told ?? false;
}

/** The file with each step's missing end or start written, and the column to read as the timestamp. */
export async function fileWithStepDurations(file: File, delimiter: string, names: readonly string[], timeColumn: string, choice: StepDurationChoice): Promise<{ file: File; timestampColumn: string }> {
  const plan = stepDurationPlan(names, timeColumn, choice, await columnDayFirst(file, delimiter, timeColumn));
  return { file: await fileRewrittenInPieces(file, (text) => withStepDurations(text, delimiter, plan)), timestampColumn: plan.endName ?? timeColumn };
}

/** The units to pick from for a column's numbers ("5:12" as hours or minutes); none where its cells carry them. */
export function columnDurationUnits(column: DurationColumn): Array<[NonNullable<DurationReading["unit"]>, string]> {
  if (column.written) return column.twoPart ? [["h", "hours:minutes"], ["min", "minutes:seconds"]] : [];
  return (["ms", "s", "min", "h", "d"] as const).map((unit) => [unit, DURATION_UNIT_WORDS[unit]]);
}

/** What the picker says of the durations read. */
export function stepDurationText(timeColumn: string, choice: StepDurationChoice): string {
  const unit = choice.unit ? ` (${DURATION_UNIT_WORDS[choice.unit]})` : "";
  return choice.side === "start"
    ? `“${timeColumn}” is read as when each step started, and its end as “${choice.column}”${unit} later, so Timing shows how long each step took and the waits between steps.`
    : `“${timeColumn}” is read as when each step ended, and its start as “${choice.column}”${unit} earlier, so Timing shows how long each step took and the waits between steps.`;
}

/** How the columns line names it. */
export const stepDurationColumnsText = (timeColumn: string, choice: Pick<StepDurationChoice, "column" | "side">): string => choice.side === "start"
  ? `each step's start from “${timeColumn}” and its end from “${choice.column}” after it`
  : `timestamp from “${timeColumn}”, each step's start from “${choice.column}” before it`;
