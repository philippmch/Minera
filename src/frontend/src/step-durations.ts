// How long each step takes and how long cases wait between steps, when the
// log records when a step started as well as when it ended (round KU): a
// start column beside the end time (an export with "Start Time" and "End
// Time"), or start and complete lifecycle events (XES logs such as BPIC
// 2012). Without start times a log only tells the time between two ends,
// which mixes the work of the next step into the wait before it.
import { cellAt, eventsIn, LeanTrace, stepsIn, type LeanCases } from "./lean-cases";
import { isNoStart, roomForTimes } from "./log-clock";
import { looseTimeText } from "./loose-times";
import type { MineraExport, Trace } from "./types";
import { calendarSeconds, parseTime, type CaseDuration, type Measure } from "./timing-overview";
import { caseSpan, eventTimes, namedMonthDate } from "./attribute-breakdown";
import { caseLevelDate, plannedColumnName } from "./csv-column-guess";
import { KIND_TIME } from "./kinds-time";
import { followOneAnother } from "./csv-step-spans";
import { timeColumnRewrite } from "./csv-date-time";
import { inChunks, sharedSlices, wholly, type Slices } from "./slices";
import { ascending } from "./sorted";

/** Where a log's step start times come from. */
export type StartSource =
  | { kind: "lifecycle" }
  | { kind: "column"; key: string; dayFirst: boolean };

// Round LM-C341: "TRNBEG" beside "TRNEND", as a warehouse's database (Blue Yonder) heads the begin and the end of a task.
// Round LM-C38: "von"/"from" as words ("Datum Von", the start of a step whose end is "Datum Bis").
export const START_NAME = /(?:^|[^a-z])in(?:[ _-]?(?:time|date|ts|dt|at|timestamp|date[ _-]?time))?$|^intime$|arriv|(?:^|[^a-z])ata$|admi(?:t|ssion)|entered|start|begin|beginn|anfang|(?:^|[^a-z])[a-z]{2,4}beg$|opened|created|(?:^|[^a-z])create[ _-]?(?:date|time|d?ts?)?$|received|eingang|in[ií]cio|inizio|d[eé]but|aanvang|anmeld|check[ _-]?in(?:[^a-z]|$)|log[ _-]?in(?:[^a-z]|$)|rozpocz|pocz[aą]tek|activat|assigned?[ _-]?(?:on|at|date|time)|(?:^|[^a-z])(?:von|from)(?:[^a-z]|$)/i;
/**
 * Round LM-C186: and as the tables of other countries head the time someone or something came in, or a step began, without
 * accents: "Aufnahme", "Zugang", "Ankunft", "Entrada", "Arrivée", "Opname", "Indlagt", "Przyjęcie", "Начало", "開始".
 */
const START_WORD = new RegExp([
  String.raw`(?<!\p{L})(?:aufnahme|zugang|ankunft|eintritt|ubernahme|einfahrt|beladen|gestartet|begonnen|start(?:zeit|tid)|entree|arrivee|entrada|chegada|ingreso|llegada|ingresso|arrivo|entrata|opname|binnenkomst|aankomst|gestart|ankomst|indlagt|innlagt|inskriven|inskrivning|borjan|borjade|startad|pabegyndt|przyjecie|przyjazd|wejscie|od|prijem|prijezd|zacatek|zahajeni|alkoi|aloitus|alkaa|saapui|saapumis\p{L}*|kezdes|kezdete|erkezes|felvetel|intrare|inceput|sosire|giris|baslangic|baslama|varis|αρχη|εναρξη|εισοδος|αφιξη|начало|поступил\p{L}*|поступление|приход|прибытие|вход|початок|clocked on|clock on|came in|moved in|picked up|checked in|docked)(?!\p{L})`,
  "开始|開始|入院|入住|入场|入場|进入|到达|到着|着工|시작|입원|입실|도착|البداية|البدء|الدخول|الوصول|כניסה|התחלה|הגעה"].join("|"), "u");
const unaccented = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/ı/g, "i");
const startNames = new Map<string, boolean>();
/** Whether a column's name says that it holds when something began; whether it does is for its values to say. */
export function startNamed(name: string): boolean {
  let known = startNames.get(name);
  if (known === undefined) {
    if (startNames.size > 5000) startNames.clear();
    startNames.set(name, known = START_NAME.test(name) || START_WORD.test(unaccented(name)));
  }
  return known;
}
/** Round LM-C236: when somebody took on the task of a work list ("Accepted Time" beside "Assigned Time"): the work begins there, the wait for them before it. */
const TAKEN_ON = /^(?:task[ _-]?)?(?:(?:accepted|claimed|taken|picked[ _-]?up)[ _-]?(?:time|date|at|on|timestamp|date[ _-]?time)|claim[ _-]?time)_?(?: \(start\))?$/i;
/** Round LM-C334: a work list's "Opened" beside its "Created": the one says when somebody took the task up, the other since when it lay there. */
const OPENED = /^(?:(?:task|activity|item)[ _-]?)?(?:first[ _-]?)?opened(?:[ _-]?(?:time|date|at|on|timestamp|date[ _-]?time))?$/i;
/** Round LM-C317: when somebody was asked for a yes ("Date-Time Sent for Approval" beside "Last Date-Time Modified", Business Central): from then on it waits for them. */
const SENT_FOR = /(?:^|[^a-z])(?:sent|submitted|forwarded|routed|assigned)[ _-](?:for|to)[ _-](?:approval|approver|review|reviewer|decision|signature)(?:[^a-z]|$)/i;
export const takenUpNamed = (name: string): boolean => TAKEN_ON.test(name.trim());
/** Whether a column may hold when the step of its own row began. */
export const stepStartNamed = (name: string): boolean => startNamed(name) || TAKEN_ON.test(name.trim()) || SENT_FOR.test(name);
export const LIFECYCLE_START = /^start$/i;
export const LIFECYCLE_COMPLETE = /^(complete|completed|end|finish|finished)$/i;

// Round LM-C183: "05-01-2026 03.56", as Danish and Finnish files have the hour: unread here, the order of day and month was not
// seen from the column, and from the thirteenth on the starts of a log's steps were lost.
const NUMERIC_DATE = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})(?:[ T,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:[.,]\d+)?)?\s*([AaPp])?\.?[Mm]?\.?)?$/;

const YEAR_FIRST = /^\d{4}-/;

const NAMED_CLOCK = /^[ T,]*(?:(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:([ap])\.?m\.?)?)?$/i;

/**
 * Round LM-C62: a start with its month by name ("20/Mar/25 12:57 PM", as Jira writes its times) on the clock the
 * log's own times are read on; Date.parse read it in the browser's zone, hours past the step's end, so the starts
 * were not seen. Null for another form (one with a zone goes to parseTime).
 */
function namedStartTime(text: string): number | null {
  if (/^\d{4}/.test(text)) return null;
  const named = namedMonthDate(text), clock = named && NAMED_CLOCK.exec(named.rest);
  if (!named || !clock) return null;
  const hour = Number(clock[1] ?? 0), minute = Number(clock[2] ?? 0), seconds = Number(clock[3] ?? 0);
  if (named.day < 1 || named.day > 31 || minute > 59 || seconds > 59 || hour > (clock[4] ? 12 : 23)) return null;
  return Date.UTC(named.year, named.month - 1, named.day, clock[4] ? hour % 12 + (/p/i.test(clock[4]) ? 12 : 0) : hour, minute, seconds);
}

/**
 * A time cell as milliseconds on the same clock as parseTime reads the log's
 * own timestamps (ISO text, or a time with no zone read as local, like the
 * timestamps Minera sends). Numeric dates other than year-first ("05.03.2024
 * 14:10", "3/5/2024 2:10 PM") are read day-first or month-first as the
 * column says.
 */
export function parseStartTime(text: string, dayFirst: boolean): number {
  const time = readStartTime(text, dayFirst);
  return isNoStart(time) ? NaN : time;
}
const NO_START = /(?:^|\D)(?:000[01]|1753|1899|190[01])(?:\D|$)/;
/** Whether a cell holds the date a program writes where nobody has begun yet (log-clock.ts). */
const saysNoStart = (cell: string, dayFirst: boolean) => NO_START.test(cell) && Number.isNaN(parseStartTime(cell, dayFirst));
function readStartTime(text: string, dayFirst: boolean): number {
  const trimmed = text.trim();
  // Round NI: a year first ("2022-01-03 12:21:00") is no day first and names no month.
  if (YEAR_FIRST.test(trimmed)) { const time = parseTime(trimmed); if (Number.isFinite(time)) return time; }
  const numeric = NUMERIC_DATE.exec(trimmed);
  if (!numeric) {
    const time = namedStartTime(trimmed) ?? parseTime(trimmed);
    if (Number.isFinite(time)) return time;
    // Round LM-C68: "Mo, 03.02.2025 um 08:05 Uhr", as the log's own times are read before it opens.
    const loose = looseTimeText(trimmed, dayFirst);
    return loose === null ? time : parseTime(loose);
  }
  const [, a, , b, y, h, m, s, ampm] = numeric;
  const first = Number(a), second = Number(b);
  const [day, month] = dayFirst ? [first, second] : [second, first];
  if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  let year = Number(y);
  if (y.length === 2) year += year < 70 ? 2000 : 1900;
  let hour = h ? Number(h) : 0;
  if (ampm) {
    if (hour > 12) return NaN;
    const pm = ampm.toLowerCase() === "p";
    hour = hour % 12 + (pm ? 12 : 0);
  }
  // Round LM-C39: the instant at once, as parseTime reads the ISO text of these fields (a day past the month's end
  // runs on into the next, 24:00 is the next midnight): a million starts 1.4 -> 0.3 s.
  const minute = m ? Number(m) : 0, seconds = s ? Number(s) : 0;
  if (minute > 59 || seconds > 59 || hour > 24 || (hour === 24 && (minute || seconds))) return NaN;
  return Date.UTC(year, month - 1, day, hour, minute, seconds);
}

/** Whether numeric dates in these cells are day-first: dots ("05.03.2024"), or a first number over 12 somewhere. */
export function dayFirstColumn(cells: readonly string[]): boolean {
  let dots = 0, firstOver = 0, secondOver = 0;
  for (const cell of cells) {
    const match = NUMERIC_DATE.exec(cell.trim());
    if (!match) continue;
    if (match[2] === ".") dots++;
    if (Number(match[1]) > 12) firstOver++;
    if (Number(match[3]) > 12) secondOver++;
  }
  if (firstOver && !secondOver) return true;
  if (secondOver && !firstOver) return false;
  return dots > 0;
}

/** Whether these cells say by themselves which number is the day: one over 12, or dots between them; null where they do not. */
const orderSaid = (cells: readonly string[]): boolean | null => dayFirstColumn(cells) || (cells.some((cell) => { const match = NUMERIC_DATE.exec(cell.trim()); return match && Number(match[3]) > 12; }) ? false : null);
const ordersKnown = new WeakMap<readonly Trace[], Map<string, boolean | null>>();
/**
 * Round LM-C331: which number of a column's dates is the day, where its first cells are all of days before the 13th: the first later one says it. Null
 * where none does, as in the first week of a log that a filter keeps.
 */
function dayFirstFurther(traces: readonly Trace[], key: string, cells: readonly string[]): boolean | null {
  const first = orderSaid(cells);
  if (first !== null || !cells.some((cell) => NUMERIC_DATE.test(cell.trim()))) return first ?? false;
  let known = ordersKnown.get(traces);
  if (!known) ordersKnown.set(traces, known = new Map());
  let said = known.get(key);
  if (said === undefined) {
    said = null;
    outer: for (const trace of traces) for (const event of trace.events) {
      const cell = cellAt(event, key), order = cell ? orderSaid([cell]) : null;
      if (order !== null) { said = order; break outer; }
    }
    known.set(key, said);
  }
  return said;
}

/** The part of the rows in which a task must have been taken up after it came. */
const AFTER = 0.95;
/**
 * Round LM-C334: whether what is headed as the start only says when a task came, as another column says when somebody took it up (Flowable's and
 * Activiti's "START_TIME_" and "CLAIM_TIME_"): "“Assess claim” takes 3 days" was that it lay there for as long, and was done in an hour.
 */
const takenLater = (came: ArrayLike<number>, taken: ArrayLike<number>): boolean => {
  let both = 0, after = 0, later = 0;
  for (let at = 0; at < came.length; at++) if (Number.isFinite(came[at]) && Number.isFinite(taken[at])) { both++; if (taken[at] >= came[at]) after++; if (taken[at] > came[at]) later++; }
  return after >= AFTER * both && later > both / 2;
};

/** How plainly a name says start. Round LM-C101: "visit_start_datetime" goes before "visit_start_date", which leaves out the hour. */
const plainest = (name: string) => (/start/i.test(name) ? 1e9 : TAKEN_ON.test(name.trim()) ? 1e8 : OPENED.test(name.trim()) ? 1e7 : 0) + (/date[ _-]?time$/i.test(name) ? 0.5 : 0);

/**
 * The start times of a log's steps, or null when it has none: start and
 * complete lifecycle events, else an event attribute named like a start
 * ("Start Time", "start_timestamp", "Beginn") whose values read as times no
 * later than the event's own timestamp.
 */
export function findStartSource(traces: readonly Trace[], sampleEvents = 5000): StartSource | null {
  let starts = 0, completes = 0, seen = 0;
  const candidates = new Map<string, string[]>();
  outer: for (const trace of traces) {
    for (const event of trace.events) {
      if (++seen > sampleEvents) break outer;
      if (event.lifecycle !== undefined) {
        if (LIFECYCLE_START.test(event.lifecycle)) starts++;
        else if (LIFECYCLE_COMPLETE.test(event.lifecycle)) completes++;
      }
      if (event.attributes) for (const [key, value] of Object.entries(event.attributes)) {
        if (value === null || value === "" || !stepStartNamed(key) || saysNoStart(value, false)) continue;
        let list = candidates.get(key);
        if (!list) candidates.set(key, list = []);
        list.push(value);
      }
    }
  }
  if (starts > 0 && completes > 0) return { kind: "lifecycle" };
  const read: { key: string; dayFirst: boolean | null; score: number }[] = [];
  for (const [key, cells] of candidates) {
    // Round LM-C13: a date that stays the same through each case ("Created" of a ticket export) is the case's
    // date, not each step's start: taken as one, every step ran from the ticket's creation ("Close" 3.3 days).
    if (caseLevelColumn(traces, key, sampleEvents)) continue;
    const dayFirst = dayFirstFurther(traces, key, cells);
    const readable = cells.filter(cell => Number.isFinite(parseStartTime(cell, dayFirst ?? false))).length;
    if (readable < cells.length * 0.8) continue;
    // Prefer the name that says start most plainly; a planned start ("Planned Start" beside "Actual Start") last
    // (round LM-C7: steps measured from the plan took two hours instead of thirty minutes).
    const score = readable + plainest(key) - (plannedColumnName(key) ? 2e9 : 0);
    read.push({ key, dayFirst, score });
  }
  // The starts must come before the ends, or the column is something else (a "created" date of the case).
  // Round LM-C106: a column that repeats the event's own time is no start either: every step would have taken nothing.
  /** How long before the ends they come on average (ms); null where they do not. */
  const comesBefore = (key: string, dayFirst: boolean): number | null => {
    let checked = 0, before = 0, took = 0;
    outer: for (const trace of traces) for (const event of trace.events) {
      const raw = cellAt(event, key);
      if (raw === undefined || raw === null) continue;
      const start = parseStartTime(raw, dayFirst), end = parseTime(event.timestamp);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      checked++;
      if (start <= end && end - start < 366 * 86400_000) { before++; took += end - start; }
      if (checked >= 2000) break outer;
    }
    return took > 0 && before >= checked * 0.9 ? took / before : null;
  };
  // Round LM-C183: where no day over twelve says which comes first (a file of one week), the order in which the starts are before the ends.
  // Round LM-C328: and where the plainest name is no start ("Follow Up/Start Date", a day in the future), the next one is asked ("Entered Date").
  for (const [at, { key, dayFirst: first }] of read.sort((a, b) => b.score - a.score).entries()) {
    // A plan is only a start where nothing else was written down.
    if (at && plannedColumnName(key)) break;
    const orders = [first ?? false, !(first ?? false)].flatMap((order) => { const took = comesBefore(key, order); return took === null ? [] : [{ order, took }]; });
    // Round LM-C331: "03/11/2025" read as the eleventh of March is before its end as well, by eight months.
    if (!orders.length) continue;
    const found = { kind: "column", key, dayFirst: (first === null && orders.length > 1 && orders[1].took < orders[0].took ? orders[1] : orders[0]).order } as const;
    const taken = TAKEN_ON.test(key.trim()) ? undefined : read.find((other) => TAKEN_ON.test(other.key.trim()) && comesBefore(other.key, other.dayFirst ?? found.dayFirst) !== null);
    if (!taken) return found;
    const times: [number[], number[]] = [[], []];
    outer: for (const trace of traces) for (const event of trace.events) {
      const came = cellAt(event, key), up = cellAt(event, taken.key);
      if (came && up && times[0].push(parseStartTime(came, found.dayFirst)) && times[1].push(parseStartTime(up, taken.dayFirst ?? found.dayFirst)) >= 2000) break outer;
    }
    return takenLater(...times) ? { kind: "column", key: taken.key, dayFirst: taken.dayFirst ?? found.dayFirst } : found;
  }
  return null;
}

/**
 * Round LM-C39: of a CSV sample's columns (`rows` read under `names`), the
 * one Timing will read as each step's start beside the timestamp column
 * `timestamp`, as findStartSource reads it from the opened log: named like a
 * start, its cells times no later than the timestamp's on the same row, not
 * one date a case (with `caseColumn`). Null when none is.
 */
export const sampleStartColumn = (names: readonly string[], rows: readonly string[][], timestamp: string | undefined, caseColumn?: string): string | null => sampleStarts(names, rows, timestamp, caseColumn).begun;
/** When the step was begun, and what its table calls its start: another column where that only says when the task came (takenLater). */
function sampleStarts(names: readonly string[], rows: readonly string[][], timestamp: string | undefined, caseColumn?: string): { begun: string | null; called: string | null } {
  const at = timestamp === undefined ? -1 : names.indexOf(timestamp);
  // Round LM-C311: rows of several kinds have their times in one column; the start one kind has beside it is that time already.
  if (at < 0 || timestamp === KIND_TIME) return { begun: null, called: null };
  const caseIndex = caseColumn === undefined ? -1 : names.indexOf(caseColumn);
  // Round LM-C337: "track_in_ts" and "track_out_ts" of a factory's stations are both milliseconds since 1970: the end was read, its start was not.
  const cellsOf = (index: number): string[] => { const cells = rows.map((row) => (row[index] ?? "").trim()), odd = timeColumnRewrite(rows, index); return odd && odd.kind !== "loose" ? cells.map((cell) => odd.convert(cell) ?? cell) : cells; };
  const ends = cellsOf(at), endDayFirst = dayFirstColumn(ends);
  let best: { name: string; score: number; times: number[] } | null = null, taken: { name: string; times: number[] } | null = null;
  names.forEach((name, index) => {
    if (index === at || index === caseIndex || !stepStartNamed(name)) return;
    const cells = cellsOf(index);
    const dayFirst = dayFirstColumn(cells), filled = cells.filter((cell) => cell && !saysNoStart(cell, dayFirst)).length;
    if (!filled) return;
    let readable = 0, checked = 0, before = 0;
    rows.forEach((_, r) => {
      const start = cells[r] ? parseStartTime(cells[r], dayFirst) : NaN;
      if (!Number.isFinite(start)) return;
      readable++;
      const end = parseStartTime(ends[r], endDayFirst);
      if (!Number.isFinite(end)) return;
      checked++;
      if (start <= end && end - start < 366 * 86400_000) before++;
    });
    if (readable < filled * 0.8 || !checked || before < checked * 0.9) return;
    if (caseIndex >= 0 && caseLevelDate(rows, caseIndex, index)) return;
    const score = readable + plainest(name) - (plannedColumnName(name) ? 2e9 : 0);
    const times = cells.map((cell) => cell ? parseStartTime(cell, dayFirst) : NaN);
    if (TAKEN_ON.test(name.trim())) taken ??= { name, times };
    if (!best || score > best.score) best = { name, score, times };
  });
  const [came, up] = [best, taken] as ({ name: string; times: number[] } | null)[];
  if (came && up && came !== up && takenLater(came.times, up.times)) return { begun: up.name, called: came.name };
  // Round LM-C186: where no name says so, the times do.
  const begun = (best as { name: string } | null)?.name ?? names.find((name) => name !== timestamp && !startNamed(name) && followOneAnother(names, rows, name, timestamp!, caseColumn)) ?? null;
  return { begun, called: begun };
}

/** Round OT: when a system wrote a record down ("stored" of a learning record beside its "timestamp") is not when its step ended. */
const WRITTEN_DOWN = /^(?:stored|(?:record[ _-]?)?(?:ingest(?:ed|ion)|insert(?:ed|ion)?|index(?:ed)?|sync(?:ed|hroni[sz]ed)?|persisted|(?:dwh|etl)[ _-]?load(?:ed)?))(?:[ _-]?(?:at|on|date|time|ts|datetime|timestamp|d?tm?s?))*$/i;

/**
 * Round LM-C39: the column whose step starts `start` holds, when `start` was
 * picked as the timestamp: "Beginn" beside "Ende" gives "Ende". Null when no
 * column reads `start` as its start.
 */
export function sampleEndColumn(names: readonly string[], rows: readonly string[][], start: string | undefined, caseColumn?: string): string | null {
  if (start === undefined) return null;
  // Round LM-C244: nor does a call end when it is answered, where a column says how long it lasted.
  const lasted = names.some((name) => /^(?:(?:call|talk)[ _-]?)?duration(?:\W|$)/i.test(name.trim()));
  const starts = names.filter((name) => name !== start && !WRITTEN_DOWN.test(name.trim()) && !(lasted && /^(?:answer|connect)(?:ed)?[ _-]?(?:time|at)?$/i.test(name.trim())) && name !== caseColumn).map((name) => ({ name, ...sampleStarts(names, rows, name, caseColumn) }));
  const first = starts.find(({ begun }) => begun === start)?.name ?? null;
  // Round LM-C334: nor is a task over when it is claimed: its end is the column whose step is begun then.
  return starts.find(({ begun, called }) => called === start && begun !== start && (first === null || begun === first))?.name ?? first;
}

/**
 * Whether `key` keeps one value through every sampled case with two or more
 * events carrying it (at least two such cases, none with two values).
 */
export function caseLevelColumn(traces: readonly Trace[], key: string, sampleEvents = 5000): boolean {
  let seen = 0, constant = 0;
  for (const trace of traces) {
    let first: string | null = null, count = 0;
    for (const event of trace.events) {
      seen++;
      const value = cellAt(event, key);
      if (value === undefined || value === null || value === "") continue;
      if (first === null) first = value;
      else if (value !== first) return false;
      count++;
    }
    if (count >= 2) constant++;
    if (seen > sampleEvents) break;
  }
  return constant >= 2;
}

/** Round LM-C92: the column a step's time on hold is written to when its events are read together (step-lifecycle.ts). */
export const HOLD_COLUMN = "on hold (hours)";

/** Round LM-C92: the column that says until when a table of daily states shows a case in its last one (csv-snapshots.ts). */
export const SEEN_UNTIL = "seen until";

/** One performed step of a case: its activity, when it started and when it ended (ms). */
export interface StepInstance {
  activity: number; start: number; end: number;
  /** Round LM-C27: the event that ends the step (its position in the case's events). */
  event: number;
  /** The event (or, from a start column, the same event) that records its start; absent when none was recorded. */
  startEvent?: number;
  /** Round LM-C92: of that time, the ms the step was on hold (step-lifecycle.ts); absent where the log does not say. */
  held?: number;
}

const startsRead = new WeakMap<readonly unknown[], { key: string; dayFirst: boolean; starts: Float64Array }>();

/**
 * Round NA: when each event of a case began by the log's start column (ms, NaN where it has none), read once a case as
 * its own times are (eventTimes): the Event log, Timing and the report parsed them again for each thing they tell, twenty
 * million times for a report on 860,000 events, and the page stood still for 1.5 s as the log opened.
 */
export function eventStarts(trace: Trace, { key, dayFirst }: Extract<StartSource, { kind: "column" }>): Float64Array {
  const begun = (text: string) => parseStartTime(text, dayFirst);
  if (trace instanceof LeanTrace) return trace.log.beginnings({ key, dayFirst }, begun, trace.index);
  const { events } = trace;
  const known = startsRead.get(events);
  if (known && known.key === key && known.dayFirst === dayFirst && known.starts.length === events.length) return known.starts;
  const starts = roomForTimes(events.length);
  for (let index = 0; index < events.length; index++) { const raw = cellAt(events[index], key); starts[index] = raw ? begun(raw) : NaN; }
  startsRead.set(events, { key, dayFirst, starts });
  return starts;
}

/** Round NT: of all events of a big log. */
export const logStarts = (log: LeanCases, { key, dayFirst }: Extract<StartSource, { kind: "column" }>): Float64Array => log.allBeginnings({ key, dayFirst }, (text) => parseStartTime(text, dayFirst));

/** How each event's time on hold is read, null where no event says (round NT: a big log's events need not be made for that). */
function heldIn(trace: Trace): ((index: number) => string | null | undefined) | null {
  if (trace instanceof LeanTrace && !trace.log.hasColumn(HOLD_COLUMN)) return null;
  const { events } = trace;
  return (at) => cellAt(events[at], HOLD_COLUMN);
}

/**
 * The steps of one case in the order they ended. A start column gives each
 * event its start; with lifecycle events a start is paired with the next
 * complete of the same activity in the case (first in, first out), and a
 * complete without a start is a step with no measured work. Other lifecycle
 * events (schedule, assign, …) are left out.
 */
export function caseSteps(trace: Trace, source: StartSource): StepInstance[] {
  const steps: StepInstance[] = [];
  // Round LM-C34: the case's times as the Event log read them (parsed once a case).
  const times = eventTimes(trace);
  if (source.kind === "column") {
    const starts = eventStarts(trace, source), activities = stepsIn(trace), heldAt = heldIn(trace);
    for (let index = 0; index < activities.length; index++) {
      const end = times[index], activity = activities[index];
      if (!Number.isFinite(end)) continue;
      const start = starts[index];
      if (!(Number.isFinite(start) && start <= end)) { steps.push({ activity, start: end, end, event: index }); continue; }
      const held = heldAt ? Number(heldAt(index) || NaN) * 3_600_000 : NaN;
      steps.push(held >= 0 ? { activity, start, end, event: index, startEvent: index, held } : { activity, start, end, event: index, startEvent: index });
    }
  } else {
    const open = new Map<number, Array<[number, number]>>();
    trace.events.forEach((event, index) => {
      const time = times[index];
      if (!Number.isFinite(time)) return;
      const lifecycle = event.lifecycle ?? "complete";
      if (LIFECYCLE_START.test(lifecycle)) {
        const queue = open.get(event.activity);
        if (queue) queue.push([time, index]); else open.set(event.activity, [[time, index]]);
      } else if (LIFECYCLE_COMPLETE.test(lifecycle)) {
        const start = open.get(event.activity)?.shift();
        const started = start !== undefined && start[0] <= time;
        steps.push({ activity: event.activity, start: started ? start[0] : time, end: time, event: index, ...(started ? { startEvent: start[1] } : {}) });
      }
    });
  }
  // Round NT: nearly every case has them in this order as it is.
  for (let at = 1; at < steps.length; at++) if (steps[at].end < steps[at - 1].end || steps[at].end === steps[at - 1].end && steps[at].start < steps[at - 1].start) return steps.sort((a, b) => a.end - b.end || a.start - b.start);
  return steps;
}

export interface StepDuration { activity: string; count: number; median: number; mean: number; total: number; share: number; /** Round LM-C92: seconds of the total these steps were on hold; absent where the log does not say, and in working hours. */ held?: number; }
export interface StepWait { from: string; to: string; count: number; median: number; mean: number; total: number; share: number; }

export interface StepTiming {
  source: StartSource;
  /** Per activity: the time from start to end, longest total first. */
  durations: StepDuration[];
  /** Per pair of steps that follow each other: from the end of one to the start of the next. */
  waits: StepWait[];
  /** Share of the time cases are open in which some step is being worked on. */
  busyShare: number;
  /** Round LM-C92: share of the steps' time they were on hold; 0 where the log does not say. */
  heldShare: number;
  /** Steps measured (with a start before their end). */
  measured: number;
  steps: number;
}

const median = (values: number[]) => {
  if (!values.length) return NaN;
  // Round LM-C34: a typed array sorts numbers several times faster than a compared copy.
  const sorted = ascending(values);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.5 * sorted.length) - 1))];
};

/** Step durations, waits between steps and how much of the case time is work, from the log's start times. */
export const stepTiming = (data: Pick<MineraExport, "activities">, traces: readonly Trace[], source: StartSource, limit = 8, measure: Measure = calendarSeconds): StepTiming =>
  wholly(stepTimingSlices(data, traces, source, limit, measure));

export function* stepTimingSlices(data: Pick<MineraExport, "activities">, traces: readonly Trace[], source: StartSource, limit = 8, measure: Measure = calendarSeconds): Slices<StepTiming> {
  // Round NA: worked out once for the views that ask for it, each of which shows as many rows as it has room for.
  const all = yield* timingOf(traces, [data.activities.map(({ name }) => name).join("\u0000"), ...sourceKey(source), measure], () => timeSteps(data, traces, source, measure));
  return { ...all, durations: all.durations.slice(0, limit), waits: all.waits.slice(0, limit) };
}
const timingOf = sharedSlices<StepTiming>();

function* timeSteps(data: Pick<MineraExport, "activities">, traces: readonly Trace[], source: StartSource, measure: Measure): Slices<StepTiming> {
  const name = (activity: number) => data.activities[activity]?.name ?? "?";
  const byActivity = new Map<number, number[]>(), heldBy = new Map<number, number>();
  const byPair = new Map<string, { from: number; to: number; values: number[] }>();
  let busy = 0, open = 0, measured = 0, steps = 0;
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place];
      const instances = caseSteps(trace, source);
      if (!instances.length) continue;
      steps += instances.length;
      let first = Infinity, last = -Infinity;
      for (const step of instances) {
        first = Math.min(first, step.start); last = Math.max(last, step.end);
        if (step.end > step.start) measured++;
        // Round LM-C62: a step whose start cell is empty (one still running, or never started by hand) took an unknown time,
        // not none: counted as 0 s it pulled the typical time down.
        if (source.kind === "column" && step.startEvent === undefined) continue;
        const list = byActivity.get(step.activity);
        const seconds = measure(step.start, step.end);
        if (list) list.push(seconds); else byActivity.set(step.activity, [seconds]);
        // The log says how long a pause was, not when: in working hours that is not known.
        if (step.held !== undefined && measure === calendarSeconds) heldBy.set(step.activity, (heldBy.get(step.activity) ?? 0) + Math.min(step.held, step.end - step.start) / 1000);
      }
      open += measure(first, last);
      // Busy time: the union of the steps' intervals (parallel work counts once).
      const ordered = instances.some((step, at) => at > 0 && step.start < instances[at - 1].start) ? [...instances].sort((a, b) => a.start - b.start) : instances;
      let from = ordered[0].start, to = ordered[0].end;
      for (let at = 1; at < ordered.length; at++) {
        const step = ordered[at];
        if (step.start > to) { busy += measure(from, to); from = step.start; to = step.end; } else to = Math.max(to, step.end);
      }
      busy += measure(from, to);
      for (let i = 1; i < instances.length; i++) {
        const prev = instances[i - 1], next = instances[i];
        const key = `${prev.activity}\u0000${next.activity}`;
        let entry = byPair.get(key);
        if (!entry) byPair.set(key, entry = { from: prev.activity, to: next.activity, values: [] });
        entry.values.push(next.start > prev.end ? measure(prev.end, next.start) : 0);
      }
    }
  });
  const workTotal = [...byActivity.values()].reduce((sum, list) => sum + list.reduce((a, b) => a + b, 0), 0);
  const durations: StepDuration[] = [];
  for (const [activity, values] of byActivity) {
    yield;
    const total = values.reduce((a, b) => a + b, 0);
    if (total > 0) durations.push({ activity: name(activity), count: values.length, median: median(values), mean: total / values.length, total, share: workTotal > 0 ? total / workTotal : 0, ...(heldBy.size ? { held: heldBy.get(activity) ?? 0 } : {}) });
  }
  durations.sort((a, b) => b.total - a.total || a.activity.localeCompare(b.activity));
  const pairs = [...byPair.values()].map(entry => ({ ...entry, total: entry.values.reduce((a, b) => a + b, 0) })).filter(pair => pair.total > 0);
  const waitTotal = pairs.reduce((sum, pair) => sum + pair.total, 0), waits: StepWait[] = [];
  for (const pair of pairs) {
    yield;
    waits.push({ from: name(pair.from), to: name(pair.to), count: pair.values.length, median: median(pair.values), mean: pair.total / pair.values.length, total: pair.total, share: pair.total / waitTotal });
  }
  waits.sort((a, b) => b.total - a.total || a.from.localeCompare(b.from));
  return { source, durations, waits, busyShare: open > 0 ? Math.min(1, busy / open) : 0, heldShare: workTotal > 0 ? [...heldBy.values()].reduce((sum, held) => sum + held, 0) / workTotal : 0, measured, steps };
}

/** First start to last end of every case, for a log with start times. */
export const caseDurationsWithStarts = (traces: readonly Trace[], source: StartSource, measure: Measure = calendarSeconds): CaseDuration[] => wholly(caseDurationWithStartSlices(traces, source, measure));

export function caseDurationWithStartSlices(traces: readonly Trace[], source: StartSource, measure: Measure = calendarSeconds): Slices<CaseDuration[]> {
  // Round NA: worked out once for the views that ask for it.
  return timedFromStarts(traces, [...sourceKey(source), measure], () => timeFromStarts(traces, source, measure));
}
const timedFromStarts = sharedSlices<CaseDuration[]>();
/** What tells one source of starts from another: each view finds its own. */
export const sourceKey = (source: StartSource): readonly unknown[] => source.kind === "column" ? [source.key, source.dayFirst] : [source.kind, null];

function* timeFromStarts(traces: readonly Trace[], source: StartSource, measure: Measure): Slices<CaseDuration[]> {
  const out: CaseDuration[] = [];
  yield* inChunks(traces.length, (lower, upper) => {
    for (let place = lower; place < upper; place++) {
      const trace = traces[place];
      let first = Infinity, last = -Infinity;
      if (source.kind === "column") {
        const span = caseSpan(trace, source);
        if (span) ({ first, last } = span);
      } else for (const step of caseSteps(trace, source)) { first = Math.min(first, step.start); last = Math.max(last, step.end); }
      if (first > last) continue;
      out.push({ caseId: trace.case_id, seconds: measure(first, last), events: eventsIn(trace) });
    }
  });
  return out;
}
