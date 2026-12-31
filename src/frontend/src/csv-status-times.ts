// Round LM-C64: "time in status" reports.
//
// Jira's time-in-status apps, and many trackers of their own, export one
// row per issue with the time it spent in each status: "Key, Created, To
// Do, In Progress, Code Review, Done" with "2d 3h 10m" in the cells. The
// statuses are the steps, their durations known, their order the columns':
// opened as a table of one row per case each issue was one event. Each
// status an issue spent time in is read here as a step, one after the
// other from the date the issue was created. What the table does not tell
// (an issue going back to a status, the order it really took) is said.

import { csvHeaderNames, csvRecords, suggestCsvColumns } from "./app-logic";
import { guessCsvRoles, looksLikeDate, perOne, plannedColumnName } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { stepNameOf } from "./csv-milestones";
import { DURATION_UNIT_WORDS, durationColumn, durationSeconds, withoutUnit, type DurationReading } from "./csv-durations";
import { changeTime } from "./csv-activity-join";
import { columnDayFirst, movedTime } from "./csv-step-duration";
import { startNamed } from "./step-durations";

/** The picker's Activity choice for "each status column is a step" (never a column's name). */
export const STATUS_ACTIVITY = "\u0000steps from time in status";

export interface StatusTime {
  name: string;
  /** Read as a step at first (not a total of the others, an estimate or a time to a target). */
  step: boolean;
  reading: DurationReading;
  /** Its cells are bare numbers, their unit from its name. */
  bare: boolean;
}
export interface StatusTimes {
  caseColumn: string;
  columns: StatusTime[];
  /** The date each case starts from, or null where the table has none. */
  dateColumn: string | null;
  /** Round LM-C327: the times are parts of one stretch: together as long as this column says, or as it is from the first date to this one. */
  fills?: { total: string } | { until: string };
}

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const LEAD = /^(?:total\s+)?(?:time|duration|days|hours|minutes|zeit|dauer)(?:[\s_]+spent)?[\s_]+(?:in|im|for)[\s_]+(?:status[\s_:]+)?/i;
const TOTAL_NAME = /^(total|sum|gesamt|summe|overall)|total$|(cycle|lead|resolution|response|elapsed|age)[ _]?(time)?$|time to|first response|estimat|remaining|logged|time spent$|time tracking|(^|[^a-z])sla([^a-z]|$)|plan|\((?:scheduled|expected)\)|target|duration$|dauer$/;
const ID_NAME = /key|(^|[^a-z])(id|nr|no|number|nummer|case|issue|ticket|order|request|incident|auftrag|vorgang|fall)([^a-z]|$)/;
const LAST_NAME = /updated|modified|(?<![bpel])last(?!er)|(?<!(?:ex|inter)[_ -]?)changed|(?<!(?:re|pre|inter)[_ -]?)viewed|resolved|closed|aktualisiert|geandert/;

/** Round LM-C327: what each of several columns ends with that says no more than that it is a length: "devicePreparationDuration", "Talk Time (s)", "build_duration". */
const TAIL = /(?<=\S)(?:[\s_-]*(?:duration|dauer|durée|duree|durata|duración|duracion|duur)|(?:[\s_]+|(?<=[a-z])(?=T))time|[\s_]+zeit)$/i;
const withoutTail = (name: string): string => withoutUnit(name.trim()).replace(TAIL, "").trim();
const sameTail = (columns: readonly string[]): boolean => columns.length > 1 && columns.every((column) => TAIL.test(withoutUnit(column.trim())));

/** A status column's step: "Time in Code Review" and "Code Review (hours)" are "Code Review"; `tailed`: "devicePreparationDuration" is "Device preparation". */
export function statusName(column: string, tailed = false): string {
  const own = tailed ? withoutTail(column) : withoutUnit(column.trim()), bare = own.replace(LEAD, "").trim() || column.trim();
  if (/\s/.test(bare) || !(/^[a-z0-9_]+$/.test(bare) || tailed && /^[a-z]+(?:[A-Z][a-z0-9]+)+$/.test(bare))) return bare;
  const words = bare.replace(/_+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function statusNames(columns: readonly string[], all: readonly string[] = columns): string[] {
  const tailed = sameTail(all), named = columns.map((column) => statusName(column, tailed));
  return named.map((name, index) => named.indexOf(name) === named.lastIndexOf(name) ? name : columns[index]);
}

/** Of more rows than that no other date may lie within the whole, so much of it away from its ends. Of so many rows the parts must be as long as the whole, by so much of it or the least the times are written in, and rows asked at least. */
const BETWEEN = 0.2, WITHIN = 0.1, FILLED = 0.9, NEARLY = 0.02, ROWS_FILLED = 10;
/**
 * Round LM-C327: a set-up, a call or a build with how long each part of it took: "devicePreparationDuration", "deviceSetupDuration", "accountSetupDuration" beside
 * "deploymentTotalDuration" and the moments it began and ended. Such columns say with their names no more than any other length, and beside three dates the table
 * was one of milestones, with one step from start to end. Where the parts together are as long as the whole they are its steps, one after the other.
 */
function partsOfWhole(names: readonly string[], rows: readonly string[][], columns: readonly StatusTime[], dates: readonly string[], start: string | null): Omit<StatusTimes, "caseColumn"> | null {
  const seconds = (column: StatusTime) => { const at = names.indexOf(column.name); return rows.map((row) => durationSeconds(row[at] ?? "", column.reading)); }, read = new Map(columns.map((column) => [column, seconds(column)]));
  const finest = (column: StatusTime) => column.bare ? column.reading.unit === "min" ? 60 : column.reading.unit === "h" ? 360 : column.reading.unit === "d" ? 8640 : 1 : 1;
  /** How far the parts are from the whole, or null where they are not it. */
  const apart = (parts: readonly StatusTime[], whole: readonly (number | null)[]): number | null => {
    if (parts.length < 2) return null;
    const least = parts.reduce((sum, part) => sum + finest(part), 0), gaps: number[] = [];
    let asked = 0, lengths = 0;
    for (const [row, all] of whole.entries()) {
      const own = parts.map((part) => read.get(part)![row]);
      if (all === null || all <= 0 || own.every((value) => value === null)) continue;
      const sum = own.reduce<number>((total, value) => total + (value ?? 0), 0);
      asked++; lengths += all;
      if (Math.abs(sum - all) <= Math.max(least, NEARLY * all)) gaps.push(Math.abs(sum - all));
    }
    // Parts of a minute or two, written in minutes, are as long as anything.
    return asked >= ROWS_FILLED && gaps.length >= FILLED * asked && least * asked <= 0.2 * lengths ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : null;
  };
  const isTotal = (column: StatusTime) => TOTAL_NAME.test(plain(withoutTail(column.name))), parts = columns.filter((column) => !isTotal(column) && !plannedColumnName(column.name)), few = (own: readonly StatusTime[]) => own.length < 3 && !(own.length === 2 && sameTail(own.map(({ name }) => name)));
  const marked = (own: readonly StatusTime[]) => columns.map((column) => ({ ...column, step: own.includes(column) }));
  const times = dates.map((name) => { const at = names.indexOf(name), dayFirst = rows.some((row) => /^(?:1[3-9]|[23]\d)[/.-]\d/.test((row[at] ?? "").trim())); return { name, at: rows.map((row) => changeTime((row[at] ?? "").trim().replace(/(?:Z|[+-]\d\d:?\d\d)$/, ""), dayFirst)) }; });
  let best: { from: string; until: string; gap: number } | null = null;
  if (!few(parts)) for (const from of times) for (const until of times) if (from !== until) {
    const gap = apart(parts, from.at.map((start, row) => Number.isFinite(start) && Number.isFinite(until.at[row]) ? (until.at[row] - start) / 1000 : null));
    if (gap !== null && (!best || gap < best.gap)) best = { from: from.name, until: until.name, gap };
  }
  /** Where the table says itself when a part began, its dates tell the steps: a date well within the time from the first one on. */
  const told = (from: string, lengths: readonly (number | null)[]) => { const begins = times.find(({ name }) => name === from)!.at; return times.some(({ name, at }) => name !== from && at.filter((time, row) => { const all = (lengths[row] ?? 0) * 1000, on = time - begins[row]; return on > WITHIN * all && on < (1 - WITHIN) * all; }).length > BETWEEN * rows.length); };
  if (best) {
    const { from, until } = best, [begins, ends] = [from, until].map((one) => times.find(({ name }) => name === one)!.at);
    return told(from, ends.map((end, row) => (end - begins[row]) / 1000)) ? null : { columns: marked(parts), dateColumn: from, fills: { until } };
  }
  for (const total of [...columns].sort((a, b) => Number(isTotal(b)) - Number(isTotal(a)))) {
    const own = parts.filter((column) => column !== total);
    if (!few(own) && apart(own, read.get(total)!) !== null) return start === null || told(start, read.get(total)!) ? null : { columns: marked(own), dateColumn: start, fills: { total: total.name } };
  }
  return null;
}

/**
 * The status columns of a table of one row per case with the time spent in each status: an id that never repeats, and
 * three columns or more of durations (two where they are named "Time in ..."), written with their units or named with
 * one. Null for any other table, one with a date for each milestone (three or more) among them.
 */
export function statusTimes(names: readonly string[], rows: readonly string[][]): StatusTimes | null {
  if (rows.length < 3 || names.length < 4) return null;
  const suggested = suggestCsvColumns(names);
  if (suggested.activityColumn || names.includes("activity") || names.includes("concept:name")) return null;
  const cells = (index: number) => rows.map((row) => (row[index] ?? "").trim());
  const dates: string[] = [], columns: StatusTime[] = [];
  let caseColumn: string | null = null;
  const empty: string[] = [];
  names.forEach((name, index) => {
    const values = cells(index), filled = values.filter(Boolean);
    if (!filled.length || filled.every((value) => /^-+$/.test(value))) { empty.push(name); return; }
    if (filled.filter(looksLikeDate).length >= filled.length * 0.8) { if (!plannedColumnName(name)) dates.push(name); return; }
    const inName = LEAD.test(name.trim()), found = durationColumn(name, values);
    // Bare numbers and "08:30" alone (a time of day?) only where the name says what they are.
    if (found && (inName || found.written && !(found.clock && found.largest < 86400) || !found.written && found.reading.unit !== null && withoutUnit(name) !== name)) {
      columns.push({ name, step: !TOTAL_NAME.test(plain(inName ? name.trim().replace(LEAD, "") : withoutUnit(name))), reading: found.reading, bare: !found.written });
      return;
    }
    if (caseColumn === null && filled.length >= rows.length * 0.95 && new Set(filled).size === filled.length && (name === suggested.caseColumn || name === "case_id" || ID_NAME.test(plain(name)) && !perOne(name))) caseColumn = name;
  });
  const starts = dates.filter((name) => !LAST_NAME.test(plain(name))), start = starts.find((name) => startNamed(name)) ?? starts[0] ?? null;
  // A machine's runs with their set-up and run time are steps of its orders.
  const rowIsCase = () => { const id = guessCsvRoles(names, rows.map((row) => [...row])).caseColumn; if (id === undefined || id === caseColumn || columns.some(({ name }) => name === id)) return true; const values = cells(names.indexOf(id)).filter(Boolean); return new Set(values).size === values.length; };
  const whole = caseColumn !== null && dates.length && rowIsCase() ? partsOfWhole(names, rows, columns, dates, start) : null;
  if (whole) return { ...whole, caseColumn: caseColumn! };
  const steps = columns.filter((column) => column.step);
  if (caseColumn === null || steps.length < (steps.every((column) => LEAD.test(column.name)) ? 2 : 3)) return null;
  // Dates of three milestones or more tell the steps better than times without an order.
  const milestones = dates.filter((name) => !/updated|modified|(?<![bpel])last(?!er)|(?<!(?:re|pre|inter)[_ -]?)viewed|(?<!(?:ex|inter)[_ -]?)changed/.test(plain(name)));
  if (milestones.length > 2) return null;
  // A status no sampled issue reached stands among the others ("Blocked" between "Review" and "Done").
  const first = names.indexOf(columns[0].name), last = names.indexOf(columns[columns.length - 1].name);
  for (const name of empty) if (names.indexOf(name) > first && names.indexOf(name) <= last + 1) columns.push({ name, step: true, reading: columns[0].reading, bare: columns[0].bare });
  columns.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
  return { caseColumn, columns, dateColumn: start };
}

export interface StatusPlan {
  /** The date column each case starts from. */
  dateColumn: string;
  steps: Array<{ column: string; name: string; reading: DurationReading }>;
  stepName: string; startName: string; timeName: string;
  /** The step of a case with no time in any status: its date alone. */
  openedName: string;
  dayFirst: boolean;
}

const freeName = (names: readonly string[], candidates: readonly string[]): string => {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  return candidates.find((candidate) => !taken.has(candidate.toLowerCase())) ?? `${candidates[0]} (step)`;
};

export function statusPlan(names: readonly string[], found: StatusTimes, steps: readonly string[], dateColumn: string, dayFirst = false): StatusPlan {
  const picked = found.columns.filter((column) => steps.includes(column.name)), named = statusNames(picked.map((column) => column.name), found.columns.map((column) => column.name));
  const others = names.filter((name) => !steps.includes(name));
  return { dateColumn, dayFirst, steps: picked.map((column, index) => ({ column: column.name, name: named[index], reading: column.reading })),
    stepName: freeName(others, ["Activity", "Step", "Status step"]), startName: freeName(others, ["Start", "Step start"]), timeName: freeName(others, ["Timestamp", "End", "Step end"]),
    openedName: stepNameOf(dateColumn) };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The CSV text as one row for each status a case spent time in, from its date on, in the columns' order. */
export function withStatusSteps(text: string, delimiter: string, plan: StatusPlan): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const places = plan.steps.map((step) => ({ ...step, at: header.indexOf(step.column) })), dateAt = header.indexOf(plan.dateColumn);
  const missing = dateAt < 0 ? plan.dateColumn : places.find((step) => step.at < 0)?.column;
  if (missing !== undefined) throw new Error(`The file has no "${missing}" column.`);
  const dropped = new Set(places.map((step) => step.at)), kept = header.map((_, index) => index).filter((index) => !dropped.has(index));
  const lines = [[...kept.map((index) => header[index]), plan.stepName, plan.startName, plan.timeName].map((value) => cell(value, delimiter)).join(delimiter)];
  for (let index = 1; index < records.length; index += 1) {
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    const rest = kept.map((column) => cell(values[column] ?? "", delimiter)), date = (values[dateAt] ?? "").trim();
    let from = 0, written = 0;
    for (const step of places) {
      const took = durationSeconds(values[step.at] ?? "", step.reading);
      if (took === null || took <= 0) continue;
      const start = movedTime(date, from, plan.dayFirst), end = movedTime(date, from + took, plan.dayFirst);
      from += took; written++;
      lines.push([...rest, cell(step.name, delimiter), start ?? "", end ?? cell(date, delimiter)].join(delimiter));
    }
    if (!written) lines.push([...rest, cell(plan.openedName, delimiter), "", movedTime(date, 0, plan.dayFirst) ?? cell(date, delimiter)].join(delimiter));
  }
  return lines.join("\n") + "\n";
}

export async function fileWithStatusSteps(file: File, delimiter: string, plan: StatusPlan): Promise<File> {
  const dated = { ...plan, dayFirst: await columnDayFirst(file, delimiter, plan.dateColumn) };
  return fileRewrittenInPieces(file, (text) => withStatusSteps(text, delimiter, dated));
}

/** What the picker says of the statuses read as steps. */
export function statusTimesText(found: StatusTimes, steps: readonly string[], dateColumn: string): string {
  const picked = found.columns.filter((column) => steps.includes(column.name));
  const units = [...new Set(picked.filter((column) => column.bare && column.reading.unit).map((column) => DURATION_UNIT_WORDS[column.reading.unit!]))];
  const left = found.columns.filter((column) => !steps.includes(column.name)).map((column) => `“${column.name}”`);
  const parts = found.fills && picked.length === found.columns.filter(({ step }) => step).length ? found.fills : undefined;
  return (parts ? `One row per case (${found.caseColumn}): each part with time in it is a step that long, one after the other from “${dateColumn}”, in the order of the columns. Together they are as long as ${"total" in parts ? `“${parts.total}” says` : `it is from “${dateColumn}” to “${parts.until}”`}.`
    : `One row per case (${found.caseColumn}): each status with time in it is a step that long, one after the other from “${dateColumn}”, in the order of the columns. The table does not say when a case entered a status or whether it came back to one, so the steps' lengths are the table's and their order and dates are Minera's reading.`)
    + (units.length === 1 ? ` The numbers are read as ${units[0]}.` : "")
    + (picked.some((column) => column.reading.dayHours === 8) ? " A day counts 8 hours (no value has 8 hours or more beside its days), so the dates are working time, not the calendar's." : "")
    + (left.length ? ` Kept as columns: ${left.join(", ")}.` : "");
}

/** How the columns line names it. */
export function statusColumnsText(steps: readonly string[], dateColumn: string): string {
  const quoted = steps.map((name) => `“${name}”`);
  return `the steps are the times in ${quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`}, one after the other from “${dateColumn}”`;
}
