// Round LM-C93: tables whose events belong to no case.
//
// A computer's event log, the clicks of a shop's visitors, what a user did in SAP and Excel, a machine's alarms: they
// say when, what and mostly who, and nothing names a case. The picker offered an application, a page or an event's
// number for it, and the map that opened said nothing. Such events come in bursts, with a pause before the next: here a
// new case starts after a pause, of one user (machine, visitor) or of the table as a whole, or with each day. How long
// a pause is long is read off the pauses themselves: a length hardly any of them has, with shorter ones within a case
// and longer ones between two.
import { tripRoles } from "./trips";
import { mailColumns } from "./csv-mailings";
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { joinedCaseId } from "./csv-cells";
import { changeLogColumns } from "./csv-activity-join";
import { caseNamed, machineNamed, numberedValues, servedIds, personNamed, subjectNamed } from "./csv-column-guess";
import { fileRewrittenInPieces, forEachPieceOf, joinedDayClock, timeColumnRewrite } from "./csv-date-time";
import { HANDED_OUT } from "./restarted-numbers";
import { inChunks, inSlices, wholly, type Slices } from "./slices";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** As the case column: none, the rows of the table follow one another. */
export const WHOLE_TABLE = "\u0000whole";
/** As the pause: a new case with each day. */
export const EACH_DAY = 0;
/** With fewer events than this for each kind of step someone goes through, nobody comes back to do the same again. */
export const SELDOM = 1.5;
/** The pauses offered, in minutes. */
export const PAUSES = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440, 2 * 1440, 3 * 1440, 7 * 1440, 14 * 1440, 30 * 1440, 90 * 1440] as const;
/** What a pause is taken to be where the table does not tell: web statistics count visits by it. */
const USUAL = 30;
/** Of a file larger than this, the start is read to find the pause. */
export const READ_AHEAD = 32 << 20;
const MINUTE = 60_000, DAY = 86_400_000;

export interface VisitColumns {
  /** The column of who or what comes back; null: the table as a whole. */
  of: string | null;
  /** Round LM-C222: the columns read together with it. */
  with?: readonly string[];
  /** The time of each event, in one column or as a date and a time of day. */
  time: string | readonly [string, string];
  /** When the step started, where `time` is its end. */
  start?: string;
}

/** The events of each user (machine, ...) in time order: when each starts and ends, and the row it is on. */
export interface Comings { groups: { of: string; from: number[]; to: number[]; /** What a day begins by: the offset the time is written with. */ zone: number[]; rows: number[]; steps: string[] }[]; /** Whether the times say more than the day. */ clock: boolean; rows: number; }

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
const COMES_BACK = /(^|[^a-z])(user|personal ?(?:nummer|nr|no)|pernr|staff ?(?:id|no|number)|username|login|visitor|besucher|customer|kunde|client|member|mitglied|account|konto|device|gerat|badge|card ?holder|card ?(?:number|no)|machine|maschine|anlage|equipment|asset|sensor|vehicle|fahrzeug|truck|robot|employee|mitarbeiter|person|player|student|(?:licen[cs]e ?|number ?)?plates?|kennzeichen|kenteken|matricula|immatriculation|targa)([^a-z]|$)/;
/** Whether a column names someone or something (a place is neither) that comes back again and again, and is no case by itself. */
export const comesBack = (name: string): boolean => !/(^|[^a-z])(loan|darlehens?\p{L}*|kredit\p{L}*|mortgage|hypothek|lease|leasing|contract|vertrag|claim|ticket|order|case|session|door|gate|reader|room|zone|station|location)([^a-z]|$)/u.test(plain(name)) && (personNamed(name) || machineNamed(name) || COMES_BACK.test(plain(name)));
/** Whose way over weeks and months is a case as well: a pause is offered, and not taken by itself. */
const HAS_A_WAY = /(^|[^a-z])(customer|kunde|client|member|mitglied|employee|mitarbeiter|person|player|student|full ?name)([^a-z]|$)/;
/** Round LM-C110: what a time clock writes ("Clock In", "Meal Start", "Kommen"): each shift from coming to going is a case, not all an employee ever worked. */
const PUNCH = /^(?:(?:clock|punch|check|badge|sign|log|tap|shift|day|work|time)(?:ed)?[ _-]?(?:in|out|start|end)|in|out|(?:in|out)[ _-]?punch|(?:end |start |begin )?(?:of )?(?:unpaid |paid |rest )?(?:meal|break|lunch|rest|pause)(?:[ _-]?(?:start|end|in|out|begin|beginn|ende))?|(?:pausen?)[ -]?(?:beginn|ende|start)|kommen|gehen|kommt|geht|dienst(?:beginn|ende)|arbeits(?:beginn|ende)|entrada|salida|entrée|sortie|ingresso|uscita|inkomend|uitgaand)$/i;
const punches = (rows: readonly string[][], step: number): boolean => { const said = step < 0 ? [] : rows.map((row) => cellOf(row, step)).filter(Boolean); return said.length >= 10 && new Set(said).size > 1 && said.filter((value) => PUNCH.test(value)).length >= said.length * 0.9; };
/** Round LM-C379: what a lorry driver's logbook writes ("Off Duty", "Sleeper Berth", "Driving", "On Duty"; "OFF", "SB", "D", "ON"): each day of a driver is a case. The lorry was one, over weeks and several drivers. */
const DUTY = /^(?:off[ -]?duty|sleeper(?:[ -]?berth)?|driving|on[ -]?duty(?: \(?not driving\)?| \(?nd\)?)?|personal (?:conveyance|use)|yard moves?|off|sb|d|dr|on|pc|ym|lenkzeit|lenken|ruhezeit|bereitschaft|andere arbeiten|sonstige arbeit)$/i, DUTY_KINDS = 3;
/** The column of whoever's duty each row tells, where a table is such a logbook. */
function dutyOf(names: readonly string[], rows: readonly string[][], step: string | undefined, resource: string | undefined): string | null {
  const at = step === undefined ? -1 : names.indexOf(step), said = at < 0 ? [] : rows.map((row) => cellOf(row, at)).filter(Boolean);
  if (said.length < 10 || new Set(said).size < DUTY_KINDS || said.filter((value) => DUTY.test(value)).length < said.length * 0.9) return null;
  const filled = (name: string) => rows.filter((row) => cellOf(row, names.indexOf(name))).length >= rows.length * 0.9;
  return [resource, ...names].find((name): name is string => name !== undefined && name !== step && names.includes(name) && personNamed(name) && filled(name)) ?? null;
}
export const hasAWay = (name: string): boolean => HAS_A_WAY.test(plain(name));
/** What does the steps of its cases itself, where nobody else is named. */
const DOES_STEPS = /(^|[^a-z])(device|gerat|machine|maschine|anlage|equipment|asset|sensor|vehicle|fahrzeug|truck|robot)([^a-z]|$)/;
/** Whether a column names who or what does the steps of its cases: a person or a machine. */
export const doesSteps = (name: string): boolean => personNamed(name) || machineNamed(name) || DOES_STEPS.test(plain(name));
/** What an event was done with or on: never a case, though it comes back too. */
const PART_OF_STEP = /(^|[^a-z])(application|app|program|programm|anwendung|software|window|fenster|screen|page|seite|url|path|view|site|menu|button|element|ip|address|adresse|category|kategorie|type|typ|art|level|ebene|severity|priority|source|quelle|provider|channel|kanal|module|modul|object|browser|os|platform|country|city|room|raum|door|location)([^a-z]|$)/;

const ADDRESS_NAME = /(^|[^a-z])(ip|ip[ _-]?address|user[ _-]?agent)([^a-z]|$)/;

/** So many values, nearly all of which say one thing, name no steps. */
const MANY_VALUES = 8, NEARLY_ALL = 0.8;

const cellOf = (row: readonly string[], at: number) => (row[at] ?? "").trim();

/**
 * Whether a column's values each stand for one step, as an event's number does: the rows of one value all say the same.
 * Round LM-C323: unless that is nearly the same for all of them: most loans are paid each month ("00"), and were taken for the names of steps, so that each day was a case.
 */
function namesStep(rows: readonly string[][], index: number, step: number): boolean {
  const seen = new Map<string, { rows: number; steps: Set<string> }>();
  for (const row of rows) {
    const value = cellOf(row, index);
    if (!value) continue;
    let held = seen.get(value);
    if (!held) seen.set(value, held = { rows: 0, steps: new Set() });
    held.rows++; held.steps.add(cellOf(row, step));
  }
  const several = [...seen.values()].filter((held) => held.rows >= 3);
  if (several.length < 3 || several.filter((held) => held.steps.size > 1).length > several.length * 0.1) return false;
  const said = new Map<string, number>();
  for (const { steps } of several) for (const step of steps) said.set(step, (said.get(step) ?? 0) + 1);
  return several.length < MANY_VALUES || Math.max(...said.values()) < several.length * NEARLY_ALL;
}

/** Whether a column holds long numbers and nothing else. */
const numbersOnly = (rows: readonly string[][], at: number) => rows.every((row) => /^(?:\d{5,})?$/.test(cellOf(row, at)));

/**
 * Whose events a table holds where none of its columns is a case: a column, or null for the table as a whole. Undefined
 * where it has a case, as `roles` were guessed.
 */
export function comingsColumn(names: readonly string[], rows: readonly string[][], roles: { caseColumn?: string; activityColumn?: string; timestampColumn?: string; resourceColumn?: string }): string | null | undefined {
  const { caseColumn, activityColumn, timestampColumn } = roles;
  if (!timestampColumn || rows.length < 10 || names.some((name) => /^Column \d+$/.test(name)) || changeLogColumns(names, rows)) return undefined;
  if (caseColumn && !comesBack(caseColumn)) {
    const at = names.indexOf(caseColumn), step = activityColumn ? names.indexOf(activityColumn) : -1;
    if (at < 0) return undefined;
    const code = step >= 0 && step !== at && namesStep(rows, at, step);
    // "Application" is a loan's or the program in front: of the latter there are a few. Round LM-C312: and none is called "15000137", however few of
    // them the first rows hold ("application_number" of a patent office, a dozen steps each: its examiners were the cases).
    const kinds = new Set(rows.map((row) => cellOf(row, at)).filter(Boolean)).size, few = kinds <= 20 && kinds <= rows.length * 0.1 && !numbersOnly(rows, at);
    if (!code && (!PART_OF_STEP.test(plain(caseColumn)) || numberedValues(rows, at) || servedIds(rows, at) || (caseNamed(caseColumn) || subjectNamed(caseColumn)) && !few)) return undefined;
  }
  const filled = (name: string) => { const at = names.indexOf(name), held = rows.map((row) => cellOf(row, at)).filter(Boolean); return held.length >= rows.length * 0.9 && new Set(held).size < held.length * 0.7; };
  if (caseColumn && comesBack(caseColumn)) return caseColumn;
  const people = [roles.resourceColumn, ...names.filter((name) => comesBack(name))].filter((name): name is string => name !== undefined && name !== activityColumn && filled(name));
  return people[0] ?? null;
}

const VISIT_ID = /(^|[^a-z])(?:session|visit|sitzung|besuch|sesion|sessione)(?:[ ._-]?(?:id|no|nr|number|nummer|key|guid|uuid))?$/;
/**
 * Round LM-C309: a column that names each visit already ("session_id" of a shop's clicks beside "user_id"). The clicks were parted at the
 * pauses of each user, and it was said that no column names a case.
 */
function visitColumn(names: readonly string[], rows: readonly string[][], of: string | null, step: string | undefined): string | undefined {
  const who = of === null ? -1 : names.indexOf(of);
  return names.find((name, at) => {
    if (at === who || name === step || !VISIT_ID.test(plain(name.trim()))) return false;
    const whose = new Map<string, string>();
    for (const row of rows) { const id = cellOf(row, at), user = who < 0 ? "" : cellOf(row, who); if (!id) continue; if ((whose.get(id) ?? user) !== user) return false; whose.set(id, user); }
    const filled = rows.filter((row) => cellOf(row, at)).length;
    return filled >= rows.length * 0.95 && whose.size * 1.5 <= filled && whose.size > 1;
  });
}

/** A computer's own log, as the Windows Event Viewer and PowerShell export it: what happened is a program's event by its number. */
export function eventNumberColumns(names: readonly string[]): { source: string; number: string } | null {
  const find = (pattern: RegExp) => names.find((name) => pattern.test(plain(name.trim())));
  const source = find(/^(source|quelle|origine|origen|provider ?name|source ?name)$/), number = find(/^(event ?id|ereignis-?id|id de l.evenement|id\. del evento|id de evento)$/) ?? (names.some((name) => /^(provider ?name|level ?display ?name)$/.test(plain(name))) ? find(/^id$/) : undefined);
  return source && number ? { source, number } : null;
}

/** The start of a large file, up to the end of a line. */
async function startOf(file: File, size = READ_AHEAD): Promise<File> {
  if (file.size <= size) return file;
  const text = await file.slice(0, size).text();
  return new File([text.slice(0, text.lastIndexOf("\n") + 1)], file.name, { type: file.type });
}

/** "2025-03-01T08:12:00+01:00": an hour, in ms. */
const zoneOf = (text: string): number => { const found = /\d[ T]?\d*:\d\d(?::\d\d(?:[.,]\d+)?)? ?([+-])(\d\d):?(\d\d)?$/.exec(text); return found ? (found[1] === "-" ? -1 : 1) * (Number(found[2]) * 60 + Number(found[3] ?? 0)) * MINUTE : 0; };

function* comingsSlices(records: readonly string[], names: readonly string[], delimiter: string, columns: VisitColumns, step?: string): Slices<Comings> {
  const place = (name: string) => names.indexOf(name), of = columns.of === null ? -1 : place(columns.of), what = step === undefined ? -1 : place(step);
  const time = typeof columns.time === "string" ? [place(columns.time)] : columns.time.map(place), begins = columns.start === undefined ? -1 : place(columns.start), beside = (columns.with ?? []).map(place);
  const text = (row: readonly string[]) => time.length > 1 ? joinedDayClock(cellOf(row, time[0]), cellOf(row, time[1])) : cellOf(row, time[0]);
  const events: { of: string; from: number; to: number; zone: number; row: number; step: string }[] = [];
  // Rows from all over the table: its first thousand may all be of days up to the twelfth.
  const sample = Array.from({ length: Math.min(1000, records.length) }, (_, index, every = Math.max(1, records.length / 1000)) => csvHeaderNames(records[Math.floor(index * every)], delimiter));
  const dayFirst = dayFirstColumn(sample.map(text)), convert = time.length === 1 ? timeColumnRewrite(sample, time[0])?.convert : undefined;
  let clock = false;
  yield* inChunks(records.length, (from, to) => {
    const rows = records.slice(from, to).map((record) => csvHeaderNames(record, delimiter));
    const at = (value: string) => value ? parseStartTime(convert?.(value) ?? value, dayFirst) : NaN;
    rows.forEach((row, index) => {
      const who = of < 0 ? "" : beside.length ? joinedCaseId([of, ...beside].map((at) => cellOf(row, at))) : cellOf(row, of), said = text(row), end = at(said), start = begins < 0 ? NaN : at(cellOf(row, begins));
      // A step still running has its start alone.
      const last = Number.isFinite(end) ? end : start;
      if (of >= 0 && !who || !Number.isFinite(last)) return;
      const zone = zoneOf(said);
      if ((last + zone) % DAY) clock = true;
      events.push({ of: who, from: Number.isFinite(start) && start <= last ? start : last, to: last, zone, row: from + index, step: what < 0 ? "" : cellOf(row, what) });
    });
  });
  const by = new Map<string, typeof events>();
  yield* inChunks(events.length, (from, to) => { for (const event of events.slice(from, to)) { const list = by.get(event.of); if (list) list.push(event); else by.set(event.of, [event]); } });
  const groups: Comings["groups"] = [], lists = [...by];
  yield* inChunks(lists.length, (from, to) => {
    for (const [who, list] of lists.slice(from, to)) {
      list.sort((a, b) => a.from - b.from || a.row - b.row);
      groups.push({ of: who, from: list.map((event) => event.from), to: list.map((event) => event.to), zone: list.map((event) => event.zone), rows: list.map((event) => event.row), steps: what < 0 ? [] : list.map((event) => event.step) });
    }
  });
  return { groups, clock, rows: records.length };
}

/** When each user (machine, visitor) of a table came; of a large file, its first part unless `whole`. */
export async function readComings(file: File, delimiter: string, columns: VisitColumns, step?: string, whole = false): Promise<Comings> {
  const records: string[] = [];
  let names: string[] = [];
  await forEachPieceOf(whole ? file : await startOf(file), (text) => { const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY); if (!names.length) names = csvHeaderNames(header, delimiter); for (const row of rows) records.push(row); });
  return inSlices(comingsSlices(records, names, delimiter, columns, step));
}

/** Where a group's cases start, as places in its lists. */
export function pauseStarts(group: Comings["groups"][number], pause: number): number[] {
  const out = [0];
  const day = (i: number) => Math.floor((group.from[i] + group.zone[i]) / DAY);
  let until = group.to[0];
  for (let i = 1; i < group.from.length; i++) {
    if (pause === EACH_DAY ? day(i) !== day(i - 1) : group.from[i] - until > pause * MINUTE) out.push(i);
    until = Math.max(until, group.to[i]);
  }
  return out;
}

/** How many cases a pause makes. */
export const casesByPause = ({ groups }: Comings, pause: number): number => groups.reduce((sum, group) => sum + pauseStarts(group, pause).length, 0);

/**
 * Round OV: the pauses worth offering: of those that make as many cases as a shorter one, as "with each day" or as no pause
 * at all, only one is named. A log whose times are days listed ten pauses of minutes and hours, each with the same 95,510
 * cases. `chosen` stays in the list; without counts all are offered.
 */
export function pausesOffered(cases: ReadonlyMap<number, number> | null | undefined, whole: number | undefined, chosen?: number): number[] {
  if (!cases) return [...PAUSES];
  const told = new Set([whole, cases.get(EACH_DAY)]);
  return PAUSES.filter((pause) => { const made = cases.get(pause), again = told.has(made); told.add(made); return !again || pause === chosen; });
}

/**
 * The pause that parts the bursts: hardly any pause is about that long, many are shorter and some longer. Null where the
 * pauses are of every length, or where nobody comes back and does the same again.
 */
export function likelyPause({ groups, clock }: Comings): number | null {
  const gaps: number[] = [];
  let events = 0, kinds = 0;
  for (const group of groups) {
    let until = group.to[0];
    for (let i = 1; i < group.from.length; i++) { gaps.push(Math.max(0, group.from[i] - until) / MINUTE); until = Math.max(until, group.to[i]); }
    if (group.steps.length) { events += group.steps.length; kinds += new Set(group.steps).size; }
  }
  // Each step once for everyone (what a new employee is given): one case each, however long the waits.
  if (gaps.length < 10 || events && events < kinds * SELDOM) return null;
  const found = PAUSES.filter((pause) => clock || pause >= 1440).flatMap((pause) => {
    const near = gaps.filter((gap) => gap > pause / 2 && gap <= pause * 2).length / gaps.length, longer = gaps.filter((gap) => gap > pause).length;
    return near <= 0.05 && longer >= Math.max(2, gaps.length * 0.01) && longer <= gaps.length * 0.5 && longer >= groups.length * 0.5 ? [{ pause, near }] : [];
  });
  const least = Math.min(...found.map(({ near }) => near)), far = (pause: number) => Math.abs(Math.log(pause / USUAL));
  return found.filter(({ near }) => near <= least + 0.005).sort((a, b) => far(a.pause) - far(b.pause))[0]?.pause ?? null;
}

/** Whether whoever comes does (nearly) every step a single time, and several of them. */
function eachStepOnce({ groups }: Comings): boolean {
  const events = groups.reduce((sum, { steps }) => sum + steps.length, 0), kinds = groups.reduce((sum, { steps }) => sum + new Set(steps).size, 0);
  return groups.length >= 5 && events >= 2 * groups.length && events < kinds * 1.1;
}

/** The rest between two shifts, which few of a time clock's pauses are about as long as: eight hours, twelve where shifts without a break are eight themselves, or four. */
function shiftPause({ groups }: Comings): number {
  const gaps = groups.flatMap((group) => group.from.slice(1).map((from, i) => (from - group.to[i]) / MINUTE)), near = (pause: number) => gaps.filter((gap) => gap > pause / 1.25 && gap <= pause * 1.25).length;
  return [480, 720, 240].sort((a, b) => near(a) - near(b))[0];
}

/** Of a table, this much is read to see whether its numbers start over. */
const NUMBERS_AHEAD = 4 << 20;
/** How often numbers start over at least, and which share of them comes after the one before it. */
const OVER_AGAIN = 2, IN_TURN = 0.85;
/**
 * Round LM-C218: the pause after which a number is another case's: a kitchen's tickets and a clinic's walk-ins are counted from
 * 1 again every day, a counter goes round from 1 to 99. All of October's tickets "17" were one case of 59 days, whose way led
 * from "Paid" back to "Order placed". Parted at the pause that hardly any is about as long as, the numbers go up one by one
 * from case to case and start over now and then; those of cases that wait long do not.
 */
export function numbersStartOver(comings: Comings): number | null {
  const { groups, clock } = comings, gaps: number[] = [];
  for (const group of groups) { let until = group.to[0]; for (let at = 1; at < group.from.length; at++) { gaps.push(Math.max(0, group.from[at] - until) / MINUTE); until = Math.max(until, group.to[at]); } }
  if (groups.length < 5 || gaps.length < 10) return null;
  const sorted = gaps.sort((a, b) => a - b), over = (minutes: number) => { let low = 0, high = sorted.length; while (low < high) { const middle = (low + high) >> 1; if (sorted[middle] > minutes) high = middle; else low = middle + 1; } return sorted.length - low; };
  const found = PAUSES.filter((pause) => clock || pause >= 1440).map((pause) => ({ pause, near: over(pause / 2) - over(pause * 2) })).filter(({ pause, near }) => near <= sorted.length * 0.05 && over(pause) >= groups.length * 0.5).sort((a, b) => a.near - b.near || a.pause - b.pause);
  for (const { pause } of found) if (inTurn(comings, pause)) return pause;
  return null;
}

/** Round LM-C311: a name given again: what stands under it ends for this long at least, so many times as long as it ever paused before, and for this part of the names. */
const GIVEN_AGAIN = 90 * 1440, FAR_LONGER = 10, NAMES_AGAIN = 0.1;
const A_NAME = /(?:^|[^a-z])name$/;
/**
 * Round LM-C311: the pause after which a name is another case's. Storms are called Ana, Bill and Claudette again every six years, and all storms "Ana" since
 * 1979 were one case of 42 years. Each lasts for days with a row every six hours, and nothing lies between that and the years until the next one.
 */
export function namesGivenAgain({ groups }: Comings): number | null {
  const gaps: number[] = [];
  let again = 0;
  for (const group of groups) {
    let until = group.to[0], long = false;
    for (let at = 1; at < group.from.length; at++) { const gap = Math.max(0, group.from[at] - until) / MINUTE; gaps.push(gap); long ||= gap >= GIVEN_AGAIN; until = Math.max(until, group.to[at]); }
    if (long) again++;
  }
  const within = gaps.reduce((most, gap) => gap < GIVEN_AGAIN && gap > most ? gap : most, 0), between = gaps.reduce((least, gap) => gap >= GIVEN_AGAIN && gap < least ? gap : least, Number.POSITIVE_INFINITY);
  if (groups.length < 5 || again < Math.max(2, groups.length * NAMES_AGAIN) || !within || between < within * FAR_LONGER) return null;
  return PAUSES.find((pause) => pause >= 1440 && pause >= within * 2 && pause < between) ?? null;
}

/** Whether the cases a pause makes are numbered one after the other, over and over. */
function inTurn({ groups }: Comings, pause: number): boolean {
  const cases = groups.flatMap((group) => { const said = HANDED_OUT.exec(group.of); return said ? pauseStarts(group, pause).map((at) => ({ of: said[1], number: Number(said[2]), from: group.from[at], step: group.steps[at] })) : []; }).sort((a, b) => a.from - b.from || a.number - b.number);
  if (cases.length < groups.length * 1.5) return false;
  // Letters may have a counter each ("A017", "B004") or one together.
  return [true, false].some((apart) => {
    const last = new Map<string, number>(), rounds = new Map<string, number>(), came = new Map<string, number>();
    let next = 0, up = 0, again = 0, back = 0, due = 0;
    for (const { of, number } of cases) {
      const key = apart ? of : "", before = last.get(key);
      last.set(key, number);
      if (before !== undefined && number <= 3 && before > 3) rounds.set(key, (rounds.get(key) ?? 0) + 1);
      // A number comes back once the count began anew: parted at a pause within its case, it comes back at once.
      const round = rounds.get(key) ?? 0, seen = came.get(`${of} ${number}`);
      if (seen !== undefined) { back++; if (round > seen) due++; }
      came.set(`${of} ${number}`, round);
      if (before === undefined) continue;
      next++;
      // Two that came at about the same moment may stand the other way round.
      if (Math.abs(number - before) <= 3 && number !== before) up++;
      else if (number <= 3 && before > 3) { up++; again++; }
    }
    return next > 0 && again >= OVER_AGAIN && up >= next * IN_TURN && due >= back * IN_TURN;
  });
}

/** Whether a case column holds numbers that may start over, by a part of its rows. */
const handedOut = (names: readonly string[], rows: readonly string[][], column: string | undefined): boolean => {
  const at = column === undefined ? -1 : names.indexOf(column), values = at < 0 ? [] : rows.map((row) => cellOf(row, at)).filter(Boolean);
  return values.length >= 10 && values.filter((value) => HANDED_OUT.test(value)).length >= values.length * 0.98;
};

const unit = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** "30 minutes", "4 hours", "7 days". */
export const pauseText = (pause: number): string => pause < 60 ? unit(pause, "minute") : pause < 1440 ? unit(pause / 60, "hour") : unit(pause / 1440, "day");
/** "after 30 minutes without an event", "with each day". */
export const newCaseText = (pause: number): string => pause === EACH_DAY ? "with each day" : `after ${pauseText(pause)} without an event`;

const two = (value: number) => String(value).padStart(2, "0");
/** "2025-03-01 08:12", on the clock the table is written in. */
export const startText = (at: number, day: boolean) => { const date = new Date(at); return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}${day ? "" : ` ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`}`; };

/** The name of each row's case: whose events they are and when they begin ("Anna Kern 2025-03-01 08:12"). */
export function* visitNames({ groups, clock, rows }: Comings, pause: number): Slices<string[]> {
  const out = new Array<string>(rows).fill("");
  yield* inChunks(groups.length, (from, to) => {
    for (const group of groups.slice(from, to)) {
      const begins = pauseStarts(group, pause);
      begins.forEach((first, index) => {
        const name = `${group.of ? `${group.of} ` : ""}${startText(group.from[first] + group.zone[first], pause === EACH_DAY || !clock)}`, end = begins[index + 1] ?? group.rows.length;
        for (let i = first; i < end; i++) out[group.rows[i]] = name;
      });
    }
  });
  return out;
}

/** Whose cases, and after what pause a new one starts (undefined: none is taken by itself), for a table without a case of its own. */
export interface VisitGuess { of: string | null; pause: number | undefined; comings: Comings; roles: Partial<Record<"caseColumn" | "activityColumn" | "timestampColumn" | "resourceColumn" | "lifecycleColumn", string>>; /** Read with the activity ("EventLog - 6005"). */ second?: string; /** Round LM-C218: the case column's numbers start over. */ again?: boolean | "name"; }

/**
 * How a table without a case is read, or null for one that has a case. `again` guesses the columns of a table: with the
 * cases made as a column of it, the step is told by how it moves within them.
 */
export async function guessedVisits(file: File, delimiter: string, names: readonly string[], rows: readonly string[][], roles: VisitGuess["roles"], columns: Omit<VisitColumns, "of"> | null,
  again: (names: readonly string[], rows: readonly string[][]) => VisitGuess["roles"]): Promise<VisitGuess | null> {
  // Round OT: a mail is told by its reader and its mailing (guessedCaseBeside), not by pauses.
  if (mailColumns(names, rows)) return null;
  if (columns && roles.caseColumn && roles.activityColumn && handedOut(names, rows, roles.caseColumn)) {
    const start = await readComings(await startOf(file, NUMBERS_AHEAD), delimiter, { ...columns, of: roles.caseColumn }, roles.activityColumn), pause = numbersStartOver(start);
    if (pause !== null) return { of: roles.caseColumn, pause, comings: start, roles: { ...roles }, again: true };
  }
  if (columns && roles.caseColumn && roles.activityColumn && A_NAME.test(plain(roles.caseColumn).trim()) && !personNamed(roles.caseColumn) && !comesBack(roles.caseColumn)) {
    const all = await readComings(file, delimiter, { ...columns, of: roles.caseColumn }, roles.activityColumn), pause = namesGivenAgain(all);
    if (pause !== null) return { of: roles.caseColumn, pause, comings: all, roles: { ...roles }, again: "name" };
  }
  const duty = columns && dutyOf(names, rows, roles.activityColumn, roles.resourceColumn), of = duty ? duty : columns ? comingsColumn(names, rows, roles) : undefined;
  if (of === undefined || !columns) return null;
  const computer = eventNumberColumns(names), comings = await readComings(file, delimiter, { ...columns, of }, computer?.source ?? roles.activityColumn);
  // Round LM-C309: a company car's trips are a way from place to place each day.
  const own = !duty && roles.caseColumn === of, found = duty ? EACH_DAY : own && tripRoles(names, rows)?.caseColumn === of ? EACH_DAY : own && punches(rows, roles.activityColumn ? names.indexOf(roles.activityColumn) : -1) ? shiftPause(comings) : own && of !== null && hasAWay(of) ? null : likelyPause(comings);
  // Nothing better than the column guessed; an event's number is worse than the days, though.
  const code = !!computer || roles.caseColumn === undefined || !own && !!roles.activityColumn && namesStep(rows, names.indexOf(roles.caseColumn), names.indexOf(roles.activityColumn));
  // Round LM-C163: users who each go through every step once ("signup", "email_verified", "subscribed") are the cases: by days "subscribed" stood alone.
  if (found === null && !own && of !== null && roles.caseColumn === undefined && eachStepOnce(comings)) return { of, pause: undefined, comings, roles: { ...roles, caseColumn: of, resourceColumn: roles.resourceColumn === of ? undefined : roles.resourceColumn } };
  const pause = found ?? (own || !code || casesByPause(comings, EACH_DAY) < 2 ? undefined : EACH_DAY);
  // Round LM-C111: users who each came once are the cases all the same, not the address they came from (Auth0's logs).
  if (pause === undefined && !own && of !== null && roles.caseColumn !== undefined && ADDRESS_NAME.test(plain(roles.caseColumn))) return { of, pause, comings, roles: { ...roles, caseColumn: of, resourceColumn: roles.resourceColumn === of ? undefined : roles.resourceColumn } };
  if (pause === undefined) return own ? { of, pause, comings, roles } : null;
  const visit = visitColumn(names, rows, of, roles.activityColumn);
  if (visit !== undefined) return { of, pause: undefined, comings, roles: { ...roles, caseColumn: visit, resourceColumn: roles.resourceColumn === visit || roles.resourceColumn === of ? undefined : roles.resourceColumn } };
  const ids = wholly(visitNames(comings, pause)), named = "case_id", withCases = again([...names, named], rows.map((row, at) => [...names.map((_, index) => row[index] ?? ""), ids[at] ?? ""]));
  const read: VisitGuess["roles"] = { ...withCases, caseColumn: of ?? WHOLE_TABLE, timestampColumn: roles.timestampColumn };
  if (read.activityColumn === of || !read.activityColumn) read.activityColumn = roles.activityColumn;
  // Round LM-C94: a machine too: the Resources view named nobody.
  if (of !== null && doesSteps(of)) read.resourceColumn ??= of;
  if (read.resourceColumn === read.activityColumn) delete read.resourceColumn;
  if (computer) read.activityColumn = computer.source;
  return { of, pause, comings, roles: read, ...(computer ? { second: computer.number } : {}) };
}

/** What is said of the cases made: 'each case is a run of events of one “User”; a new one starts after 30 minutes without an event'. */
export const visitsText = (of: string | null, pause: number): string =>
  `each case is ${pause === EACH_DAY ? "a day" : "a run of events"}${of === null ? "" : ` of one “${of}”`}; a new one starts ${newCaseText(pause)}`;

/** The table with a column more, the case each row belongs to. */
export async function fileWithVisits(file: File, delimiter: string, columns: VisitColumns, pause: number): Promise<{ file: File; column: string }> {
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()), delimiter), ids = await inSlices(visitNames(await readComings(file, delimiter, columns, undefined, true), pause));
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  let column = "case";
  for (let next = 2; taken.has(column); next++) column = `case ${next}`;
  const cell = (value: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    // A row cut short keeps the new column in its place.
    const short = at && names.length > 1 ? names.length - csvHeaderNames(record, delimiter).length : 0;
    return record + delimiter.repeat(Math.max(1, short + 1)) + cell(at ? ids[row++] ?? "" : column);
  }).join("\n") + "\n");
  return { file: written, column };
}
