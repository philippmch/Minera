// Round LM-C59: a table with one row per case and a date for each milestone.
//
// Many logs start as a tracker rather than an event log: a Jira or
// ServiceNow issue export ("Issue key, Status, Created, Updated, Resolved,
// Due Date"), an order list ("Order ID, Order Date, Ship Date, Delivery
// Date, Invoice Date"), a spreadsheet kept by hand. Opened as it came, each
// row was one case of a single event (its "Status" at its "Created" time):
// no map, no durations. The column picker now sees such a table (a case id
// that never repeats, two date columns or more) and reads each date filled
// in as a step named after its column, at that date: "Created", then
// "Resolved". A date that is no step (when the issue was last updated or
// viewed, a planned or due date) stays a column of its own, so Cases by
// attribute can still tell met from missed due dates.

import { agreedName, onQuarters, ON_QUARTERS, SELDOM_ON_QUARTERS } from "./agreed-times";
import { csvHeaderNames, csvRecords, suggestCsvColumns } from "./app-logic";
import { changeTime, laterTime, plainTime, slashDatesDayFirst } from "./csv-activity-join";
import { firstRows, measuresOnly, rowsAreRides, rowsWithDates, withRowNumbers } from "./csv-each-row";
import { caseNamed, personNamed, looksLikeDate, perOne, plannedColumnName, subjectNamed, surelyStep, whoseCase } from "./csv-column-guess";
import { anyUnixTimeText, clockSeconds, fileRewrittenInPieces, joinedDayClock, looksLikeDateOnly, looksLikeTimeOfDay, BIRTH_NAME, EXPIRY_NAME } from "./csv-date-time";
import { BOOKING_STEP } from "./bookings";
import { clinicalDay, patientDates } from "./clinical-subjects";
import { KIND_STEP } from "./kind-codes";
import { BED_STEP } from "./bed-moves";
import { KIND_TIME } from "./kinds-time";
import { MADE_UP_DAY } from "./made-up-day";
import { sageColumns } from "./csv-sage";
import { CellRows } from "./csv-cells";
import { spanName } from "./csv-durations";
import { areDatedNotes, areWorkNotes, datedNotes, notesNameSteps, type DatedNote } from "./csv-notes";
import { madeFirst, plannedBesideDone } from "./csv-record-dates";
import { standingDates, statusDates } from "./csv-status-dates";
import { closedByStatus } from "./csv-closed-as";
import { dealDates, dealOver, expectedColumn } from "./csv-deals";
import { outcomeName, stepOutcomes } from "./csv-step-outcomes";
import { versionColumn } from "./csv-versions";
import { DATE_WORD, isStageDate, nameWords, oneDateWord, PREFIX_WORD, stageStepName, stepPairs, type StepPair } from "./csv-step-pairs";
import { DID_NOT_COME } from "./not-come";
import { rowsLast } from "./csv-lasting-rows";
import { datesAndWords, namesNoDay, saysMore, wordsColumn } from "./date-words";
import { rowHash, RowHashes } from "./row-hash";
import { ownPart, tableJob, type Told } from "./table-jobs";
import { eachPieceBy, fileJoinedBy, fileRewrittenBy, helped } from "./table-work";
import { openItemColumn } from "./open-items";
import { isGivenUp, isRefusal } from "./verdict-words";

/** The picker's Activity and Timestamp choices for "each date column is a step" (never a column's name). */
export const MILESTONE_ACTIVITY = "\u0000steps from date columns";
export const MILESTONE_TIME = "\u0000date of each step";

export interface MilestoneDate {
  name: string;
  /** Sampled rows with a date in it. */
  filled: number;
  /** Read as a step at first; otherwise why not ("plan": a planned or due date, "last": a last update or view, "notes": dated entries, "birth": a birthday, "same": at the moment of the step `as`, "day": the day of the step `as`, "other": of a record of its own within this one (the milestone of an issue), "empty": no date in the sampled rows). */
  step: boolean;
  why?: "plan" | "last" | "system" | "notes" | "birth" | "same" | "day" | "other" | "empty";
  as?: string;
  /** Round LM-C91: its dates are days, without a time. */
  days?: boolean;
  /** Round LM-C317: the days a request for leave asks for. */
  asked?: boolean;
  /** Round LM-C90: its dates lie past 2100 and are real ones all the same (hospital data moved in time). */
  far?: boolean;
  /** Round LM-C61: the column holds dated entries ("date;author;text", Jira's comments), each of them a step. */
  notes?: boolean;
  /** Round LM-C120: its entries say the step themselves ("16/04/2025: Called"), few texts that come again. */
  said?: boolean;
  /** Round LM-C71: the column holds times of day ("08:04"), on the day this other column names. */
  day?: string;
  /** Round OX: the date is that of this status column, whose value is the step's name ("Current Status" beside "Current Status Date"), and the values another date of the row says already. */
  status?: string;
  told?: string[];
  /** Round LM-C320: and the names of the steps, as statuses that none of the rows looked at has. */
  alike?: string[];
  /** Round LM-C363: the status is the stage of a deal: of one that is open still the date is the day it is to be closed by (csv-deals.ts). */
  deal?: true;
  /** Round LM-C365: the status is how a case stands that is closed on the date ("Done", "Won't Do"); one without a status is closed all the same (csv-closed-as.ts). */
  closes?: true;
  /** Round LM-C366: and the states cases are closed with, the most common first, for the picker to name them. */
  endsAs?: readonly string[];
  /** Round LM-C313: the column that says what came of the step ("Decision" of "Date of Decision"). */
  outcome?: string;
  /** Round LM-C296: some rows have a word in its place that says what became of it ("cancelled"). */
  words?: string[];
  /** Round LM-C62: its entries are work logged ("text;date;author;seconds", Jira's "Log Work"), each with the time it took. */
  work?: boolean;
}

export interface MilestoneColumns {
  /** The case column: an id that never repeats (null: a table whose case repeats, its date columns offered as steps). */
  caseColumn: string | null;
  /** Round LM-C62: the case has a row for each of its lines (an order's articles), its dates the same on all of them. */
  lines?: boolean;
  /** Round LM-C312: the case has a row for each of its rounds ("R1" of a manuscript), each with dates of its own. */
  rounds?: boolean;
  /** Round LM-C71: the case's id comes back on other days (a flight number, a member of staff): each day of it is a case, and this is the column of the day. */
  caseDay?: string;
  /** Round LM-C72: some of them come more than once a day (a member of staff's two shifts): each row of the day is a case. */
  again?: boolean;
  /** Round LM-C91: no column says the step and each row has its dates one after the other: they are the steps, though the case comes back. */
  likely?: boolean;
  /** Round LM-C217: no column names a case, so each row is one (see csv-each-row.ts). */
  eachRow?: boolean;
  /** Round LM-C341: the column that tells the rows of one case apart, each with a way of its own ("ANALYSIS" beside "SAMPLE_NUMBER"). */
  beside?: string;
  /** Round LM-C279: the day each row lasts through, as rows begin and end on one ("Bis" of an absence): it counts as a whole (`lastDay`). */
  through?: { from: string; to: string };
  /** The date columns, in file order. */
  dates: MilestoneDate[];
  /** Whether dates written with slashes read day first ("18/02/2025"). */
  dayFirst: boolean;
  /** Round LM-C65: some dates stand for "none yet" ("9999-12-31"): no step is made of them. */
  fillers?: boolean;
  /** Round OY: what the rows without any of the dates are where a yes-or-no column says so (`calledOff`). */
  calledOff?: CalledOff;
  /** Round LM-C263: the date a row was called off on, and the dates of what then never came (`neverCame`). */
  never?: NeverCame;
  /** Round LM-C264: the status of rows whose dates are still to come, or of those who did not come (`onlyPlanned`). */
  planned?: OnlyPlanned;
  /** Round LM-C265: the planned dates of a table that has no status to say which of them are still to come (`stillToCome`). */
  still?: StillToCome;
  /** Round LM-C319: the status of rows that were given up on the way, of which the table has no time (`givenUp`). */
  stopped?: GivenUp;
  /** Round LM-C335: the status of those who did not come, and the column of when they were expected (`stayedAway`). */
  away?: StayedAway;
}

/** Round OY: a yes-or-no column of what was called off ("CANCELLED"), and the planned time (with a time of day alone, the column of its day) it stands at. */
/** Round LM-C268: `values`: those of a status column that say so ("Cancelled", "No show"), each the step of its rows. */
export interface CalledOff { flag: string; at: string; day?: string; values?: string[] }
const CALLED_OFF = /^(?:is[ _]|was[ _])?(?:cancell?ed|aborted|withdrawn|storniert|abgesagt|annul[ée]e?|cancelad[oa]|annullat[oa]|geannuleerd|ausfall|ausgefallen|entfallen|supprim[ée]e?|soppress[oa]|suprimid[oa])\??$/i;
const IS_SO = /^(?:1(?:\.0+)?|true|t|yes|y|x|ja|j|oui|s[iíì]|sim)$/i, IS_NOT_SO = /^(?:0(?:\.0+)?|false|f|no|n|nein|nee|non|n[ãa]o)?$/i;
/**
 * Round OY: a cancelled flight has no time but the planned one, and 12,549 of 420,000 were left out as rows without a date: every flight
 * took the same path, and that one airline cancels four times as many as the others could not be seen. Such a row is a case of one step,
 * called as its column, at the time that was planned.
 */
function calledOff(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { calledOff?: CalledOff } {
  const flag = names.find((name, at) => CALLED_OFF.test(name.trim()) && rows.every((row) => { const text = (row[at] ?? "").trim(); return IS_SO.test(text) || IS_NOT_SO.test(text); }) && rows.some((row) => (row[at] ?? "").trim()));
  const planned = dates.find((date) => date.why === "plan" && !date.notes && date.filled >= 0.95 * rows.length), told = planned && flag === undefined ? calledOffStatus(names, rows, dates, planned, dayFirst) : {};
  return planned && (flag !== undefined || told.flag !== undefined) ? { calledOff: { flag: flag ?? told.flag!, at: planned.name, ...(planned.day ? { day: planned.day } : {}), ...(told.values ? { values: told.values } : {}) } } : {};
}
/**
 * Round LM-C333: a theatre's register, a clinic's day sheet or a tour's list has its day in one column and no planned time: 68 operations that
 * were cancelled were left out as rows without a time, and with them that ENT loses one in five. They stand on their day.
 */
function calledOffOn(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], day: string, dayFirst: boolean): { calledOff?: CalledOff } {
  const found = calledOff(names, rows, dates, dayFirst);
  if (found.calledOff || dates.some((date) => date.name === day)) return found;
  return calledOff(names, rows, [...dates, { name: day, filled: rows.length, step: false, why: "plan" }], dayFirst);
}
/** Round LM-C307: whether a cell says that its row was called off: "ja" under "Ausfall", or "Cancelled" under "Status". */
export const saysCalledOff = (column: string, cell: string): boolean => CALLED_OFF.test(column.trim()) ? IS_SO.test(cell) : isGivenUp(cell);
/**
 * Round LM-C286: what a status says of a row nothing has been done for yet, and the part of a value's rows whose planned day must be over for it to say
 * what came of them. A care agency's visits are "Completed", "Cancelled" or "Missed", and the 999 missed ones, which it is all about, were left out
 * as rows without a time: "89% of the cases end with “Actual end” and 11% with “Cancelled”".
 */
const YET_TO_DO = /(?<![a-z])(?:not (?:yet )?(?:started|begun|done|due|assigned)|to ?do|open|new|draft|pending|planned|scheduled|booked|confirmed|reserved|assigned|allocated|accepted|approved|requested|registered|created|issued|ordered|queued|waiting|awaiting|upcoming|on hold|in (?:progress|process|bearbeitung|behandeling|corso)|running|active|ongoing|overdue|unknown|offen|neu|geplant|gebucht|bestatigt|laufend|uberfallig|ouverte?|nouveau|prevue?|planifiee?|confirmee?|en (?:cours|curso|attente)|abiert[oa]|pendiente|programad[oa]|planificad[oa]|confirmad[oa]|apert[oa]|pianificat[oa]|programmat[oa]|confermat[oa]|gepland|bevestigd|lopend|planerad|bokad|pagaende|planlagt|zaplanowan[aey]|nowe)(?![a-z])/, DAY_GONE = 0.8;
/**
 * Round LM-C268: a theatre list says in a status what was called off, and has no other time of it than the planned ones. The 6% of a year's
 * operations that were cancelled were left out as rows without a time, and with them that one specialty's were since September.
 */
function calledOffStatus(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], due: MilestoneDate, dayFirst: boolean): { flag?: string; values?: string[] } {
  const steps = dates.filter((date) => date.step).map(({ name }) => names.indexOf(name)), empty = rows.map((row) => steps.every((at) => !(row[at] ?? "").trim()));
  const dueColumn = names.indexOf(due.day ?? due.name), dueAt = rows.map((row) => fileTime(row[dueColumn], dayFirst)), latest = rows.reduce((most, row) => steps.reduce((last, at) => { const time = fileTime(row[at], dayFirst); return time > last ? time : last; }, most), -Infinity);
  for (const [at, flag] of names.entries()) {
    if (dates.some(({ name }) => name === flag) || !STATUS_OF_ROW.test(plain(flag.trim()))) continue;
    const said = rows.map((row) => (row[at] ?? "").trim()), all = [...new Set(said)].filter(Boolean);
    if (all.length < 2 || all.length > MOST_STATUSES) continue;
    const values = all.filter((value) => {
      const own = [...empty.keys()].filter((row) => said[row] === value);
      if (own.filter((row) => empty[row]).length < STILL_AHEAD * own.length) return false;
      return isGivenUp(value) || DID_NOT_COME.test(value) || own.length >= CALLED_OFF_ROWS && !YET_TO_DO.test(plain(value)) && own.filter((row) => dueAt[row] <= latest).length >= DAY_GONE * own.length;
    });
    if (values.length) return { flag, values };
  }
  return {};
}

/** Round LM-C263: the date column of when a row was called off, and the step columns whose dates after it are only what had been agreed. */
export interface NeverCame { off: string; dates: string[] }
const OFF_ON = /(?<!\p{L})(?:cancell?ed|cancell?ation|called[ _]off|abgesagt|absage|storniert|stornierung|annulee?|annulation|cancelad[oa]|cancelacion|anulad[oa]|annullat[oa]|geannuleerd|odwolan[aeoy]|anulowan[aeoy])(?!\p{L})/u;
/** What has a date long before it comes: "Appointment date", "Arrival", "Check-in", "Termin", "Abreise". Not a refund or a closing, which do follow. Round LM-C335: "Reserved For". */
const AGREED = /(?<!\p{L})(?:(?:reserved|booked|reserviert|gebucht|reservee?|reservad[oa]|prenotat[oa]|gereserveerd|geboekt) (?:for|fur|pour|para|per|voor)|appointment|visit|arrival|departure|arrive|depart|check[ _-]?in|check[ _-]?out|stay|trip|flight|travel|event|session|class|course|lesson|surgery|operation|pick[ _-]?up|return|termin|anreise|abreise|ankunft|abfahrt|abflug|besuch|beginn|start|end|begin|rendez[ _-]?vous|rdv|arrivee|depart|cita|llegada|salida|visita|appuntamento|arrivo|partenza|afspraak|aankomst|vertrek|wizyt[ay]|przyjazd|wyjazd)(?!\p{L})/u;
/** Sampled rows that were called off, at least, and the part of them that must have the date after it. */
const CALLED_OFF_ROWS = 3, STILL_AHEAD = 0.9;
/**
 * Round LM-C263: an appointment that was cancelled keeps the day it was made for, and a booking its arrival and departure: the cases went
 * "Cancelled", "Appointment", as if the patient had come all the same, and ended with a day that never was. Such a date after the
 * cancellation is no step; one before it (called off on the way) is.
 */
function neverCame(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { never?: NeverCame } {
  const steps = dates.filter((date) => date.step && !date.notes && !date.day && date.status === undefined), named = (date: MilestoneDate) => nameWords(date.name).map(plain).join(" "), off = steps.find((date) => OFF_ON.test(named(date)));
  if (!off) return {};
  const timesOf = (name: string) => { const at = names.indexOf(name); return rows.map((row) => changeTime((row[at] ?? "").trim(), dayFirst)); }, over = timesOf(off.name);
  const ahead = steps.filter((date) => {
    if (date === off || !AGREED.test(named(date))) return false;
    const both = timesOf(date.name).flatMap((time, row) => Number.isFinite(time) && Number.isFinite(over[row]) ? [time > over[row]] : []);
    return both.length >= CALLED_OFF_ROWS && both.filter(Boolean).length >= STILL_AHEAD * both.length;
  }).map(({ name }) => name);
  return ahead.length ? { never: { off: off.name, dates: ahead } } : {};
}

/** Round LM-C264: a status column, the values whose rows have these dates still ahead of them, and whether some say that nobody came. */
export interface OnlyPlanned { status: string; ahead: { value: string; dates: string[] }[]; missed: string[]; dates: string[] }
/** Sampled rows with a status, at least, the part of them whose date must lie after all that was recorded, and the part of the other rows whose date must not. */
const AHEAD_ROWS = 3, AHEAD = 0.9, MOST_BEHIND = 0.5, MOST_STATUSES = 15;
/**
 * Round LM-C264: a list of bookings has the guests still to come ("Reserved") with their arrival and departure, and those who never came
 * ("No-show") with theirs: the log ran a year past the day it was exported, the stays yet to come were its latest and longest cases, and no
 * guest had stayed away. A date is still to come where a status goes with dates later than anything the table had recorded by then. Who did
 * not come has a step called so, at the time they were expected.
 */
function onlyPlanned(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { planned?: OnlyPlanned } {
  const steps = dates.filter((date) => date.step && !date.notes && !date.day && date.status === undefined), agreed = steps.filter((date) => AGREED.test(nameWords(date.name).map(plain).join(" ")));
  if (!agreed.length || agreed.length === steps.length) return {};
  const timesOf = ({ name }: MilestoneDate) => { const at = names.indexOf(name); return rows.map((row) => changeTime((row[at] ?? "").trim(), dayFirst)); };
  const recorded = steps.filter((date) => !agreed.includes(date)).reduce((last, date) => timesOf(date).reduce((a, b) => b > a ? b : a, last), Number.NEGATIVE_INFINITY);
  const later = agreed.map((date) => ({ name: date.name, times: timesOf(date) }));
  for (const [at, status] of names.entries()) {
    if (dates.some(({ name }) => name === status) || !STATUS_OF_ROW.test(plain(status.trim()))) continue;
    const said = rows.map((row) => (row[at] ?? "").trim()), values = [...new Set(said)].filter(Boolean);
    if (values.length < 2 || values.length > MOST_STATUSES) continue;
    const missed = values.filter((value) => DID_NOT_COME.test(value));
    const aheadOf = (least: number) => values.filter((value) => !missed.includes(value) && !OVER.test(plain(value))).flatMap((value) => {
      const come = later.filter(({ times }) => {
        const count = (own: boolean, after: boolean) => times.reduce((sum, time, row) => sum + Number(Number.isFinite(time) && (said[row] === value) === own && time > recorded === after), 0);
        const own = count(true, true), others = count(false, false);
        return own >= least && own >= AHEAD * (own + count(true, false)) && others >= AHEAD_ROWS && others >= MOST_BEHIND * (others + count(false, true) + own);
      }).map(({ name }) => name);
      return come.length ? [{ value, dates: come }] : [];
    });
    // Once some are to come, one row is enough for those that are there ("In house"), whose departure is.
    const ahead = aheadOf(AHEAD_ROWS).length ? aheadOf(1) : [];
    if (missed.length || ahead.length) return { planned: { status, ahead, missed, dates: agreed.map(({ name }) => name) } };
  }
  return {};
}
/**
 * Round LM-C265: planned dates, and the columns of what was recorded, which end on the day the file was made. `until` (ms) is that day once the
 * whole file was read (`untilOf`); without columns of what was recorded nothing but today tells the days to come.
 */
export interface StillToCome { dates: string[]; recorded: string[]; until?: number }
/** The part of the rows in which what was booked comes before the planned date, and what is billed after it; and of the rows whose planned date is over, the part that must have the latter. */
const COMES_SO = 0.9, FOLLOWED = 0.5;
/** Of the planned dates, how many must lie after all that was recorded, and by how much the last one, for them to be still to come: the last visits of the day do as well. */
const TO_COME = 0.01, FEWEST_TO_COME = 3, WELL_AFTER = 86_400_000;
/** Of a table without a status: a start or an end is of work being done ("Picking Start"), unless its name says that it was booked. */
const OF_WORK = /(?<!\p{L})(?:beginn|start|end|begin)(?!\p{L})/gu, BOOKED_FOR = /(?<!\p{L})(?:rental|hire|lease|booking|booked|reservation|event|miete?|buchung|reservierung)(?!\p{L})/u;
const isPlanned = (name: string): boolean => { const words = nameWords(name).map(plain).join(" "); return AGREED.test(BOOKED_FOR.test(words) ? words : words.replace(OF_WORK, " ")); };
/**
 * A list of car rentals has no status: those of next month stood in the log with their pick-up and return, which ran for weeks past the day it was
 * exported. Where something is recorded before such a date ("Booked") and something after it ("Invoiced"), the last day either has is when the
 * file was made, and a pick-up after it has not been. Of a table that lacks one of the two only what lies after today is known to be still to come.
 */
function stillToCome(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean, now = Date.now()): { still?: StillToCome } {
  const steps = dates.filter((date) => date.step && !date.notes && !date.day && date.status === undefined && !date.far), agreed = steps.filter((date) => isPlanned(date.name)), others = steps.filter((date) => !agreed.includes(date));
  if (!agreed.length || !others.length) return {};
  const timesOf = ({ name }: MilestoneDate) => { const at = names.indexOf(name); return rows.map((row) => fileTime(row[at], dayFirst)); }, planned = agreed.map(timesOf), known = others.map(timesOf);
  const first = rows.map((_, row) => planned.reduce((least, times) => times[row] < least ? times[row] : least, Infinity)), last = rows.map((_, row) => planned.reduce((most, times) => times[row] > most ? times[row] : most, -Infinity));
  const latest = known.flat().reduce((most, time) => time > most ? time : most, -Infinity), over = last.map((time) => Number.isFinite(time) && time <= latest);
  const beside = (times: readonly number[], holds: (row: number) => boolean) => { const both = times.flatMap((time, row) => Number.isFinite(time) && Number.isFinite(last[row]) ? [holds(row)] : []); return both.length >= FEWEST_TO_COME && both.filter(Boolean).length >= COMES_SO * both.length; };
  const before = known.some((times) => beside(times, (row) => times[row] <= first[row])), after = known.some((times) => beside(times, (row) => times[row] >= last[row]) && times.filter((time, row) => over[row] && Number.isFinite(time)).length >= FOLLOWED * over.filter(Boolean).length);
  const everyDate = planned.flat().filter(Number.isFinite), ahead = everyDate.filter((time) => time > now).length;
  if (before && after) return { still: { dates: agreed.map(({ name }) => name), recorded: others.map(({ name }) => name) } };
  return ahead && 2 * ahead <= everyDate.length ? { still: { dates: agreed.map(({ name }) => name), recorded: [] } } : {};
}
/** What of the rows is still to come, by their status or, where none says so, by the day the file was made. */
function toCome(...given: Parameters<typeof onlyPlanned>): { planned?: OnlyPlanned; still?: StillToCome; stopped?: GivenUp; away?: StayedAway } {
  const byStatus = { ...onlyPlanned(...given), ...stayedAway(...given) };
  return byStatus.planned?.ahead.length ? { ...byStatus, ...givenUp(...given) } : { ...byStatus, ...stillToCome(...given), ...givenUp(...given) };
}
/** Round LM-C335: a status column, its values that say that nobody came, and the column of when they were expected. */
export interface StayedAway extends GivenUp { at: string }
/** An agreed time by its name, where that says so ("Scheduled For"), and one something is to be over by. */
const EXPECTED_AT = /(?<!\p{L})(?:schedul|planned|plan|geplant|gepland|prevu|previst|programad)/u, OVER_BY = /(?<!\p{L})(?:end|ends|finish|due|until|deadline|ende|bis|fin|fim|fine|completion)(?!\p{L})/u;
/**
 * Round LM-C335: a restaurant's bookings have "Created At", "Reserved For" and "Arrived At", and of a party that never came the first two alone: the case
 * ended with "Created", as if it were still to come, and that one app's guests stay away five times as often was no way a case ends. They have a
 * step called so, at the time they were expected, as where that time is a step (`onlyPlanned`).
 */
function stayedAway(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { away?: StayedAway } {
  const steps = dates.filter((date) => date.step && !date.notes), named = ({ name }: MilestoneDate) => nameWords(name).map(plain).join(" ");
  const due = dates.find((date) => date.why === "plan" && !date.notes && !date.day && !date.asked && date.filled >= 0.95 * rows.length && !OVER_BY.test(named(date)) && (agreedName(date.name) || EXPECTED_AT.test(named(date)) || AGREED.test(named(date))));
  if (!due || !steps.length) return {};
  const [dueAt, ...at] = [due, ...steps].map(({ name }) => names.indexOf(name)), time = (text: string | undefined) => fileTime(text, dayFirst);
  for (const [column, status] of names.entries()) {
    if (dates.some(({ name, outcome, status: now }) => name === status || outcome === status || now === status) || !STATUS_OF_ROW.test(plain(status.trim()))) continue;
    const said = rows.map((row) => (row[column] ?? "").trim()), all = [...new Set(said)].filter(Boolean);
    if (all.length < 2 || all.length > MOST_STATUSES) continue;
    const values = all.filter((value) => {
      if (!DID_NOT_COME.test(value)) return false;
      const own = rows.filter((_, row) => said[row] === value);
      return own.filter((row) => !at.some((place) => time(row[place]) > time(row[dueAt]))).length >= STILL_AHEAD * own.length;
    });
    if (values.length) return { away: { status, values, at: due.name } };
  }
  return {};
}
/** Round LM-C319: a status column, and its values that say that a row was called off on the way. */
export interface GivenUp { status: string; values: string[] }
/** The part of these rows that must lack the last step, and of the others that must have it. */
const NOT_THERE = 0.9, GET_THERE = 0.5;
/** Round LM-C339: when somebody said no ("Rejected On", "Ablehnungsdatum"). */
const REFUSED_ON = /reject|refus|declin|denied|denial|disapprov|turned down|sent back|pushed back|abgelehnt|ablehnung|zuruckgewiesen|rechaz|deneg|respint|rifiut|afgewezen|afwijz|afgekeurd/;
/**
 * Round LM-C319: a repair or an order that was cancelled after it was made has the dates until then, and in its "Status" that it was cancelled. The
 * table has no time for that, so it stopped as if it were still under way: "92% of the cases end with “Paid” and 8% with “Reserved”". Such a row gets
 * a last step called as its status, at the time of the last thing that was done.
 */
function givenUp(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { stopped?: GivenUp } {
  const steps = dates.filter((date) => date.step && !date.notes && !date.day && date.status === undefined);
  if (steps.length < 2 || steps.some((date) => OFF_ON.test(nameWords(date.name).map(plain).join(" ")))) return {};
  // A list with a date for it, or with what was decided on one, has that step already.
  const refusedOn = dates.some((date) => REFUSED_ON.test(nameWords(date.name).map(plain).join(" ")) || date.outcome !== undefined && rows.some((row) => isRefusal(row[names.indexOf(date.outcome!)] ?? "")));
  const at = steps.map(({ name }) => names.indexOf(name)), has = (row: readonly string[], column: number) => { const text = (row[column] ?? "").trim(); return text !== "" && !NO_VALUE.test(text); };
  for (const [column, status] of names.entries()) {
    // Round LM-C320: nor a status whose date is a step: a permit was “withdrawn” twice.
    if (dates.some(({ name, outcome, status: now }) => name === status || outcome === status || now === status) || !STATUS_OF_ROW.test(plain(status.trim())) && !KEPT_UNDER.test(plain(status.trim()))) continue;
    const said = rows.map((row) => (row[column] ?? "").trim()), all = [...new Set(said)].filter(Boolean);
    if (all.length < 2 || all.length > MOST_STATUSES) continue;
    // Round LM-C339: or turned down: 44 building permits with the status "Denied" had their dates until the review, and "stop early" was said of them.
    const over = (value: string) => isGivenUp(value) || !refusedOn && isRefusal(value);
    const others = rows.filter((_, row) => !over(said[row]) && !DID_NOT_COME.test(said[row]));
    // A repair whose quote was declined is collected like the others: it is over as they are.
    const lasts = at.map(() => 0);
    for (const row of others) { const times = at.map((place) => fileTime(row[place], dayFirst)), most = Math.max(...times.filter(Number.isFinite)); times.forEach((time, place) => { if (time === most) lasts[place]++; }); }
    const atLast = [at[lasts.indexOf(Math.max(...lasts))]];
    const values = all.filter((value) => {
      if (!over(value)) return false;
      const own = rows.filter((row, index) => said[index] === value && at.some((place) => has(row, place)));
      // They never come to a step most others do: a booking keeps its arrival and departure, and says nothing of when it was given up.
      return own.length >= CALLED_OFF_ROWS && (isGivenUp(value) ? at : atLast).some((place) => own.filter((row) => !has(row, place)).length >= NOT_THERE * own.length && others.filter((row) => has(row, place)).length >= GET_THERE * others.length);
    });
    if (values.length) return { stopped: { status, values } };
  }
  return {};
}

/** A column that says how a row stands: "Status", "Booking status", "Attendance", "Outcome". */
const STATUS_OF_ROW = /(?<![a-z])(?:status|state|zustand|statut|estado|stato|stan|attendance|attended|outcome|result|ergebnis|resultat|resultado|esito|uitkomst|wynik)(?![a-z])/;

/** Round LM-C341: where a row is kept by how it stands: a lender's "Loan Folder" ("Active", "Closed", "Denied", "Withdrawn"), a tracker's "Stage" or "Disposition". */
const KEPT_UNDER = /(?<![a-z])(?:folder|stage|phase|disposition|standing|decision|etapa|fase)$/;

/** Round LM-C216: "NA" where a trip that was cancelled never ended: no date, as an empty cell is none. */
const NO_VALUE = /^(?:n\/?a|null|none|nan|nat|nil)$/i;

/** An id's name ("Issue key", "Order ID", "Ticket", "Auftragsnr", "Case"; round LM-C108: "trip_uuid"). */
const ID_NAME = /(^|[^a-z])n[°º]|№|case|fall|vorgang|akte|order|auftrag|ticket|incident|issue|request|instance|dossier|zaak|caso|(^|[^a-z])(id|uuid|guid|nr|no|key|ref|reference|referenz|referencia|referentie|riferimento|number|nummer)([^a-z]|$)|#\s*$/;
/** A kind of row, not an id ("Issue Type", "Order status", "Ticket category"). */
const KIND_NAME = /type|status|state|category|kind|class|priority|art$|typ$|kategorie|(^|[^a-z])(count|total|anzahl|amount|qty)([^a-z]|$)/;
/** A date that says when anything about the row last changed, or was looked at: no step of the process. */
/** Round LM-C120: "Reviewed", "Interviewed", "Credited", "Exchanged" and "Plastered" are steps, though the words are in them. */
/** Numbers that are of something else than the row. */
const SERIAL_NUMBER = /telefon|handy|mobil|haus|konto|steuer|serien|sendung|tracking|kunden|klant|kund(?:e)?n|zeilen|zeile|regel|laufende|lfd|post/;
const LAST_NAME = /updated|modified|(?<![a-z])latest(?![a-z])|(?<![bpel])last(?!er| ?_?-?day|[ _-](?:patient|subject)[ _-])|(?<!(?:ex|inter)[_ -]?)changed|(?<![a-z]|copy[ _-])edited|(?<!(?:re|pre|inter)[_ -]?)viewed|(?<!re)touched|geandert|aktualisiert|letzte|gewijzigd|modifie|(state|status) (change|date)|current (state|status)/;
/** Round LM-C62: a column named for a date alone ("cancelled_at", "Refund Date"), where no sampled row fills it. */
const DATE_NAME = /[^a-z](at|date|datum|timestamp|dt)$/;

/** Round LM-C60: a date the system keeps of the record ("sys_created_on", "_created_at" of a database table). */
const SYSTEM_NAME = /^(sys[_ ]|_)|^(record|row|etl|load|insert|import)(ed)?[_ ]|^(stored|ingested|indexed|inserted|loaded)([_ ]?(at|on|time|date))?$/;

/**
 * Round LM-C65: a date in eight digits ("20240704", as SAP's table exports write it; "00000000" and "99991231" where
 * there is none) with its dashes, else null. Round LM-C299: and one with its time, in twelve or fourteen.
 */
export function dashedDate(text: string): string | null {
  const match = /^(0000|(?:1[89]|2\d)\d\d|9999)(\d\d)(\d\d)(?:([01]\d|2[0-3])([0-5]\d)([0-5]\d)?)?$/.exec(text.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const none = year === "0000" && month === "00" && day === "00";
  return none || Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31 ? `${year}-${month}-${day}${hour ? ` ${hour}:${minute}:${second ?? "00"}` : ""}` : null;
}
/**
 * Round LM-C299: or all of them with their time run on ("202505222235", as a hospital's systems write it). A number made of the day and a count
 * ("202505220042") reads as one too, but such counts begin at 0001 each day: some of the times must be of the working day.
 */
const runOnDates = (values: readonly string[]): boolean => values.length >= 3 && values.every((value) => dashedDate(value) !== null) && (values.some((value) => value.trim().length !== 12) || values.filter((value) => value.trim().slice(8) >= "0600").length >= values.length * 0.5);

/** Round LM-C65: the values are dates, written with separators or (all of them) in eight digits. */
const areDates = (values: readonly string[]) => values.filter(looksLikeDate).length >= values.length * 0.8 || datesAndWords(values) || runOnDates(values);

/** Round LM-C296: the words among a column's dates that say more than "not yet", for the picker to name. */
const wordsAmong = (values: readonly string[]): { words?: string[] } => { const words = [...new Set(values.filter(saysMore))]; return words.length ? { words } : {}; };

/** Round LM-C139: names of moments ("created", "startedAt"). */
const MOMENT_NAME = /(?:[a-z]A|(?:^|[^a-z])a)t$|time|stamp|date|created|started|finished|completed|updated/;
/** Longest a row's moments lie apart. */
const APART_MS = 3 * 366 * 86_400_000;
/**
 * Round LM-C139: the columns of moments counted in milliseconds ("created" 1741000000000 beside "buildingAt" and "ready"), as web
 * services answer them: one column by its name, and those whose numbers are moments near it. A row of them was one event, at its first.
 */
function epochColumns(names: readonly string[], rows: readonly string[][]): ReadonlySet<number> {
  const times = names.map((_, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim());
    return values.some(Boolean) && values.every((value) => value === "" || value === "0" || /^1\d{12}$/.test(value)) ? values.map((value) => value === "0" ? 0 : Number(value)) : null;
  });
  const told = times.findIndex((values, index) => values !== null && MOMENT_NAME.test(names[index]) && values.filter(Boolean).length >= rows.length * 0.8);
  return new Set(told < 0 ? [] : times.flatMap((values, index) => values?.some(Boolean) && values.every((value, row) => !value || !times[told]![row] || Math.abs(value - times[told]![row]) < APART_MS) ? [index] : []));
}

/** Round LM-C65: the years systems fill in where there is no date yet: 0001, 1753, 1899, 1900, 1970, 2099, 2999, 9999. */
const FILLER_YEAR = /(^|\D)(0{3}[01]|1[0-8]\d\d|190[01]|1970|2099|2[1-9]\d\d|[3-9]\d{3})(\D|$)/;

/** Round LM-C65: whether a date stands for "none yet" ("1900-01-01", "9999-12-31", "01/01/1970", "0000-00-00"). */
export function isFillerDate(text: string, dayFirst = false): boolean {
  text = dashedDate(text) ?? text;
  if (!FILLER_YEAR.test(text)) return false;
  const time = changeTime(text, dayFirst);
  if (Number.isNaN(time)) return false;
  const date = new Date(time), year = date.getUTCFullYear();
  return year <= 1901 || year >= 2100 || (year === 1970 && date.getUTCMonth() === 0 && date.getUTCDate() === 1) || (year === 2099 && date.getUTCMonth() === 11 && date.getUTCDate() === 31);
}

const plain = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Round LM-C62: a code ("#1001", "SO-4711"), as Shopify names its orders in a column "Name". */
const CODE = /^#?[A-Z]{0,6}[-_ ]?\d{2,}$/i;

/** Round LM-C379: the start that a race's splits are counted from (csv-relative-times.ts) is a moment, and not the day of the others. */
const MADE_UP_START = `${MADE_UP_DAY} 00:00:00`;
/** A day without a time ("2025-03-04", or its midnight as a workbook or a city's data portal writes it). */
const isDay = (value: string) => !/\d:\d\d|\dT\d|\d{9}/.test(value) || /[ T](0?0:00(:00(\.0+)?)?Z?|12:00(:00)? ?AM)$/i.test(value);
const dayPart = (value: string) => value.trim().split(/[ T](?=\d)/)[0];

/** The day of a shift, a watch or a business day: it begins in the morning. */
const SHIFT_DAY = /^(?:watch|shift|duty|business|schicht|dienst)[ _-]?(?:date|day|datum|tag)$/;
/** Timed steps a row needs beside a day for the day to be no step of its own. */
const TIMED = 4;
/**
 * Round LM-C91: a day that only says on which one the first of several timed steps was ("Call Date" and "Watch Date" beside
 * "Received", "Dispatch", "On Scene"…): two more steps, at midnight, from which every call took half a day.
 */
function daysOfSteps(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): void {
  const timed = dates.filter((date) => date.step && !date.days && !date.notes && date.filled >= rows.length * 0.5);
  if (timed.length < TIMED) return;
  const first = timed[0], at = names.indexOf(first.name);
  for (const date of dates) {
    if (!date.step || !date.days) continue;
    const own = names.indexOf(date.name), both = rows.filter((row) => (row[own] ?? "").trim() && (row[at] ?? "").trim());
    // Round LM-C226: the day a shift began on is, for a call after midnight, the one before.
    const before = (row: readonly string[]) => SHIFT_DAY.test(plain(date.name)) && [row[at], row[own]].map((value) => Math.floor(changeTime(dayPart(value), dayFirst) / DAY)).reduce((day, shift) => day - shift) === 1;
    if (both.length && both.filter((row) => dayPart(row[own]) === dayPart(row[at]) || before(row)).length >= both.length * 0.95) { date.step = false; date.why = "day"; date.as = first.name; }
  }
}

const MADE_NAME = /^(?:\p{L}+[ _-])?(?:creation|created|entry|record|submission)[ _-]?(?:date|at|on|time)?$/iu;
/**
 * Round LM-C101: a moment said twice: the day beside the day and its time ("visit_start_date", "visit_start_datetime"), or
 * when a permit's record was made beside when it was filed. Every case had two steps for one thing done. Tells how many
 * dates that many rows have are no steps of their own.
 */
function saidAgain(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[]): number {
  let common = 0;
  const cells = new Map(dates.map((date) => { const at = names.indexOf(date.name); return [date.name, rows.map((row) => (row[at] ?? "").trim())]; }));
  for (const date of dates) {
    if (!date.step || date.notes) continue;
    const own = cells.get(date.name)!, filled = own.filter(Boolean).length;
    const twin = dates.find((other) => other !== date && other.step && !other.notes && (() => {
      const beside = cells.get(other.name)!, longer = date.days && !other.days && other.name.toLowerCase().startsWith(date.name.toLowerCase());
      if (!longer && !MADE_NAME.test(date.name)) return false;
      const agree = own.filter((value, row) => value && beside[row] && (longer ? dayPart(value) === dayPart(beside[row]).slice(0, dayPart(value).length) : value === beside[row])).length;
      return filled > 0 && agree >= filled * 0.98;
    })());
    if (twin) { date.step = false; date.why = "same"; date.as = twin.name; if (date.filled >= rows.length * 0.2) common++; }
  }
  return common;
}

/** Rows two days are told to be one by, the part of them that must agree, and the part that must be written in two ways. */
const TWICE_ROWS = 10, TWICE_SAME = 0.98, TWICE_WRITTEN = 0.9;
/**
 * Round LM-C311: one day in two columns, as it was typed and as somebody brought it into order ("Date_of_Breach" 10/16/2009, "breach_start"
 * 2009-10-16): two steps on each case for one thing. Where both are written alike, two things may have been done on one day. The fuller
 * column stays. Tells how many dates that many rows have are no steps of their own.
 */
function writtenTwice(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[]): number {
  const days = dates.filter((date) => date.step && date.days && !date.notes && !date.far).map((date) => {
    const at = names.indexOf(date.name), cells = rows.map((row) => (row[at] ?? "").trim()), dayFirst = slashDatesDayFirst(cells.filter(Boolean));
    return { date, cells, times: cells.map((cell) => fileTime(cell, dayFirst)) };
  });
  let common = 0;
  for (const [at, one] of days.entries()) for (const other of days.slice(at + 1)) {
    if (!one.date.step || !other.date.step) continue;
    const both = rows.flatMap((_, row) => Number.isFinite(one.times[row]) && Number.isFinite(other.times[row]) ? [row] : []);
    if (both.length < Math.max(TWICE_ROWS, Math.min(one.date.filled, other.date.filled) * 0.9)) continue;
    if (both.filter((row) => one.times[row] === other.times[row]).length < both.length * TWICE_SAME || both.filter((row) => one.cells[row] !== other.cells[row]).length < both.length * TWICE_WRITTEN) continue;
    const [kept, again] = other.date.filled > one.date.filled ? [other.date, one.date] : [one.date, other.date];
    again.step = false; again.why = "same"; again.as = kept.name;
    if (again.filled >= rows.length * 0.2) common++;
  }
  return common;
}

const BEGINS = /(^|[^a-z])(?:begin|start|from|beginn|von|debut|inicio)([^a-z]|$)/g, ENDS = /(^|[^a-z])(?:end|until|to|ende|bis|fin)([^a-z]|$)/g;
/**
 * Round LM-C216: dates still to come are no steps: how long the job applied for is to last ("BEGIN_DATE", "END_DATE" of a visa
 * application, three years on). Each application took three years. Where most of a column's days lie ahead of today, and the
 * beginning goes with its end. Tells how many dates that many rows have are no steps for it.
 */
function notYet(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean, now = Date.now()): number {
  const open = dates.filter((date) => date.step && !date.notes && !date.far);
  const ahead = open.filter((date) => {
    const at = names.indexOf(date.name), times = rows.map((row) => changeTime((row[at] ?? "").trim(), dayFirst)).filter(Number.isFinite);
    return times.length >= 5 && times.filter((time) => time > now + DAY).length > times.length * 0.5;
  });
  // A file made up or moved in time lies ahead as a whole.
  if (!ahead.length || open.length - ahead.length < 1) return 0;
  const stem = (name: string, words: RegExp) => { const own = plain(name); return own.replace(words, "$1$2") === own ? null : own.replace(words, "$1$2"); };
  const begun = open.filter((date) => !ahead.includes(date) && ahead.some((end) => { const of = stem(end.name, ENDS); return of !== null && stem(date.name, BEGINS) === of; }));
  const none = [...ahead, ...(open.length - ahead.length - begun.length >= 1 ? begun : [])];
  for (const date of none) { date.step = false; date.why = "plan"; }
  return none.filter((date) => date.filled >= rows.length * 0.2).length;
}

/** Round LM-C218: what was done on a day, unlike the day something is asked for. */
const DONE_ON = /(?:^|[ _])(?!need|request|requir|prefer|desir|expect|propos|plann|schedul|want|wish|estimat)[a-z]{2,}ed(?=[ _]|$)|(?:sent|paid|done|made|sold|built|held|left|begun|won|lost)(?:[ _-]?(?:at|on|date|day|time))?$|^(?:date[ _](?:of[ _])?)?(?:order|payment|invoice|delivery|shipping|approval|decision|review|completion|closing|sign ?off|bestell|liefer|rechnungs|zahlungs)(?:[ _-]?(?:date|day|datum|dato))?$/;
/**
 * Round LM-C218: the days an application is about ("First day of leave", "Date of event", "Return date"): beside the moment each
 * row was made they stand among its other dates, and most lie after what was done later on. A leave asked for in March for July
 * and approved the next day took four months. Tells how many dates that many rows have are no steps for it.
 */
function askedFor(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  const open = dates.filter((date) => date.step && !date.notes && !date.far).map((date) => { const at = names.indexOf(date.name); return { date, times: rows.map((row) => changeTime((row[at] ?? "").trim(), dayFirst)) }; });
  const [made, ...later] = open;
  // Where each row was made says so by the hour, and comes before all else.
  if (later.length < 2 || made.date.days || made.date.filled < rows.length * 0.95) return 0;
  const before = (a: number, b: number) => Math.floor(a / DAY) <= Math.floor(b / DAY);
  if (!later.every(({ times }) => { const both = times.flatMap((time, row) => Number.isFinite(time) && Number.isFinite(made.times[row]) ? [before(made.times[row], time)] : []); return both.filter(Boolean).length >= both.length * 0.95; })) return 0;
  const about = later.filter(({ date, times }, at) => date.days && !DONE_ON.test(plain(date.name.replace(/([a-z\d])([A-Z])/g, "$1 $2")).trim()) && later.slice(at + 1).some((next) => {
    if (next.date.days && !DONE_ON.test(plain(next.date.name).trim())) return false;
    const both = times.flatMap((time, row) => Number.isFinite(time) && Number.isFinite(next.times[row]) ? [!before(time, next.times[row])] : []);
    return both.length >= rows.length * 0.2 && both.filter(Boolean).length >= both.length * 0.5;
  }));
  if (!about.length || about.length === later.length) return 0;
  for (const { date } of about) { date.step = false; date.why = "plan"; }
  return about.filter(({ date }) => date.filled >= rows.length * 0.2).length;
}

const MADE_AHEAD = /^(?:scheduled|booked|planned|reserved)[ _-]?(?:day|on|at|date|time|datetime)$/;
/**
 * Round LM-C216: "ScheduledDay" beside "AppointmentDay" is when the appointment was made, not for when: on nearly every row it lies
 * at or before the day it was made for, and has a time where that has none. Tells how many more steps there are.
 */
function madeAhead(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  const made = dates.filter((date) => date.why === "plan" && !date.days && MADE_AHEAD.test(plain(date.name.replace(/([a-z\d])([A-Z])/g, "$1_$2")).trim())), done = dates.filter((date) => date.step && !date.notes);
  if (made.length !== 1 || done.length !== 1 || !done[0].days) return 0;
  const [from, to] = [made[0], done[0]].map((date) => names.indexOf(date.name));
  const both = rows.map((row) => [row[from], row[to]].map((value) => changeTime((value ?? "").trim(), dayFirst))).filter((pair) => pair.every(Number.isFinite));
  if (both.length < rows.length * 0.5 || both.filter(([first, then]) => Math.floor(first / DAY) <= Math.floor(then / DAY)).length < both.length * 0.95) return 0;
  made[0].step = true;
  delete made[0].why;
  return made[0].filled >= rows.length * 0.2 ? 1 : 0;
}

const SENT = /(?:^|[^a-z])sent(?:[^a-z]|$)/, VIEWED = /^(?:date |first )?(?:viewed|opened)(?:[ _](?:at|on|date|time))?$/;
const BOOKED_ON = /^date[ _-](?:scheduled|booked)$/, BOOKED_BY = /^(?:scheduled|booked)[ _-]by$/;
/**
 * Round LM-C242: "Date Scheduled" beside "Scheduled By" (Acuity's appointments) is the day somebody booked, not one planned: it lies at or
 * before every other date of its row. Tells how many more steps there are.
 */
function bookedOn(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  const booked = dates.find((date) => date.why === "plan" && BOOKED_ON.test(plain(date.name).trim())), done = dates.filter((date) => date.step && !date.notes);
  if (!booked || !done.length || !names.some((name) => BOOKED_BY.test(plain(name).trim()))) return 0;
  const day = (row: readonly string[], date: MilestoneDate) => Math.floor(changeTime((row[names.indexOf(date.name)] ?? "").trim(), dayFirst) / DAY);
  const both = rows.map((row) => [day(row, booked), Math.min(...done.map((date) => day(row, date)).filter(Number.isFinite))]).filter((pair) => pair.every(Number.isFinite));
  if (both.length < rows.length * 0.5 || both.filter(([first, then]) => first <= then).length < both.length * 0.95) return 0;
  booked.step = true;
  delete booked.why;
  return booked.filled >= rows.length * 0.2 ? 1 : 0;
}

const WHAT_SCHEDULED = /^(?:[a-z][a-z -]*[a-z][ _-])?(?:scheduled|booked)(?:[ _-](?:at|on|date|time|dttm|datetime))?$/;
/**
 * Round LM-C290: "Interview scheduled" between "Screened" and "Interview held" may be when it was agreed or the day it was agreed for. It is a
 * step where it comes after the date before it and lies before the one after it, on another day: a plan lies on the day itself. Tells
 * how many more steps there are.
 */
function scheduledFirst(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  let more = 0;
  const day = (row: readonly string[], date: MilestoneDate) => Math.floor(changeTime((row[names.indexOf(date.name)] ?? "").trim(), dayFirst) / DAY);
  for (const [at, date] of dates.entries()) {
    if (date.why !== "plan" || date.notes || !WHAT_SCHEDULED.test(plain(date.name.replace(/([a-z\d])([A-Z])/g, "$1 $2")).trim())) continue;
    const before = dates.slice(0, at).filter(({ step, notes }) => step && !notes).at(-1), after = dates.slice(at + 1).find(({ step, notes }) => step && !notes);
    if (!before || !after) continue;
    const both = rows.map((row) => [day(row, before), day(row, date), day(row, after)]).filter((days) => days.every(Number.isFinite));
    if (both.length < 10 || both.filter(([first, own, then]) => first <= own && own < then).length < both.length * 0.7 || both.filter(([, own, then]) => own <= then).length < both.length * 0.98) continue;
    date.step = true;
    delete date.why;
    if (date.filled >= rows.length * 0.2) more++;
  }
  return more;
}

/** Round LM-C323: dates with a time beside the one that was agreed for, at least, and the part of the rows that must have one of them on the day. */
const BESIDE_AGREED = 3, TURNED_UP = 0.95, /** Round LM-C335: of all of them, whatever kept the others away. */ TURNED_UP_LEAST = 0.4;
/**
 * Round LM-C323: "Appointment" beside "Gate In" and "Gate Out" is what was agreed (agreed-times.ts), and no step. Where many never came, the row has
 * nothing but that date, and says by its status what became of it (`onlyPlanned`): there it stays one. Tells how many fewer steps there are.
 *
 * Round LM-C335: not where a status or the date of a cancellation says why nobody came. A restaurant's "Reserved For" came before "Arrived" for one half
 * and after it for the other, nine ways through one evening, and 15% of the bookings "ended with “Reserved For”": the no-shows, and those called
 * off, for which that evening never came. Who stayed away has a step of its own (`stayedAway`).
 */
function agreedFor(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  const steps = dates.filter((date) => date.step && !date.notes && !date.days);
  if (steps.length <= BESIDE_AGREED || !steps.some(({ name }) => agreedName(name))) return 0;
  const times = new Map(steps.map((date) => [date, rows.map((row) => { const text = (row[names.indexOf(date.name)] ?? "").trim(); return text ? changeTime(text, dayFirst) : NaN; })]));
  const round = new Map([...times].map(([date, own]) => [date, onQuarters(own)])), done = steps.filter((date) => round.get(date)! < SELDOM_ON_QUARTERS).map((date) => times.get(date)!);
  if (done.length < BESIDE_AGREED) return 0;
  const off = steps.filter(({ name }) => OFF_ON.test(nameWords(name).map(plain).join(" "))).map((date) => times.get(date)!), says = names.flatMap((name, at) => dates.some((date) => date.name === name) || !STATUS_OF_ROW.test(plain(name.trim())) ? [] : [at]);
  const excused = (row: number) => off.some((own) => !Number.isNaN(own[row])) || says.some((at) => { const said = (rows[row][at] ?? "").trim(); return DID_NOT_COME.test(said) || isGivenUp(said) || YET_TO_DO.test(plain(said)); });
  const agreed = steps.filter((date) => {
    if (!agreedName(date.name) || !(round.get(date)! >= ON_QUARTERS)) return false;
    let came = 0, due = 0;
    times.get(date)!.forEach((time, row) => { if (Number.isNaN(time)) return; const there = done.some((own) => Math.abs(own[row] - time) < DAY); if (there) came++; if (there || !excused(row)) due++; });
    return came >= TURNED_UP * due && came >= TURNED_UP_LEAST * date.filled;
  });
  for (const date of agreed) { date.step = false; date.why = "plan"; }
  return agreed.filter((date) => date.filled >= rows.length * 0.2).length;
}

/** What a list of absences is called by, in a column's name or its values, when one is asked for, and when somebody says yes or no. */
const LEAVE = /(?<!\p{L})(?:(?:sick|annual|parental|maternity|unpaid|type of )?leave(?![ds])|absences?|time[ _-]?off|vacations?|holidays?|pto(?!\p{L})|(?:sonder|bildungs|eltern|rest)?urlaub|abwesenheit|fehlzeit|conges?(?!\p{L})|ausencia|vacaciones|permiso|ferie|assenza|verlof|afwezigheid)/u,
  ASKED = /(?<!\p{L})(?:request|appl(?:ied|ication)|submi(?:tted|ssion)|created|beantragt|antrag|eingereicht|gestellt|erstellt|demande|solicit|richiest|aangevraagd|aanvraag)/u,
  ANSWERED = /(?<!\p{L})(?:approv|decision|decided|rejected|granted|reviewed|entschied|genehmig|freigegeben|bearbeitet|valid[eé]|traite|resuelt|aprobad|approvat|goedgekeurd|beoordeeld)/u;
/** Rows whose leave begins after it was asked for, at least: somebody ill asks for it afterwards. */
const ASKED_AHEAD = 0.6;
/**
 * Round LM-C317: a list of requests for leave has the days asked for ("Von", "Bis") beside when the request was made and when it was answered. The days
 * are what is asked, no steps of the way: they opened as such, with whoever asks for the case and the number of days as part of it, and said nothing of how
 * long people wait for an answer. Marks them, and says how many of them there are.
 */
function leaveAskedFor(names: readonly string[], rows: readonly string[][], dates: MilestoneDate[], dayFirst: boolean): number {
  const steps = dates.filter((date) => date.step && !date.notes && date.status === undefined), says = (name: string, words: RegExp) => nameWords(name).some((word) => words.test(word));
  const from = steps.find((date) => date.days && says(date.name, FIRST_DAY)), to = steps.find((date) => date !== from && date.days && says(date.name, LAST_DAY)), others = steps.filter((date) => date !== from && date !== to);
  const asked = others.find((date) => ASKED.test(plain(date.name))), answered = others.find((date) => date !== asked && ANSWERED.test(plain(date.name)));
  if (!from || !to || !asked || !answered || others.length > 4) return 0;
  const some = rows.slice(0, 50);
  if (!names.some((name, at) => LEAVE.test(plain(name)) || some.filter((row) => LEAVE.test(plain((row[at] ?? "").slice(0, 60)))).length >= some.length * 0.3)) return 0;
  const pairs = rows.map((row) => [asked, from].map(({ name }) => fileTime(row[names.indexOf(name)], dayFirst))).filter((both) => both.every(Number.isFinite));
  if (pairs.length < 5 || pairs.filter(([first, then]) => first <= then + DAY).length < pairs.length * ASKED_AHEAD) return 0;
  for (const date of [from, to]) { date.step = false; date.why = "plan"; date.asked = true; }
  return 2;
}

/** Round LM-C119: "Ordered by" names whoever ordered, not an order. */
const SIGNED_BY = /[_ ](by|von|door|par|por)$/i;

/**
 * Round LM-C284: a blood bank's list has "Expired" beside "Issued" and "Discarded": when a unit was thrown away as nobody had asked for it in time. It was
 * read as a day to come, as "Expiry date" is, so these units seemed to be still there. What ran out did so in some of the rows; a day it will is given in nearly all.
 */
const RAN_OUT = /^(?:date[_ ]?)?(?:expired|expirad[oa]|expirée?s?)(?:[_ ]?(?:at|on|le|el|em|date))?$/i, RAN_OUT_AT_MOST = 0.8;

/**
 * The sampled rows' date columns and id-like columns. Round LM-C62: a date few rows have ("Cancelled at" of one order
 * in twenty) is a step too, where the table has others; it was not offered at all. `common` counts those a fifth of
 * the rows have.
 */
function sampledColumns(names: readonly string[], rows: readonly string[][]) {
  const valuesOf = (index: number) => rows.map((row) => (row[index] ?? "").trim()).filter((value) => value !== "" && !NO_VALUE.test(value));
  const epochs = epochColumns(names, rows);
  const dates: MilestoneDate[] = [];
  const ids: Array<{ name: string; unique: boolean; distinct: number; filled: number }> = [];
  let common = 0, fillers = false;
  // Round LM-C83: a record within the record that has an id and a creation date or a title ("milestone.id", "milestone.created_at" of
  // an issue as a service's answer writes it) is another thing with dates of its own; "payment.paid_at" is this one's.
  const others = new Set(names.flatMap((name) => /^(?!case:)(\S+)\.id$/i.exec(name)?.[1] ?? []).filter((of) => names.some((name) => name.startsWith(`${of}.`) && /^(created?(_?at|_?on|_?date)?|title|name|url|web_url|html_url)$/i.test(name.slice(of.length + 1)))));
  const ofAnother = (name: string) => [...others].some((of) => name.startsWith(`${of}.`));
  // Round LM-C103: a truck or a ship is loaded; a row is where nothing else is moved.
  const moved = names.some((name) => /gate|discharg|unload|depart|arriv|dispatch|deliver|shipp|picked|packed|sail/.test(plain(name)));
  // Round LM-C298: and what was found, handed in or received is stored on a shelf.
  const taken = names.some((name) => /found|handed|received|collect|returned|dispos|picked/.test(plain(name)));
  const ofSystem = (name: string) => SYSTEM_NAME.test(name) && !(moved && /^loaded/.test(name)) && !((moved || taken) && /^stored/.test(name));
  names.forEach((name, index) => {
    const values = valuesOf(index);
    // Round LM-C60: a record's system dates ("sys_created_on" beside ServiceNow's "opened_at") are no step either.
    const why = isStageDate(name) ? undefined
      : plannedColumnName(name) || EXPIRY_NAME.test(plain(name)) && !(RAN_OUT.test(name.trim()) && values.length <= RAN_OUT_AT_MOST * rows.length) ? "plan" as const : LAST_NAME.test(plain(name)) || LAST_NAME.test(plain(name.replace(/([a-z\d])([A-Z])/g, "$1 $2"))) ? "last" as const : ofSystem(plain(name)) ? "system" as const
        : BIRTH_NAME.test(plain(name)) ? "birth" as const : ofAnother(name) ? "other" as const : undefined;
    if (!values.length) {
      if (!why && rows.length && (isStageDate(name) || DATE_NAME.test(plain(name.trim())) || /[a-z]Date$/.test(name.trim()))) dates.push({ name, filled: 0, step: false, why: "empty" });
      return;
    }
    if (areDates(values) || epochs.has(index)) {
      // Round LM-C90: a date that stands for none is the same one over and over; hospital data moved into the next century (MIMIC) is not.
      const later = values.filter((value) => isFillerDate(value)), far = new Set(later).size > Math.max(3, later.length * 0.3), filled = values.length - (far ? 0 : later.length);
      if (filled < values.length && !why) fillers = true;
      if (!why && filled >= rows.length * 0.2) common++;
      const none = why ?? (filled ? undefined : "empty" as const);
      dates.push({ name, filled, step: !none, ...(none ? { why: none } : {}), ...(far ? { far } : {}), ...(values.every(isDay) && !values.every((value) => value === MADE_UP_START) ? { days: true } : {}), ...wordsAmong(values) });
      return;
    }
    if (areDatedNotes(values)) { dates.push({ name, filled: values.length, step: false, why: "notes", notes: true, ...(areWorkNotes(values) ? { work: true } : {}), ...(notesNameSteps(values) ? { said: true } : {}) }); return; }
    // Round LM-C65: or a first column of codes that never repeat, whatever its name ("Contract": C-0001, C-0002, …).
    const codes = index === 0 && new Set(values).size === values.length && values.length === rows.length && !KIND_NAME.test(plain(name));
    // Round LM-C239: a number under a word written as one ("Belegnummer", "Factuurnummer") where every row has its own.
    const compound = /\p{Ll}(?:nummer|nr)\.?$/u.test(name.trim()) && !SERIAL_NUMBER.test(plain(name.trim())) && values.length >= rows.length * 0.95 && new Set(values).size === values.length;
    if ((compound || ID_NAME.test(plain(name)) && !SIGNED_BY.test(name.trim()) || /[a-z\d](Id|ID)$/.test(name.trim())) && !KIND_NAME.test(plain(name)) && !perOne(name) || (codes || plain(name.trim()) === "name") && values.every((value) => CODE.test(value))) ids.push({ name, unique: new Set(values).size === values.length, distinct: new Set(values).size, filled: values.length });
  });
  // Round LM-C70: HubSpot's "Create Date" and "Close Date" say again when a deal entered its first and its last stage:
  // each case began and ended with two steps at one moment.
  const stages = dates.filter((date) => date.step && isStageDate(date.name));
  if (stages.length > 1) for (const date of dates) {
    if (!date.step || isStageDate(date.name)) continue;
    const own = names.indexOf(date.name), twins = new Map<string, number>();
    let same = 0;
    for (const row of rows) {
      const value = (row[own] ?? "").trim(), equal = value ? stages.filter((stage) => (row[names.indexOf(stage.name)] ?? "").trim() === value) : [];
      if (equal.length) same++;
      for (const { name } of equal) twins.set(name, (twins.get(name) ?? 0) + 1);
    }
    if (same >= 0.9 * date.filled) { date.step = false; date.why = "same"; date.as = [...twins].sort((x, y) => y[1] - x[1])[0][0]; }
  }
  // Round LM-C242: "Date viewed" of an offer or a contract beside "Date sent" (PandaDoc) is when whom it was sent to looked at it.
  if (dates.some((date) => date.step && SENT.test(plain(date.name)))) for (const date of dates) if (date.why === "last" && date.filled && VIEWED.test(plain(date.name).trim())) {
    date.step = true;
    delete date.why;
    if (date.filled >= rows.length * 0.2) common++;
  }
  common -= saidAgain(names, rows, dates);
  common -= writtenTwice(names, rows, dates);
  common -= plannedBesideDone(rows, dates);
  const slashes = slashDatesDayFirst(dates.filter((date) => !date.notes).flatMap((date) => valuesOf(names.indexOf(date.name))));
  common -= notYet(names, rows, dates, slashes);
  common -= askedFor(names, rows, dates, slashes);
  common -= leaveAskedFor(names, rows, dates, slashes);
  common -= agreedFor(names, rows, dates, slashes);
  common += madeAhead(names, rows, dates, slashes);
  common += bookedOn(names, rows, dates, slashes);
  common += scheduledFirst(names, rows, dates, slashes);
  common += dealDates(names, rows, dates, slashes);
  common += statusDates(names, rows, dates, slashes);
  common += standingDates(names, rows, dates, slashes);
  common += madeFirst(names, rows, dates, slashes);
  daysOfSteps(names, rows, dates, slashes);
  stepOutcomes(names, rows, dates, slashes);
  closedByStatus(names, rows, dates, slashes);
  const dayFirst = slashDatesDayFirst(dates.flatMap((date) => {
    const values = valuesOf(names.indexOf(date.name));
    return date.notes ? values.flatMap((value) => datedNotes(value).map((note) => note.date)) : values;
  }));
  return { dates, ids, dayFirst, common, ...(fillers ? { fillers } : {}) };
}

/** Round LM-C74: the date columns of one of several tables opened together, each a step or not (see step-tables.ts). */
export const tableDates = (names: readonly string[], rows: readonly string[][]): Pick<MilestoneColumns, "dates" | "dayFirst"> => sampledColumns(names, rows);

const FIRST_FOUND = /^(?:date )?first (?:detected|discovered|introduced|seen|found|observed)(?: (?:at|on|date|time|datetime))?$/, FIXED = /^(?:(?:date|last|date last) )?(?:fixed|remediated|mitigated|resolved)(?: (?:at|on|date|time|datetime))?$/;
/**
 * Round LM-C238: a scanner's list of what is wrong with each computer (Qualys, Tenable: "First Detected", "Last Detected", "Date Last
 * Fixed"): each row is one finding, from when it was found to when it was put right. It opened with the computers for cases and
 * without the findings that are still open. When it was last seen is no step.
 */
function foundAndFixed(dates: readonly MilestoneDate[]): boolean {
  const named = (words: RegExp) => dates.find((date) => !date.notes && date.filled > 0 && words.test(nameWords(date.name).join(" ")));
  const found = named(FIRST_FOUND), fixed = named(FIXED);
  if (!found || !fixed) return false;
  for (const date of dates) { date.step = date === found || date === fixed; if (date.step) delete date.why; else date.why ??= "last"; }
  return true;
}

/**
 * Round LM-C59: the date columns of any table with two that could be steps (an order line's "Created on",
 * "Ship date", "Billing date"), offered as steps; `caseColumn` null: the table is not one row per case.
 */
export function dateStepColumns(names: readonly string[], rows: readonly string[][]): MilestoneColumns | null {
  if (!rows.length || names.length < 3) return null;
  const { dates, ids, dayFirst, common, fillers } = sampledColumns(names, rows);
  if (foundAndFixed(dates)) return { caseColumn: null, dates, dayFirst, ...(fillers ? { fillers } : {}), likely: true, eachRow: true };
  if (common < 2) return null;
  const steps = dates.filter((date) => date.step && !date.notes).map((date) => date.name), eachRow = rowsWithDates(names, rows, steps, dayFirst) || rowsAreRides(names, rows, steps, dayFirst) || rowsBetweenDates(names, rows, dates, dayFirst) || dates.some((date) => date.asked) && !ids.some((id) => id.unique);
  return { caseColumn: null, dates, dayFirst, ...(fillers ? { fillers } : {}), ...(eachRow ? { likely: true, eachRow, ...lastDay(names, rows, dates, dayFirst) } : datesAlongRows(names, rows, dates, dayFirst) ? { likely: true, ...partsOfCase(names, rows, dates) } : {}) };
}

const FIRST_DAY = /^(?:start(?:s|ing)?|begin(?:s|n|ning)?|beginn(?:datum)?|anfang(?:sdatum)?|startdatum|from|von|vom|ab|du|debut|desde|inicio|inizio|dal|van|fra|fran|first)$/, LAST_DAY = /^(?:end(?:s|ing)?|ende|enddatum|until|till|to|thru|through|bis|fin|au|hasta|fim|fine|al|tot|einde?|einddatum|til|slut|last)$/;
/** Of the rows, those that begin and end on one day, or whose number of days says so, for the last day to count. */
const ON_ONE_DAY = 0.03, DAYS_SAY = 0.8;
/**
 * Round LM-C279: an absence "from 3 March to 7 March" lasts five days and one "from 3 to 3 March" one: read as moments they took four days and
 * none. Where rows begin and end on the same day, or a column has the number of days with the last one, that day counts as a whole.
 */
function lastDay(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): { through?: { from: string; to: string } } {
  const steps = dates.filter((date) => date.step);
  if (steps.length !== 2 || steps.some((date) => !date.days || date.notes || date.status !== undefined)) return {};
  const said = (name: string, words: RegExp) => nameWords(name).some((word) => words.test(word)), [from, to] = steps.map(({ name }) => name);
  if (!said(from, FIRST_DAY) || !said(to, LAST_DAY)) return {};
  const lasts = rows.map((row) => (fileTime(row[names.indexOf(to)], dayFirst) - fileTime(row[names.indexOf(from)], dayFirst)) / DAY), known = lasts.filter((days) => days >= 0);
  if (known.length < 5) return {};
  const counts = names.some((_, at) => { const both = lasts.flatMap((days, row) => { const cell = (rows[row][at] ?? "").trim(); return days >= 0 && /^\d{1,3}$/.test(cell) ? [Number(cell) === days + 1] : []; }); return both.length >= DAYS_SAY * known.length && both.filter(Boolean).length >= DAYS_SAY * both.length; });
  const oneDay = known.filter((days) => days === 0).length;
  return counts || oneDay >= 2 && oneDay >= ON_ONE_DAY * known.length ? { through: { from, to } } : {};
}
/** Round LM-C279: whether each row lasts from one of its two dates to the other, as an absence or a booking does (csv-lasting-rows.ts). */
function rowsBetweenDates(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): boolean {
  const steps = dates.filter((date) => date.step);
  if (steps.length !== 2 || steps.some((date) => date.notes || date.status !== undefined)) return false;
  const [from, to] = steps.map(({ name }) => names.indexOf(name));
  return rowsLast(names, rows, { names: [names[from], names[to]], times: rows.map((row) => [fileTime(row[from], dayFirst), fileTime(row[to], dayFirst)] as const) }, dates.map(({ name }) => names.indexOf(name)));
}

/**
 * Round LM-C140: whether a table of one row per case is read by its days though one of them has its time in a column beside it.
 * Orders with "Order Date", "Order Time" and "Date Shipped" were cases of one step each, called by the customer; the other
 * dates have no time either.
 */
export const daysOfRows = ({ caseColumn, lines, dates }: MilestoneColumns, guessed: string | undefined): boolean => caseColumn !== null && (caseColumn === guessed || guessed !== undefined && !caseNamed(guessed) && !subjectNamed(guessed)) && !lines && dates.every((date) => !date.step || date.days);

/**
 * Round LM-C245: whether each row, with an id of its own, has three points in time or more besides ("Check-In Time", "Exam Start"
 * and "Check-Out Time" of athenahealth's appointments), which say more than the date and the time it was planned for.
 */
export const timesOfRows = ({ caseColumn, lines, dates }: MilestoneColumns): boolean => caseColumn !== null && !lines && dates.filter((date) => date.step && !date.days && !date.notes).length >= 3;

/** Values a status has at most to be how each row came out, and the part of what comes back whose rows all have the same one. */
const RESULTS = 4, ALL_THE_SAME = 0.5;
/**
 * Round LM-C341: whether a status says how each row came out and not what happened next: the tests of a laboratory's samples, each with its days from
 * login to review, are "A" (accepted) or "R" (to be repeated). They opened as events called "A" and "R" at one of the five dates. Where a status is what
 * happened, the rows of a case have one after the other.
 */
function resultOfRow(names: readonly string[], rows: readonly string[][], at: number): boolean {
  if (!/(?:^|[ _])(?:status|state|result|outcome)$/i.test(names[at].trim()) || new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)).size > RESULTS) return false;
  const id = names.findIndex((name, index) => index !== at && ID_NAME.test(plain(name)) && !SIGNED_BY.test(name.trim()));
  if (id < 0) return false;
  const own = new Map<string, { rows: number; values: Set<string> }>();
  for (const row of rows) { const key = (row[id] ?? "").trim(), item = own.get(key) ?? { rows: 0, values: new Set<string>() }; if (!key) continue; item.rows++; item.values.add((row[at] ?? "").trim()); own.set(key, item); }
  const several = [...own.values()].filter((item) => item.rows > 1);
  return several.length > 0 && several.filter((item) => item.values.size === 1).length >= ALL_THE_SAME * several.length;
}

/** The part of the rows of a case that must each have another value for the column to tell them apart. */
const EACH_ANOTHER = 0.8;
/** Round LM-C341: of rows that each came out some way (`resultOfRow`), what their case's others are told from them by: a sample's tests, each begun and reviewed by itself. */
function partsOfCase(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[]): { beside?: string } {
  if (!names.some((name, at) => surelyStep(name) && resultOfRow(names, rows, at))) return {};
  const id = names.findIndex((name) => ID_NAME.test(plain(name)) && !SIGNED_BY.test(name.trim())), cell = (row: readonly string[], at: number) => (row[at] ?? "").trim(), own = new Map<string, string[][]>();
  for (const row of rows) own.set(cell(row, id), [...own.get(cell(row, id)) ?? [], [...row]]);
  const several = [...own].flatMap(([key, held]) => key && held.length > 1 ? [held] : []);
  const beside = names.find((name, at) => at !== id && !dates.some((date) => date.name === name) && !personNamed(name) && !surelyStep(name) && rows.every((row) => /\p{L}{2}/u.test(cell(row, at))) && new Set(rows.map((row) => cell(row, at))).size <= rows.length * 0.25
    && several.filter((held) => new Set(held.map((row) => cell(row, at))).size >= EACH_ANOTHER * held.length).length >= ALL_THE_SAME * several.length);
  return beside === undefined ? {} : { beside };
}

/** Dates a row has at least to be read as the way of one unit, one visit or one line of its case. */
const ALONG = 4;
/**
 * Round LM-C91: whether each row is a way of its own through the dates of its columns ("Received, Dispatch, On Scene, Available"
 * of every engine sent to a fire), where nothing is named as a step or a state: the rows opened as events called by how
 * the call ended, and none of the times in them was used.
 */
function datesAlongRows(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): boolean {
  const steps = dates.filter((date) => date.step && !date.notes && date.filled >= rows.length * 0.5).map((date) => names.indexOf(date.name));
  if (steps.length < ALONG || names.some((name) => surelyStep(name) && !dates.some((date) => date.name === name) && new Set(rows.map((row) => row[names.indexOf(name)])).size > 1 && !resultOfRow(names, rows, names.indexOf(name)))) return false;
  let next = 0, forth = 0;
  for (const row of rows) {
    const times = steps.map((index) => changeTime((row[index] ?? "").trim(), dayFirst)).filter((time) => !Number.isNaN(time));
    for (let at = 1; at < times.length; at++) { next++; if (times[at] >= times[at - 1]) forth++; }
  }
  return next > 0 && forth >= next * 0.9;
}

/** Round LM-C311: rows and dates a study's table has at least where most of its dates are on few rows. */
const WATCHED_ROWS = 10, WATCHED_DATES = 4;
/** Round LM-C308: rows beyond the first of their case from which on it is no chance that they hold the same dates. */
const LINES_APART = 10;
/** Round LM-C62: whether each case has one date at most in every date column (on one of its rows, or the same on all). */
function oneDateEach(names: readonly string[], rows: readonly string[][], caseColumn: string, dates: readonly MilestoneDate[]): boolean {
  const caseAt = names.indexOf(caseColumn);
  if (dates.some((date) => date.notes)) return false;
  return dates.every((date) => {
    const index = names.indexOf(date.name), first = new Map<string, string>();
    return rows.every((row) => {
      const id = (row[caseAt] ?? "").trim(), value = (row[index] ?? "").trim();
      if (!id || !value) return true;
      const known = first.get(id);
      if (known === undefined) { first.set(id, value); return true; }
      return known === value;
    });
  });
}

/** Times of day a row holds at least to be read as a case's milestones: a date with one or two is an event with its start and end. */
const CLOCKS = 3;
/** Round LM-C289: how many different times a timetable has at most, as a part of the rows; and rows with a time only few have. */
const TIMETABLE = 0.2, SELDOM = 2;
/** The part of a row's times that may lie before the one before them. */
const GO_BACK = 0.2;
/** The next time in a row is on the next day when it is earlier than the one before it by more than this (seconds): less is a slip. */
const MIDNIGHT = 6 * 3600;
const DAY = 86_400_000;
/** Seconds from one time of day to the next one (the next day's where it is earlier). */
const secondsOn = (seconds: number) => (seconds % 86_400 + 86_400) % 86_400;
/** "Break start" says when, though "Break" says how long. */
const CLOCK_EDGE = /(^|[^a-z])(start|begin|beginn|end|ende|stop|from|von|to|bis)([^a-z]|$)/;

/**
 * Round LM-C71: a sheet of one row per case with one day and the times of day things happened ("Date, On block, Doors
 * open, Off block" of an aircraft's turnaround; "Patient in, Knife to skin, Closure, Patient out" of a theatre list; the
 * dock's or the shift's sheet). The times are read as steps on the row's day, past midnight on the next one. A case is a
 * row's own id, or an id that comes back on other days (the flight number) with its day.
 */
export function clockMilestones(names: readonly string[], rows: readonly string[][]): MilestoneColumns | null {
  const valuesOf = (index: number) => rows.map((row) => (row[index] ?? "").trim()).map((value) => NO_VALUE.test(value) ? "" : value);
  const share = (values: readonly string[], test: (value: string) => boolean) => { const filled = values.filter(Boolean); return filled.length >= Math.max(3, 0.2 * rows.length) && filled.filter(test).length >= 0.9 * filled.length; };
  const columns = names.map((name, index) => ({ name, index, values: valuesOf(index), planned: plannedColumnName(name) }));
  const days = columns.filter((column) => share(column.values, looksLikeDateOnly) && column.values.filter(Boolean).length >= 0.9 * rows.length);
  const timed = columns.filter((column) => !days.includes(column) && share(column.values, looksLikeTimeOfDay)), sure = timed.filter(({ name }) => !spanName(name) || CLOCK_EDGE.test(plain(name)));
  // Round LM-C290: "Break" says how long ("00:30"), and on a shift's sheet when: at 10:15, between the other times of its row.
  const within = ({ values }: { values: readonly string[] }) => {
    const both = values.flatMap((value, row) => { const own = clockSeconds(value), others = sure.map((clock) => clockSeconds(clock.values[row])).filter((time) => !Number.isNaN(time)); return Number.isNaN(own) || others.length < 2 ? [] : [secondsOn(own - others[0]) < secondsOn(others.at(-1)! - others[0])]; });
    return both.length >= 5 && both.filter(Boolean).length >= 0.95 * both.length;
  };
  const clocks = timed.filter((column) => sure.includes(column) || within(column));
  let facts = clocks.filter((column) => !column.planned);
  // Round LM-C279: a day and a time each for when a row's absence or booking began and ended ("Beginndatum, Beginnzeit, Enddatum, Endzeit").
  const spans = rowsBetweenClocks(names, rows, days, facts);
  if (spans) return spans;
  // Round LM-C216: two are enough where each row has an id of its own and nothing says what happened (the food orders of a delivery
  // service: "ID", "Order_Date", "Time_Orderd", "Time_Order_picked"): the couriers were the cases, and the minutes it took their steps.
  const eachItsOwn = () => /^(?:\w+[ _-])?(?:id|no|nr|key|number)$|[a-z](?:Id|ID)$/i.test(names[0].trim()) && columns[0].values.every(Boolean) && new Set(columns[0].values).size === rows.length && !suggestCsvColumns(names).activityColumn
    && !names.some((name, at) => at > 0 && (surelyStep(name) && !days.some((day) => day.index === at) || caseNamed(name) && /(?:id|no|nr|key|number|nummer|ref|case|order|ticket)$/i.test(name.trim()) && !/type|kind|class/i.test(name) && !personNamed(name) && new Set(columns[at].values).size > 1));
  const stem = (name: string) => nameWords(name).filter((word) => !DATE_WORD.test(word)).join(" ");
  // Round LM-C304: and where the timetable stands beside both of them (the flights of New York: "dep_time", "sched_dep_time", "arr_time", "sched_arr_time"):
  // the planes were the cases, the airports they left from their steps, and nothing said how late they came.
  const againstPlan = () => facts.every((clock) => { const own = stem(clock.name); return own !== "" && clocks.some((plan) => plan.planned && stem(plan.name).split(" ").includes(own)); }) && !suggestCsvColumns(names).activityColumn;
  const ridden = days.length > 0 && facts.length === 2 && rows.length >= 10 && againstPlan();
  if (!days.length || facts.length < CLOCKS && !ridden && !(facts.length === 2 && rows.length >= 10 && eachItsOwn())) return null;
  const main = days.find((column) => !column.planned) ?? days[0];
  const dayOf = (clock: { name: string }) => days.find((column) => stem(column.name) !== "" && stem(column.name) === stem(clock.name)) ?? main;
  // Times that do not follow each other along the row are something else (a set-up time, opening hours).
  const backs = (without: readonly { index: number }[]) => {
    const shared = facts.filter((clock) => !without.some(({ index }) => index === clock.index) && dayOf(clock) === main);
    const steps = shared.map(() => 0), back = shared.map(() => 0);
    for (let row = 0; row < rows.length; row++) {
      let before = NaN;
      for (const [at, clock] of shared.entries()) {
        const time = clockSeconds(clock.values[row]);
        if (Number.isNaN(time)) continue;
        if (!Number.isNaN(before)) { steps[at]++; if (time < before && before - time <= MIDNIGHT) back[at]++; }
        before = time;
      }
    }
    const sum = (counts: readonly number[]) => counts.reduce((all, count) => all + count, 0);
    return { share: sum(steps) ? sum(back) / sum(steps) : 0, one: steps.some((count, at) => count >= 0.5 * rows.length && back[at] > 0.5 * count) };
  };
  // Round LM-C289: a ferry's vehicles have the "Departure" they are booked on, one of four times of the day, before those they checked in, were loaded and sailed at; a practice's patients an
  // "Appointment" on the quarter of an hour. As these seemed to go back, the table opened by the dates it had besides, or as events. What the timetable says is no step, and stays a column: by it
  // is told that lorries wait longest for the 23:30.
  const onQuarters = (clock: { values: readonly string[] }) => { const filled = clock.values.filter(Boolean); return filled.filter((value) => clockSeconds(value) % 900 === 0).length / filled.length; };
  const set = (clock: { values: readonly string[] }) => { const filled = clock.values.filter(Boolean); return filled.length >= 0.9 * rows.length && (new Set(filled).size <= TIMETABLE * filled.length || onQuarters(clock) >= 0.95 && facts.some((other) => onQuarters(other) < 0.5)); };
  // One of them, else all: a delivery's "Window from" and "Window to".
  // Round LM-C290: those on the quarter of an hour first: a festival's volunteers check in at few different times too, as each shift starts at one of four, and "Checked in" was
  // taken for the timetable and "Shift start" and "Shift end" for what happened.
  const along = backs([]), given = along.share > GO_BACK || along.one ? facts.filter(set) : [], round = given.filter((clock) => onQuarters(clock) >= 0.95), fixed = along.share > GO_BACK ? given : round;
  // One column that goes back on most rows is enough to ask for a timetable, and without one no reason to give the list up: some lists do not have their steps in order.
  const timetable = [round, ...round.map((clock) => [clock]), ...fixed.map((clock) => [clock]), fixed].filter((some) => some.length && facts.length - some.length >= CLOCKS).find((some) => { const left = backs(some); return left.share <= GO_BACK && !(left.one && along.one); }) ?? (along.share > GO_BACK ? null : []);
  if (!timetable) return null;
  facts = facts.filter((clock) => !timetable.includes(clock));
  // Round LM-C219: what a visit cost ("£47.20") is another on each row of a day and names none of them.
  const others = columns.filter((column) => !days.includes(column) && !clocks.includes(column) && !KIND_NAME.test(plain(column.name)) && !measuresOnly(names, rows, column.name) && column.values.filter(Boolean).length >= 0.95 * rows.length);
  const unique = (values: readonly string[]) => { const filled = values.filter(Boolean); return new Set(filled).size === filled.length; };
  const idNamed = (name: string) => ID_NAME.test(plain(name));
  const own = others.find((column) => idNamed(column.name) && unique(column.values)) ?? (others[0]?.index === 0 && unique(others[0].values) ? others[0] : undefined);
  // An event log's rows of one case share their id and mostly their day, and name an activity.
  const ofDay = own || suggestCsvColumns(names).activityColumn ? undefined : others.filter((column) => new Set(column.values).size > 1 && unique(column.values.map((value, row) => value && `${value}\u0000${main.values[row]}`)))
    .sort((a, b) => Number(idNamed(b.name)) - Number(idNamed(a.name)) || new Set(b.values).size - new Set(a.values).size)[0];
  // Round LM-C72: a few of the days have two rows (a split shift, a flight out and back): the column that tells most rows
  // apart by its day, where the rows of one day start at different times.
  const pairsOf = (column: { values: string[] }) => column.values.map((value, row) => value && `${value}\u0000${main.values[row]}`);
  const perDay = (column: { values: string[] }) => new Set(pairsOf(column).filter(Boolean)).size;
  const apart = (column: { values: string[] }) => unique(pairsOf(column).map((pair, row) => pair && `${pair}\u0000${facts.map((clock) => clock.values[row]).find(Boolean) ?? ""}`));
  const again = own || ofDay || suggestCsvColumns(names).activityColumn ? undefined : others.filter((column) => perDay(column) >= 0.6 * rows.length && apart(column))
    .sort((a, b) => perDay(b) - perDay(a))[0];
  // Round OY: a kitchen's tickets, a line for each dish of a check: "Brownie 01/01/2024 (2)" was a case, as few dishes come twice a day in
  // the rows read here. The number that stands on several rows of its day names none of them, but says that what is on them does not either.
  const dish = ofDay ?? again, lines = !!dish && !idNamed(dish.name) && !personNamed(dish.name) && new Set(dish.values).size <= 0.1 * rows.length && others.some((column) => column !== dish && idNamed(column.name) && new Set(column.values).size >= 0.2 * rows.length && !unique(pairsOf(column)));
  const caseColumn = own ?? (lines ? undefined : dish);
  // Round LM-C322: and of a kitchen display's, where a dish comes often a day and nothing tells the rows apart: "Item" was the step and the business date its time. The rows of
  // one check are lines, not its steps, as the next one began before the one above it was over.
  const linesOfOne = !dish && !own && !names.some(surelyStep) && others.some((column) => !idNamed(column.name) && !personNamed(column.name) && new Set(column.values).size > 1 && new Set(column.values).size <= 0.1 * rows.length) && others.some((column) => idNamed(column.name) && new Set(column.values).size >= 0.2 * rows.length && besideEachOther(pairsOf(column), facts));
  // Round LM-C219: where nothing says whose a row is (a practice's day sheet, whose patients are called Bella and Max), each is a case of its own.
  const eachRow = !caseColumn && facts.length >= CLOCKS && rows.length >= 5 && !suggestCsvColumns(names).activityColumn && (lines || linesOfOne || !names.some((name) => caseNamed(name)));
  if (!caseColumn && !eachRow) return null;
  // Round LM-C289: and what few rows have: that a vehicle was refused or left behind. And what has its own day beside its time, when it was booked.
  const seldom = columns.filter((column) => !days.includes(column) && !clocks.includes(column) && !column.planned && !spanName(column.name) && (() => { const filled = column.values.filter(Boolean); return filled.length >= SELDOM && filled.length < Math.max(3, 0.2 * rows.length) && filled.every(looksLikeTimeOfDay); })());
  const whole = own ? sampledColumns(names, rows).dates.filter((date) => date.step && !date.days && !date.notes && date.filled && !days.some(({ name }) => name === date.name)) : [];
  const dates = columns.flatMap((column): MilestoneDate[] => {
    if (clocks.includes(column) || seldom.includes(column)) return [{ name: column.name, filled: column.values.filter(Boolean).length, step: !column.planned && !timetable.includes(column), ...(column.planned || timetable.includes(column) ? { why: "plan" as const } : {}), ...(timetable.includes(column) ? {} : { day: dayOf(column).name }) }];
    return whole.filter(({ name }) => name === column.name);
  });
  const dayFirst = slashDatesDayFirst([...days, ...columns.filter(({ name }) => whole.some((date) => date.name === name))].flatMap((column) => column.values.filter(Boolean)));
  return {
    caseColumn: caseColumn?.name ?? null, ...(eachRow ? { likely: true, eachRow } : own ? {} : { caseDay: main.name }), ...(again && !lines ? { again: true } : {}), dayFirst,
    dates, ...calledOffOn(names, rows, dates, main.name, dayFirst), ...givenUp(names, rows, dates, dayFirst),
  };
}

/** The part of the rows of one id that begin before the row above them has ended, where they are lines beside each other. */
const BESIDE = 0.6;
/** Whether the rows that share an id and a day go on side by side, by their times of day. */
function besideEachOther(ids: readonly string[], clocks: readonly { values: readonly string[] }[]): boolean {
  const before = new Map<string, { first: number; last: number }>();
  let again = 0, beside = 0;
  ids.forEach((id, row) => {
    const times = clocks.map(({ values }) => clockSeconds(values[row])).filter((time) => !Number.isNaN(time));
    if (!id || times.length < 2) return;
    const own = { first: times[0], last: times.at(-1)! }, other = before.get(id);
    if (other) { again++; if (secondsOn(own.first - other.first) < secondsOn(other.last - other.first) || secondsOn(other.first - own.first) < secondsOn(own.last - own.first)) beside++; }
    before.set(id, own);
  });
  return again >= 5 && beside >= BESIDE * again;
}

function rowsBetweenClocks(names: readonly string[], rows: readonly string[][], days: readonly { name: string; index: number; values: readonly string[]; planned: boolean }[], clocks: readonly { name: string; index: number; values: readonly string[] }[]): MilestoneColumns | null {
  if (days.length !== 2 || clocks.length !== 2 || days.some(({ planned }) => planned)) return null;
  // Each time beside its day, or both days before both times.
  const [from, to] = clocks.map((clock, at) => days.find((day) => day.index === clock.index - 1) ?? days[at]);
  if (from === to) return null;
  const dayFirst = slashDatesDayFirst(days.flatMap(({ values }) => values.filter(Boolean)));
  const timeOf = (day: { values: readonly string[] }, clock: { values: readonly string[] }, row: number) => fileTime(day.values[row], dayFirst) + clockSeconds(clock.values[row]) * 1000;
  const span = { names: [`${from.name} ${clocks[0].name}`, `${to.name} ${clocks[1].name}`] as const, times: rows.map((_, row) => [timeOf(from, clocks[0], row), timeOf(to, clocks[1], row)] as const) };
  const own = names.some((name, index) => ID_NAME.test(plain(name)) && !KIND_NAME.test(plain(name)) && (() => { const cells = rows.map((row) => (row[index] ?? "").trim()); return cells.every(Boolean) && new Set(cells).size === cells.length; })());
  if (own || !rowsLast(names, rows, span, [...days, ...clocks].map(({ index }) => index))) return null;
  return { caseColumn: null, likely: true, eachRow: true, dayFirst, dates: clocks.map((clock, at) => ({ name: clock.name, filled: clock.values.filter(Boolean).length, step: true, day: (at ? to : from).name })) };
}

/**
 * Round LM-C59: whether the sampled rows are a table of one row per case with dates of its milestones: a column named
 * like an id whose values never repeat (no other id-like column repeating, as an event log's case does), and two
 * date columns or more, each filled on a fifth of the rows at least. Null otherwise.
 */
export function milestoneColumns(names: readonly string[], rows: readonly string[][]): MilestoneColumns | null {
  // Round LM-C120: an id and its history in one cell are enough.
  const told = () => names.some((_, at) => { const values = rows.map((row) => (row[at] ?? "").trim()).filter(Boolean); return areDatedNotes(values) && notesNameSteps(values); });
  if (rows.length < 3 || names.length < 2 || names.length === 2 && !told()) return null;
  // Round LM-C311: the times of the rows, and the steps of a booking, are found already.
  if (names.includes(KIND_TIME) || names.includes(KIND_STEP) || names.includes(BOOKING_STEP) || names.includes(BED_STEP)) return null;
  const sheet = clockMilestones(names, rows);
  if (sheet) return sheet;
  // Round LM-C235: a transaction of Sage has a number and two dates, and is a step of its invoice.
  if (sageColumns(names, rows)) return null;
  const { dates, ids, dayFirst, common, fillers } = sampledColumns(names, rows);
  const filler = fillers ? { fillers } : {};
  // Round LM-C312: a study's list of its patients, whose columns are called alike everywhere.
  const patients = patientDates(names, rows, dates);
  if (patients) return { ...patients, dayFirst, ...filler };
  // Round LM-C312: the rounds of a manuscript, a row each with dates of its own (csv-versions.ts).
  const rounds = common >= 2 ? ids.find((id) => !id.unique && id.filled >= rows.length * 0.95 && eachRound(rows, names.indexOf(id.name), names.indexOf(versionColumn(id.name)))) : undefined;
  if (rounds) return { caseColumn: rounds.name, rounds: true, dates, dayFirst, ...filler, ...calledOff(names, rows, dates, dayFirst), ...neverCame(names, rows, dates, dayFirst), ...toCome(names, rows, dates, dayFirst) };
  // Round LM-C311: what a study watches for comes to few of its patients, each in a column of its own ("entry.dt", "death.dt", "tx.dt", "varices.dt"):
  // where that many rows have a second date, whichever it is, the rows are cases. The table was refused.
  const marks = dates.filter((date) => date.step && !date.notes && date.filled), places = marks.map(({ name }) => names.indexOf(name));
  const seldom = common === 1 && rows.length >= WATCHED_ROWS && marks.length >= WATCHED_DATES && rows.filter((row) => places.filter((at) => { const cell = (row[at] ?? "").trim(); return cell && !NO_VALUE.test(cell); }).length >= 2).length >= rows.length * 0.2;
  // Two steps a case at least: a single date and a due date make no process.
  if (common < 2 && !seldom) {
    // Round LM-C61: unless each case's dated entries (its comments) follow the one date (issues still open).
    const notes = dates.filter((date) => date.notes), over = notes.length ? undefined : lastOfClosed(names, rows, dates, ids);
    if (over) return { caseColumn: over.caseColumn, dates: dates.map((date) => date.name === over.last ? { name: date.name, filled: date.filled, step: true, ...(date.days ? { days: true } : {}) } : date), dayFirst, ...filler };
    // Round LM-C360: a ledger's open items have the day they were written on and the day they are due, and no status.
    const item = notes.length || common < 1 || dates.some((date) => date.deal) || suggestCsvColumns(names).activityColumn || names.some((name, at) => STATUS_COLUMN.test(plain(name.trim())) && rows.some((row) => /\p{L}/u.test(row[at] ?? ""))) ? null : openItemColumn(names, rows, dates, ids, dayFirst);
    if (item) return { ...item, dates, dayFirst, ...filler };
    // Round LM-C120: a history written into a cell by hand, a line a day, is all of the case.
    if (!notes.length || common < 1 && !notes.some((date) => date.said)) return null;
    for (const date of notes) { date.step = true; delete date.why; }
  }
  // A column named as the activity ("Activity", "Event", "Task") is an event log's.
  const suggested = suggestCsvColumns(names);
  // Round LM-C67: unless it is a title: a task list's "Task Name", another on nearly every row (Planner's export opened
  // with its board's columns as the cases).
  if (suggested.activityColumn && !eachRowARun(names, rows, ids)) {
    const titles = rows.map((row) => (row[names.indexOf(suggested.activityColumn!)] ?? "").trim()).filter(Boolean);
    if (titles.length < 5 || new Set(titles).size < titles.length * 0.9 || !ids.some((id) => id.unique && id.filled >= rows.length * 0.95)) return null;
  }
  // An id column repeating (a customer's id beside an order's) does not rule out a table of orders; one whose repeats
  // come in runs, the events of one case together, does.
  const runs = (name: string) => {
    const index = names.indexOf(name);
    let count = 0;
    for (let row = 1; row < rows.length; row++) if ((rows[row][index] ?? "").trim() && !NO_VALUE.test(rows[row][index].trim()) && rows[row][index] === rows[row - 1][index]) count++;
    return count;
  };
  // Round LM-C83: one id on every row (the "project_id" of a list of its issues) is where they all belong, and the id of a
  // record within the record ("author.id" of a service's answer) is that one's; neither has the rows as its events.
  const own = ids.some((id) => id.unique && !id.name.includes(".") && id.filled >= rows.length * 0.95);
  // Round LM-C111: nor has one of two or three values over a table ("number name" of a phone system's calls: Support, Sales), whose rows follow each other by chance.
  // Round LM-C324: nor is "ballot_request_party" with its one or two values an id, for the "request" in it: a county's list of postal votes was refused.
  // Round LM-C311: an order has an id that never repeats, and three dates or more: that its customers' ids, its shop's or its app's stand together says nothing
  // (a shop's orders as Fivetran writes them, with 90 columns: "partially shipped" was a step, when the order was closed).
  const itself = common >= 3 && ids.some((id) => id.name === suggested.caseColumn && id.unique && id.filled >= rows.length * 0.95);
  const comeInRuns = itself ? [] : ids.filter((id) => !id.unique && !((own || !caseNamed(id.name)) && id.distinct <= 3 && id.filled >= 40) && !(own && (id.distinct === 1 || /^(?!case\b)[^\s.]+\.[^\s]/i.test(id.name))) && runs(id.name) >= (id.filled - id.distinct) * 0.5), repeating = comeInRuns[0];
  const comesBack = (name: string) => { const values = rows.map((row) => (row[names.indexOf(name)] ?? "").trim()).filter(Boolean), distinct = new Set(values).size; return values.length >= rows.length * 0.95 && distinct > 1 && values.length >= distinct * 1.5; };
  if (listsTasks(names, rows, dates) || tellsEvents(names, rows, dates)) return null;
  // Round LM-C114: an event with when it happened and when it came in (Paddle's "occurred_at" and "received_at", Google
  // Cloud's "timestamp" and "receiveTimestamp") is no case of two steps, whatever id each has of its own.
  const steps = dates.filter((date) => date.step).map((date) => plain(date.name.replace(/([a-z\d])([A-Z])/g, "$1_$2")).trim());
  if (steps.length === 2 && steps.some((name) => HAPPENED.test(name)) && steps.some((name) => CAME_IN.test(name)) && names.some((name) => comesBack(name) && !dates.some((date) => date.name === name))) return null;
  // Round LM-C62: unless each case keeps its dates through its rows: an order's lines, one row an article (Shopify's
  // orders), hold the dates of the order. They opened with the article as the activity, at the time it was paid.
  // Round LM-C90: rows that each hold one stay in a place ("careunit, intime, outtime" of a hospital's transfers) are the
  // events of whoever comes back in them, though each has an id of its own. Round LM-C108: also under "SessionNumber" (Blue Prism's
  // session log: each stage of a robot's run was a case of two steps, its start and its end).
  const spans = dates.filter((date) => date.step).map((date) => plain(date.name.trim()).replace(/^(?:visit|encounter|stay|admission|episode|treatment)[ _](?=\w)/, ""));
  if (spans.length === 2 && SPAN_BEGIN.test(spans[0]) && SPAN_END.test(spans[1]) && names.some((name) => PLACE_NAME.test(plain(name)))
    && (ids.some((id) => !id.unique && id.filled >= rows.length * 0.95 && id.filled >= id.distinct * 1.5) || names.some((name) => caseNamed(name) && comesBack(name)))) return null;
  // Round LM-C100: so are a patient's visits, each with an id, a kind and its start and end (Synthea's "encounters").
  if (spans.length === 2 && SPAN_BEGIN.test(spans[0]) && SPAN_END.test(spans[1]) && names.some((name) => VISITOR_NAME.test(plain(name.trim())) && comesBack(name)) && names.some((name) => KIND_OF_VISIT.test(plain(name)) && comesBack(name))) return null;
  // Round LM-C132: and the runs of named jobs ("workflowData.name", startedAt, stoppedAt) are the steps of the order they were run for.
  if (spans.length === 2 && RAN_FROM.test(spans[0]) && RAN_TO.test(spans[1]) && names.some((name) => JOB_NAME.test(plain(name)) && comesBack(name) && names.some((other) => other !== name && caseNamed(other) && comesBack(other) && tellsApart(rows, names.indexOf(other), names.indexOf(name))))) return null;
  // Round LM-C341: and a warehouse's tasks ("OPRCOD, ORDNUM, TRNBEG, TRNEND"), each with an id of its own, those of the order: every pick was a case of two steps.
  const ends = spans.map((name) => /^(.*?)[ _]?(beg(?:in|an)?|start(?:ed)?|end(?:ed)?|fin(?:ish(?:ed)?)?|stop(?:ped)?)(?:[ _]?(?:at|on|time|date|dt|dttm|ts))?$/.exec(name));
  if (ends.length === 2 && ends[0] && ends[1] && ends[0][1] === ends[1][1] && /^(?:beg|start)/.test(ends[0][2]) && !/^(?:beg|start)/.test(ends[1][2]) && names.some((name) => OPERATION_CODE.test(plain(name).trim()) && comesBack(name)
    && names.some((other) => other !== name && caseNamed(other) && comesBack(other) && tellsApart(rows, names.indexOf(other), names.indexOf(name))))) return null;
  // Round LM-C141: nor is a form that was filled in (SurveyCTO's and ODK's "KEY", "uuid:…"), begun and ended, where the household it is about comes back.
  if (names.some((name, at) => /^(?:key|_uuid|(?:meta[/_-])?instanceid)$/i.test(name.trim()) && rows.every((row) => /^uuid:/i.test((row[at] ?? "").trim()))) && names.some((name) => caseNamed(name) && !/device|sim|phone|form|survey/i.test(name) && comesBack(name))) return null;
  if (repeating && !eachRowAStay(rows, ids, dates)) {
    // Round LM-C226: a customer's orders stand together, too, each with days of its own: of "Customer Id" and "Order Id" the order.
    const of = common >= 2 ? comeInRuns.find((id) => (id === repeating || caseNamed(id.name)) && oneDateEach(names, rows, id.name, dates)) : undefined;
    return of ? { caseColumn: of.name, dates, dayFirst, lines: true, ...filler, ...neverCame(names, rows, dates, dayFirst), ...toCome(names, rows, dates, dayFirst) } : null;
  }
  // The case column named as such ("Case ID", "Order ID") must not repeat: an event log sorted by time has an event's
  // own id beside its case's.
  const named = suggested.caseColumn;
  const unique = ids.filter((id) => id.unique && id.filled >= rows.length * 0.95);
  // Round LM-C323: a yard's gate log has a truck's plate on each of its visits, from the gate in to the gate out: they were read as events, with the gatekeeper as the step.
  const visits = unique.length ? undefined : names.find((name) => namesVisits(names, rows, name, dates, dayFirst));
  if (visits !== undefined) return { caseColumn: visits, dates, dayFirst, ...filler, ...calledOff(names, rows, dates, dayFirst), ...neverCame(names, rows, dates, dayFirst), ...toCome(names, rows, dates, dayFirst) };
  // Round LM-C308: unless its rows only lie apart: a shop's order lines sorted by product hold an order's dates here and there, and always the same.
  // Round LM-C311: or that of the only id there is, on all its rows the same dates and more than one row: bride and groom of a marriage ("bookpageID"), whose
  // birthdays are no steps.
  const others = ids.filter((id) => !id.unique && !whoseCase(id.name)), sole = named === undefined && others.length === 1 && others[0].filled >= others[0].distinct * 1.5 ? others[0].name : undefined;
  const apart = common >= 2 ? ids.find((id) => id.name === (named ?? sole) && !id.unique && id.filled >= rows.length * 0.95 && id.filled - id.distinct >= LINES_APART) : undefined;
  if (apart && oneDateEach(names, rows, apart.name, dates.filter((date) => date.why !== "birth"))) return { caseColumn: apart.name, dates, dayFirst, lines: true, ...filler, ...neverCame(names, rows, dates, dayFirst), ...toCome(names, rows, dates, dayFirst) };
  // Round LM-C216: unless it only sorts the rows, each with an id and three dates or more of its own: the "OrderNumber" of the city's
  // violations is the rule that was broken, one of a few hundred.
  if (named !== undefined && ids.some((id) => id.name === named && !id.unique) && !(unique.length && onlySorts(rows, names.indexOf(named), dates.filter((date) => date.step && !date.notes).map((date) => names.indexOf(date.name))))) return null;
  // Round LM-C216: the id a table begins with ("SalesOrderID"), not another one a row beside it ("PurchaseOrderNumber").
  const begins = unique.find((id) => id.name === names[0] && !/^(?:row|sys|record|line)?[ _]?(?:id|key|no|nr|uuid|guid)$/i.test(id.name.trim()) && !whoseCase(id.name));
  const caseColumn = (begins ?? unique.find((id) => id.name === named) ?? unique.find((id) => !whoseCase(id.name)) ?? unique[0])?.name ?? (named === undefined ? titleColumn(names, rows) ?? codeColumn(names, rows, dates) ?? subjectColumn(names, rows, dates, dayFirst) ?? titleAgain(names, rows, dates, dayFirst) ?? toldOf(names, rows, dates) : undefined);
  if (!caseColumn) return null;
  return { caseColumn, dates, dayFirst, ...filler, ...lastDay(names, rows, dates, dayFirst), ...calledOff(names, rows, dates, dayFirst), ...neverCame(names, rows, dates, dayFirst), ...toCome(names, rows, dates, dayFirst) };
}

/**
 * Round LM-C379: whose history a cell tells ("Applied (4 Apr 2026) > Phone Screen (6 Apr 2026)" beside "Candidate"), in a table without an id: the first column
 * that says another thing on each row. The history itself was proposed as the case, and no time was found.
 */
function toldOf(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[]): string | undefined {
  if (!dates.some((date) => date.said && date.step)) return undefined;
  return names.find((name, at) => {
    const values = rows.map((row) => (row[at] ?? "").trim());
    return !dates.some((date) => date.name === name) && values.every((value) => value && value.length <= 80 && !looksLikeDate(value)) && new Set(values).size === values.length && !/^(?:age|score|salary|amount|price|total|phone|mobile|telefon)/.test(plain(name.trim()));
  });
}

/** Whether no two rows have the same number and version. */
const eachRound = (rows: readonly string[][], id: number, version: number): boolean => new Set(rows.map((row) => `${row[id] ?? ""}\0${row[version] ?? ""}`)).size === rows.length;

const STATUS_COLUMN = /(^|[^a-z])(status|state|zustand|statut|estado|stato)$/;
const OVER = /^(?:closed|resolved|done|completed?|finished|fulfilled|cancell?ed|archived|geschlossen|erledigt|abgeschlossen|gelost|cerrado|resuelto|ferme|resolu|chiuso|afgesloten|gesloten)\b/;
/**
 * Round LM-C133: a list of requests with one date of its own and the time each was last changed ("requested_datetime",
 * "updated_datetime" of a city's service requests): once most of them are closed, that is when they were. Such a list
 * opened with the kind of request as its cases and the address as their steps.
 */
function lastOfClosed(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], ids: ReturnType<typeof sampledColumns>["ids"]): { caseColumn: string; last: string } | null {
  const cells = (index: number) => rows.map((row) => (row[index] ?? "").trim());
  const last = dates.find((date) => date.why === "last" && date.filled >= rows.length * 0.5), id = ids.find((column) => column.unique && !column.name.includes(".") && column.filled >= rows.length * 0.95);
  if (rows.length < 10 || !last || !id || !dates.some((date) => date.step && date.filled >= rows.length * 0.9) || suggestCsvColumns(names).activityColumn) return null;
  // Events have an id of their own as well, beside that of the case they belong to.
  if (ids.some((column) => !column.unique && column.distinct > 3 && column.filled >= column.distinct * 1.5)) return null;
  return names.some((name, index) => STATUS_COLUMN.test(plain(name.trim())) && cells(index).filter((value) => OVER.test(plain(value))).length >= rows.length * 0.5) ? { caseColumn: id.name, last: last.name } : null;
}

/** When an event happened, and when whoever keeps it got it. */
const HAPPENED = /^(?:event[ _]?)?(?:timestamp|time|occurred(?:[ _]?(?:at|on))?|happened(?:[ _]?(?:at|on))?)$/, CAME_IN = /^(?:event[ _]?|(?:server|client)[ _]?)?(?:upload(?:ed)?|receive[d]?|ingest(?:ed|ion)?|inserted|indexed|processed|published|delivered|loaded)(?:[ _]?(?:at|on|time|timestamp))?$/;

/** The kind of an event, and when it came about, as a service's messages name both. */
const EVENT_SAYS = /^(?:event|message|notification|activity|ereignis)[ _.-]?(?:type|name|kind|typ|art)$/, EVENT_AT = /^(?:event|message|notification|activity|ereignis)[ _.-]?(?:time|timestamp|date|datetime|at|zeit|occurred|occurred[ _]?at|created[ _]?at)$/;
/**
 * Round LM-C324: whether each row is a message of what happened ("event_type", "event_time") about something that comes back, with the thing's own dates in
 * it ("object_data.actual_start_date_time" of the works in a street, planned and done): each message was a case of the thing's dates.
 */
function tellsEvents(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[]): boolean {
  const bare = (name: string) => plain(name.replace(/([a-z\d])([A-Z])/g, "$1_$2")).trim(), kinds = (at: number) => new Set(rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)).size;
  if (rows.length < 20 || !dates.some((date) => EVENT_AT.test(bare(date.name)) && date.filled >= rows.length * 0.95)) return false;
  return names.some((name, at) => EVENT_SAYS.test(bare(name)) && kinds(at) > 1 && kinds(at) <= rows.length * 0.2) &&
    names.some((name, at) => caseNamed(name) && !dates.some((date) => date.name === name) && kinds(at) >= 5 && rows.filter((row) => (row[at] ?? "").trim()).length >= Math.max(rows.length * 0.9, 1.2 * kinds(at)));
}

/** What a list of tasks calls them ("Task subject", "Activity", "Work step"), and what they belong to ("Instance name", "Process ID", "Request"). */
const TASK_NAME = /(^|[^a-z])(task|activity|step|operation|action|aufgabe|schritt|aktivitat|tatigkeit|tarea|tache|taak)([^a-z]|$)/, TASK_OF = /(^|[^a-z])(instance|process|case|request|order|workflow|vorgang|prozess|auftrag|fall|antrag|instanz|solicitud|proceso|dossier|zaak)([^a-z]|$)/;
/**
 * Round LM-C111: whether the rows are the tasks of cases named beside them (IBM's and other workflow engines' task lists:
 * "Task ID", "Instance name", "Task subject", when it came in and when it was closed). Each task was a case of two steps,
 * "Received" and "Closed"; a case does each of a few tasks about once.
 * Round LM-C331: so do a warehouse's orders ("Task ID", "Order No", "Task Type": Pick, Pack, Load), whose tasks were cases of "Created", "Started" and
 * "Completed" each; two types alone ("User", "System") say nothing of the work.
 */
function listsTasks(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[]): boolean {
  if (rows.length < 20 || dates.filter((date) => date.step).length > 4) return false;
  const cells = (index: number) => rows.map((row) => (row[index] ?? "").trim()), kinds = (values: readonly string[]) => new Set(values.filter(Boolean)).size;
  const free = names.map((name, index) => ({ name: plain(name), index })).filter(({ index }) => !dates.some(({ name }) => name === names[index]) && !personNamed(names[index]));
  const tasks = free.filter(({ name, index }) => TASK_NAME.test(name) && !/(id|key|no|nr|number|status|state)$/.test(name) && kinds(cells(index)) > (/type$/.test(name) ? 2 : 1) && kinds(cells(index)) <= rows.length * 0.2);
  return tasks.length > 0 && free.some(({ name, index }) => {
    if (!TASK_OF.test(name) || TASK_NAME.test(name)) return false;
    const of = cells(index), count = kinds(of);
    // Of a list sorted by time the first rows hold a few tasks of each case.
    return of.every(Boolean) && count > 3 && count <= rows.length * 0.7 && tasks.some((task) => { const what = cells(task.index); return new Set(of.map((value, row) => `${value}\0${what[row]}`)).size >= rows.length * 0.85; });
  });
}

type WithName = Pick<MilestoneDate, "name" | "step" | "notes"> & Partial<Pick<MilestoneDate, "filled">>;
/** Round LM-C103: a column of codes, another on each row, beside the dates of a way ("Callsign" of a flight, "Container" of a shipment). */
function codeColumn(names: readonly string[], rows: readonly string[][], dates: readonly WithName[]): string | undefined {
  if (dates.filter((date) => date.step && !date.notes && (date.filled ?? 0) >= rows.length * 0.5).length < 3) return undefined;
  return names.find((name, index) => {
    if (dates.some((date) => date.name === name)) return false;
    const codes = rows.map((row) => (row[index] ?? "").trim());
    return codes.filter((code) => (/^(?=.*\d)(?=.*[A-Z])[A-Z\d][A-Z\d_/-]{2,20}$/i.test(code) || /^\d{8,20}$/.test(code)) && !looksLikeDate(code)).length >= rows.length * 0.95 && new Set(codes).size >= rows.length * 0.95;
  });
}

/** Round LM-C321: what is under way again and again by the same number, where a report's or a booking's is given out once. */
const COMES_BACK = /(^|[^a-z])(?:arcid|call ?sign|flight|flug|vuelo|vol|volo|vlucht|flyg|zug|train|tren|treno|trein|container|contenedor|conteneur|trailer|truck|lorry|lkw|vessel|ship|schiff|vehicle|fahrzeug|kennzeichen|aircraft|tail)(?:[ _-]?(?:id|no|nr|num|number|nummer|code|plate|reg))?\.?$/;
/** Round LM-C323: rows of one number whose times lie after one another, of all that come after another one's; and the dates a visit has at least. */
const ONE_BY_ONE = 0.95, VISIT_DATES = 3;
/** Round LM-C323: whether a column holds the number of a truck, a ship or a container and each row is a visit of it, over before its next one begins, however often it comes. */
function namesVisits(names: readonly string[], rows: readonly string[][], column: string, dates: readonly WithName[], dayFirst: boolean): boolean {
  const at = names.indexOf(column), steps = dates.filter((date) => date.step && !date.notes && (date.filled ?? 0) >= rows.length * 0.5).map((date) => names.indexOf(date.name));
  if (!COMES_BACK.test(plain(column)) || steps.length < VISIT_DATES) return false;
  const visits = new Map<string, [number, number][]>();
  let filled = 0, dated = 0;
  for (const row of rows) {
    const code = (row[at] ?? "").trim();
    if (!code || !/\d/.test(code) || code.length > 30) continue;
    filled++;
    const times = steps.map((step) => fileTime(row[step], dayFirst)).filter((time) => !Number.isNaN(time));
    if (times.length < 2) continue;
    dated++;
    const own = visits.get(code), visit: [number, number] = [Math.min(...times), Math.max(...times)];
    if (own) own.push(visit); else visits.set(code, [visit]);
  }
  if (filled < rows.length * 0.95 || dated < filled * 0.9 || visits.size < 3) return false;
  let next = 0, after = 0;
  for (const own of visits.values()) { own.sort((a, b) => a[0] - b[0] || a[1] - b[1]); for (let place = 1; place < own.length; place++) { next++; if (own[place][0] >= own[place - 1][1] && own[place][0] > own[place - 1][0]) after++; } }
  return next > 0 && after >= next * ONE_BY_ONE;
}
/** Round LM-C194: rows another name must stand on for the column to name what each row is of, where some come again. */
const MOST_NAMES = 0.6;
/**
 * Round LM-C194: whether a column names what each row is of, by a name and not by a number, so that a name can come again for
 * someone else: two employees called Lena Haas, hired in March and in August, were one case that did every step twice. Where the
 * rows of one name begin on the same day (an order's articles, one a row), they are one all the same.
 */
export function namesOwnRows(names: readonly string[], rows: readonly string[][], column: string | undefined, dates: readonly WithName[], dayFirst: boolean): boolean {
  const at = column === undefined ? -1 : names.indexOf(column), steps = dates.filter((date) => date.step && !date.notes).map((date) => names.indexOf(date.name));
  const comesBack = at >= 0 && COMES_BACK.test(plain(names[at]));
  if (comesBack && namesVisits(names, rows, column!, dates, dayFirst)) return true;
  if (at < 0 || steps.length < 2 || ID_NAME.test(plain(names[at])) && !titleNamed(names[at]) && !comesBack || dates.some((date) => date.notes && date.step)) return false;
  // Round LM-C219: a title says what a row is of with a number in it too ("Lease of office, Lumo 2026").
  // Round LM-C321: and a flight number is used again, or a container's on its next trip. That none came twice among the first rows does not say so of the
  // whole file: 51 flights were one case with one a week before.
  const begins = new Map<string, Set<number>>(), title = titleNamed(names[at]), code = comesBack && codeColumn(names, rows, dates) === column;
  let filled = 0, words = 0, again = 0, same = 0;
  for (const row of rows) {
    const name = (row[at] ?? "").trim();
    if (!name) continue;
    filled++;
    if (/\p{L}/u.test(name) && !/\d/.test(name) && name.length <= 60 || code || title && /\p{L}{3}/u.test(name) && name.length <= 200) words++;
    const begin = beginOf(steps.map((step) => row[step]), dayFirst), known = begins.get(name);
    if (!known) { begins.set(name, new Set([begin])); continue; }
    again++;
    if (known.has(begin)) same++;
    known.add(begin);
  }
  return filled >= 5 && words >= filled * 0.95 && begins.size >= filled * MOST_NAMES && same <= again * 0.1;
}
/** The time of a cell (NaN without one, or with a date that stands for none). */
const fileTime = (cell: string | undefined, dayFirst: boolean): number => { const text = (cell ?? "").trim(); return text && !isFillerDate(text, dayFirst) ? changeTime(dashedDate(text) ?? text, dayFirst) : NaN; };
/** The first of a row's dates (NaN without one). */
const beginOf = (cells: readonly (string | undefined)[], dayFirst: boolean): number => cells.reduce((first, cell) => {
  const time = fileTime(cell, dayFirst);
  return Number.isNaN(time) || first <= time ? first : time;
}, NaN);

const STEP_NAMED = /milestone|meilenstein|mijlpaal|jalon|hito|phase|stage|step|schritt|stap|etape|etapa|task|activity|aufgabe|taak|tache/;
/**
 * Round LM-C119: a checklist kept by hand is of whoever or whatever stands in its first column ("Employee", "Supplier",
 * "Building"), another on each row beside three dates or more. A few names can come twice (`namesOwnRows`).
 */
function subjectColumn(names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): string | undefined {
  const steps = dates.filter((date) => date.step && !date.notes && date.filled >= rows.length * 0.5);
  // The other way round, a plan has its projects across ("P-101", "P-102") and its milestones down.
  if (rows.length < 5 || steps.length < 3 || steps.every((step) => /\d/.test(step.name)) || STEP_NAMED.test(plain(names[0]))) return undefined;
  return names.slice(0, 2).find((name, index) => {
    if (!name.trim() || SIGNED_BY.test(name.trim()) || dates.some((date) => date.name === name)) return false;
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean), words = values.filter((value) => /\p{L}/u.test(value) && value.length <= 60 && !looksLikeDate(value));
    return words.length >= rows.length * 0.95 && (new Set(values).size >= rows.length * 0.95 || namesOwnRows(names, rows, name, dates, dayFirst));
  });
}

/**
 * Round LM-C92: whether each row is one run of something, from the time it was asked for to its start and its end (a list
 * of GitHub's or a queue's runs): what set it off ("event": push, schedule) is no step, and its branch no case.
 */
function eachRowARun(names: readonly string[], rows: readonly string[][], ids: readonly { name: string; unique: boolean; filled: number }[]): boolean {
  if (!ids.some((id) => id.unique && id.filled >= rows.length * 0.95) || ids.some((id) => !id.unique && !/workflow|pipeline|project|repo|queue|actor|user/i.test(id.name))) return false;
  const dated = names.filter((_, index) => { const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean); return values.length >= rows.length * 0.2 && areDates(values); }).map(plain);
  return [/creat|queued|submitted|enqueued|requested/, /start/, /finish|complet|(^|[^a-z])end|updated/].every((word) => dated.some((name) => word.test(name)));
}

/** Whether rows with one value of a column have nothing else in common: none of three dates or more is the same on two of them. */
function onlySorts(rows: readonly string[][], index: number, steps: readonly number[]): boolean {
  if (steps.length < 3) return false;
  const first = new Map<string, readonly string[]>();
  let again = 0, alike = 0;
  for (const row of rows) {
    const value = (row[index] ?? "").trim(), known = value ? first.get(value) : undefined;
    if (!value) continue;
    if (!known) { first.set(value, row); continue; }
    again++;
    if (steps.some((step) => (row[step] ?? "").trim() && row[step] === known[step])) alike++;
  }
  return again >= 10 && alike <= again * 0.05;
}

const ADMITTED = /admi(?:t|ss)|aufnahme|ingreso|ingresso|admision|opname/, DISCHARGED = /disch|entlass|(?:^|[^a-z])alta(?:[^a-z]|$)|egreso|sortie|dimission|ontslag/;
/** Round LM-C216: a hospital's list of its stays (MIMIC's "admissions": "hadm_id", "admittime", "dischtime"): each is a case, however often the patient comes back. */
const eachRowAStay = (rows: readonly string[][], ids: readonly { name: string; unique: boolean; filled: number }[], dates: readonly MilestoneDate[]): boolean =>
  [ADMITTED, DISCHARGED].every((word) => dates.some((date) => date.step && word.test(plain(date.name)))) && ids.some((id) => id.unique && id.filled >= rows.length * 0.95);

const SPAN_BEGIN = /^(in|start|begin|from|entry|enter|arrival|beginn|von)[ _]?(time|date|datetime|at|zeit|datum)?$/, SPAN_END = /^(out|end|stop|to|exit|leave|departure|ende|bis)[ _]?(time|date|datetime|at|zeit|datum)?$/;
/** Who has visits, stays or courses, and what tells of which kind each was. */
const VISITOR_NAME = /^(patient|person|resident|client|student|pupil|klient|bewohner|schuler)([ _-]?(id|no|nr|nummer|number|key))?$/, KIND_OF_VISIT = /description|class|type|kind|reason|service|course|leistung|grund|(^|[^a-z])art([^a-z]|$)/;
const RAN_FROM = /^start(?:ed)?[ _]?(?:at|on|time|date)?$/, RAN_TO = /^(?:stop(?:ped)?|end(?:ed)?|finish(?:ed)?|complete[d]?)[ _]?(?:at|on|time|date)?$/;
/** What a tool that runs jobs calls them. */
const JOB_NAME = /(workflow|job|pipeline|flow|scenario|process|automation|task|bot|robot)[a-z]*[ _.-]*(name|title)$/;
/** A warehouse system's code for what was done ("OPRCOD", "TASK_TYPE", "op_code"). */
const OPERATION_CODE = /^(?:opr|oper(?:ation)?|op|task|work|activity|movement|transaction|tran|trn)[ _]?(?:cod|code|type|typ)$/;
/** Whether the rows of most values of one column hold several of another's, not one each as an id beside its name does. */
function tellsApart(rows: readonly string[][], index: number, other: number): boolean {
  const held = new Map<string, Set<string>>();
  for (const row of rows) { const value = (row[index] ?? "").trim(); if (value) held.set(value, (held.get(value) ?? new Set()).add((row[other] ?? "").trim())); }
  return held.size > 2 && [...held.values()].filter((kinds) => kinds.size > 1).length >= held.size * 0.5;
}
const PLACE_NAME = /unit|ward|station|location|department|room|activity|event|step|stage|status/;

const TITLE_NAME = /^(name|title|subject|page|item|deal|project|task|(task|project|item|deal|page|card|issue|ticket)[ _]?(name|title)|titel|betreff|aufgabe|projekt|vorgang|bezeichnung|nom|titre|sujet|nombre|asunto|naam|onderwerp)$/i;
/** Round LM-C219: "Request title", "Project name", "Betreff der Anfrage", but not who somebody is or what they do ("Job title", "Last name"). */
const TITLE_WITHIN = /^(?:(?:request|project|document|contract|campaign|course|idea|case|matter|event|article|book|product|feature|change|risk|audit|activity|initiative|proposal|tender|grant|application|topic)[ _-]?(?:name|title|subject)|(?:titel|betreff|bezeichnung|name)[ _](?:der|des|vom|van|de)[ _].+)$/i;
const titleNamed = (name: string) => TITLE_NAME.test(name.trim()) || TITLE_WITHIN.test(name.trim());
/**
 * Round LM-C219: a team's list of requests has a title on each row, and some titles come twice ("NDA with Lumo"). Its rows were
 * called "Row 17"; the title says what each is about, with "(2)" behind the second of a name (`namesOwnRows`).
 */
const titleAgain = (names: readonly string[], rows: readonly string[][], dates: readonly MilestoneDate[], dayFirst: boolean): string | undefined =>
  dates.filter((date) => date.step && !date.notes && date.filled >= rows.length * 0.2).length < 3 ? undefined : names.find((name, at) => titleNamed(name) && rows.filter((row) => (row[at] ?? "").trim()).length >= rows.length * 0.95 && namesOwnRows(names, rows, name, dates, dayFirst));
/** Round LM-C80: a table without any id (Notion's export begins with "Name") goes by its titles, where each row has its own. */
function titleColumn(names: readonly string[], rows: readonly string[][]): string | undefined {
  return names.find((name, index) => {
    const titles = TITLE_NAME.test(name.trim()) ? rows.map((row) => (row[index] ?? "").trim()).filter(Boolean) : [];
    return titles.length >= Math.max(5, rows.length * 0.95) && new Set(titles).size >= titles.length * 0.95;
  });
}

/** Round LM-C62: a column's name without the zone its times are in ("Created At (UTC)", GitLab). */
const zoneless = (name: string) => name.trim().replace(/\s*\((utc|gmt|local)[^)]*\)$/i, "").trim() || name.trim();
/** A step column's stem: its words without the ones saying it is a date ("opened_at" -> "opened", "Approval Date" -> "approval"). */
function stepStem(name: string): string {
  const words = nameWords(zoneless(name));
  while (words.length > 1 && PREFIX_WORD.test(words[0])) words.shift();
  while (words.length > 1 && DATE_WORD.test(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/** Round LM-C225: how the hospital database MIMIC shortens the word before "time". */
const SHORTENED: Readonly<Record<string, string>> = { admit: "Admission", disch: "Discharge", edreg: "ED registration", edout: "ED departure", chart: "Charted", store: "Stored" };
/** Round LM-C225: "transfertime", "deathtime", "admittime": the step of a column whose words are written as one; none where it is not. */
export function gluedDate(name: string): string | undefined {
  const stem = /^([a-z]{4,})(?:time|date)$/.exec(name.trim())?.[1];
  return stem === undefined || /^(?:real|life|over|down|lead|date|unix|epoch|local|event|start|stop|finish|begin|birth|candi|vali|consoli)$/.test(stem) ? undefined : SHORTENED[stem] ?? stem.charAt(0).toUpperCase() + stem.slice(1);
}

/** Round LM-C324: how the columns of databases shorten what was done, as the last word before "_dt": "ballot_rtn_dt" is "Ballot returned". */
const CUT_DONE: Readonly<Record<string, string>> = { rtn: "returned", rtrn: "returned", req: "requested", rqst: "requested", send: "sent", rcvd: "received", recvd: "received", recd: "received", rcv: "received", rcpt: "received", appr: "approved", apprv: "approved", aprv: "approved", cmpl: "completed", cmplt: "completed", compl: "completed", canc: "cancelled", cncl: "cancelled", crt: "created", crtd: "created", shp: "shipped", shpd: "shipped", dlvr: "delivered", dlvd: "delivered", dlvrd: "delivered", iss: "issued", subm: "submitted", sbmt: "submitted", clsd: "closed", rjct: "rejected", rej: "rejected" };
const saidWhole = (stem: string): string => stem.replace(/[a-z]+$/, (word) => Object.hasOwn(CUT_DONE, word) ? CUT_DONE[word] : word);

/** Round LM-C290: what was done, and the word before its day in another language ("Zurückgegeben am", "Validé le", "Pagado el", "Ontvangen op"). */
const SAID_ON = /^(.*?(?:\p{L}{4,}(?:t|en)(?= am$| op$)|\p{L}{2,}(?:ée?s?|çue?|ise?|erte?)(?= le$)|\p{L}{2,}(?:[ai]d[oa]s?|ch[oa]|t[oa])(?= el$| em$| il$))) \p{L}{2}$/iu;
/**
 * Round LM-C291: the word ahead of a step that it is a date, as "Received Date" has it behind: "Fecha de solicitud", "Date de réception", "Date
 * d'instruction", "Datum der Prüfung", "Datum ontvangst", "Data de análise", "Date received". Not in "Fecha y hora", "Datum bis" or "Datum des
 * Antrags", which would not read as a step's name, nor in "Data entered". Round LM-C312: "Date Reviewers Invited" as well, with who it was done to.
 */
const DATE_AHEAD = /^(?:fecha(?: del?(?: l[ao]s?)?)?|date (?:de la|de l(?=['’])|du|des|de|d(?=['’]))|date of(?: the)?|date(?= (?:\p{L}{3,}ed|paid|sent|made)(?: |$)| (?:\p{L}+ ){1,3}(?:\p{L}{3,}ed|paid|sent|made)$)|datum(?: der| van(?: de| het)?)?|data (?:d[aeio]s?|del|della|dell(?=['’])))[ '’]\s*(\p{L}{4,}.*)$/iu;
const NO_STEP_OF_DATE = /^(?:zeit|uhrzeit|hora|heure|time|tijd|tope|limite|límite|birth|nacimiento|naissance|nascimento|nascita|geburt|geboorte)(?![\p{L}])/iu;
function withoutDateAhead(name: string): string {
  const step = DATE_AHEAD.exec(name)?.[1];
  return step && !NO_STEP_OF_DATE.test(step) ? step.charAt(0).toUpperCase() + step.slice(1) : name;
}
/**
 * Round LM-C60: a step's name from its column's: a name written for a program ("opened_at", "sys_created_on",
 * "CreatedDate", "resolved_date") reads as a word ("Opened", "Created", "Resolved"); a name written with spaces
 * ("Ship Date", "Approval Date") is kept as the table wrote it, but for the word before its day ("Paid at", "Erstellt am").
 */
export function stepNameOf(name: string): string {
  const clinical = clinicalDay(name);
  if (clinical !== undefined) return clinical;
  const glued = gluedDate(name);
  if (glued !== undefined) return glued;
  // Round LM-C319: what was decided on the "Decision Date" is called with it: "Decision: Refused".
  const decided = /^(decision|recall)[ _]?date$/i.exec(name.trim())?.[1];
  if (decided) return decided.charAt(0).toUpperCase() + decided.slice(1).toLowerCase();
  // Round LM-C238: as SAP's list of maintenance orders shortens it ("TechCompl.").
  if (/^tech(?:n?\.|nical)?[ _]?compl(?:\.|et(?:ed|ion))?(?:[ _](?:on|date))?$/i.test(name.trim())) return "Technically completed";
  // Round LM-C62: "Created At (UTC)" and "Paid at" (GitLab, Shopify) read as "Created" and "Paid".
  // Round LM-C83: and what was done without the word that it is a date ("Approved Date", Salesforce's "Closed Date"); "Ship Date" stays.
  // Round LM-C91: "On Scene DtTm", "Arrival DateTime": no word of the step.
  // Round OX: "NOVIssuedDate" is "NOV issued", not "Novissued".
  const [, short, rest] = /^([A-Z]{2,5})([A-Z][a-z]{2,}\w*)$/.exec(name.trim()) ?? [];
  if (short && !DATE_WORD.test(plain(rest))) { const step = stepNameOf(rest); return `${short} ${step.charAt(0).toLowerCase()}${step.slice(1)}`; }
  // Round LM-C246: "Unit En Route Date/Time" (ImageTrend) says twice that it is a date, so neither word is the step's.
  // Round LM-C325: "order date (DateOrders)" of the DataCo supply chain says what table the date is from.
  const whole = zoneless(name).replace(/(\S[ _]?(?:date|time|datetime|timestamp))\s*\([^()]*(?:date|time)[^()]*\)$/i, "$1"), said = whole.replace(/(\S)\s+(?:date|datum|fecha)\s*(?:&|\+|\/|and|und|y)\s*(?:time|uhrzeit|zeit|hora)$/i, "$1");
  if (said !== whole && /\s/.test(said)) return said;
  // Round LM-C324: "Call 1 Date" is the first call: "Call 1: No answer", not "Call 1 Date: No answer".
  const [, numbered] = /^(\p{L}.*\s#?\d{1,2})\s+(?:date|time|date\/time|datetime|datum|fecha|data|zeit)$/iu.exec(whole) ?? [];
  if (numbered) return numbered;
  const trimmed = oneDateWord(whole).replace(/(\S)\s+(?:dttm|datetime|timestamp)$/i, "$1").replace(/(\S)\s+at$/i, "$1").replace(/^(.*?(?:\p{L}{3,}ed|paid|sent|won|lost|done))\s+(?:date|time|datetime|timestamp|on)$/iu, "$1");
  const done = SAID_ON.exec(trimmed)?.[1];
  if (done) return done;
  const ahead = withoutDateAhead(trimmed);
  if (ahead !== trimmed) return ahead;
  if (/\s/.test(trimmed) || !/[_a-z]/.test(trimmed)) return trimmed;
  if (!/_|[a-z][A-Z]/.test(trimmed) && trimmed !== trimmed.toLowerCase()) return trimmed;
  const stem = saidWhole(stepStem(trimmed));
  if (!stem || DATE_WORD.test(stem)) return trimmed;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/**
 * Round LM-C327: that it is a date, written ahead of each step: "timestamps.placed, timestamps.paid" of an order's JSON, "ts_placed", "date_created", an Italian
 * register's "Data pubblicazione, Data aggiudicazione", "Date dépôt, Date enregistrement". Where all of them say so it is no part of any step, as in "Date Closed".
 * Not in "Data entry, Data validation", which are done to data, nor where too little is left ("Date in", "Date out").
 */
const DATE_BEFORE = /^(?:(?:time[ _]?stamps?|times?|dates?|ts|dt|datum|fecha|data)[ ._]+)+(?=\p{L})/iu, DATE_LEFT = /^(?!(?:from|until|till|after|before|when|start|stop|begin|ends?|out|off|day|time|zone|update|modif)(?![\p{L}])|(?:entry|entered|collect|clean|valid|analy|review|load|extract|import|export|transfer|migrat|process|lock|capture|archiv|back))\p{L}{3}/iu;
/** Polish has what was done in the genitive behind its "Data": "wpływu" is no step's name. */
const POLISH_DAY = /^data[ ._].*(?:[ąćęłńśźż]|(?:cji|enia|ania|cia|yzji)(?![\p{L}]))/iu;
/** How much of each name that is; null where one of them does not begin so. */
function dateBefore(steps: readonly string[]): number[] | null {
  if (steps.length < 2 || steps.some((step) => POLISH_DAY.test(step.trim()))) return null;
  const own = steps.map((step) => { const said = DATE_BEFORE.exec(step.trim())?.[0].length ?? 0; return said && DATE_LEFT.test(step.trim().slice(said)) && !NO_STEP_OF_DATE.test(step.trim().slice(said)) ? said : 0; });
  return own.every(Boolean) ? own : null;
}
/** "OUVERTURE" of "DATE_OUVERTURE" is written as the names of a database are. */
const withoutCapitals = (step: string, from: number): string => { const own = step.trim().slice(from); return step.includes("_") && !/\p{Ll}/u.test(own) ? own.toLowerCase() : own; };
/** "dépôt" keeps its accents, which the names of a program have none of. */
const leftOfDate = (step: string, from: number): string => { const own = withoutCapitals(step, from); return /[^\x00-\x7f]/.test(own) ? own : stepNameOf(own); };
const beginning = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

const ACTUALLY = /(?<=\S)\s*(?:[([]\s*(?:actual|ist|real)\s*[)\]]|\s[-–:]\s*actual|\s+actual)$/i;
const UNDER_HEADING = /(?<=\S)\s+(?:data|datum|fecha)$/i;
/** What a form's answers are headed with where each has its moment, in the languages of Google Forms. */
const SENT_IN = /^(?:timestamp|zeitstempel|horodateur|marca temporal|carimbo de data\/hora|informazioni cronologiche|tijdstempel|tidsst(?:ä|a)mpel|tidsstempel)$/i;
/** "Arrival Date" or "Date started": a step as a word, and that it is a date; not "Due Date", which is none. */
const AS_A_DATE = /^(?!(?:due|end|start|target|birth|value|last|first|next)\s|.*\bstatus\b)(?:(\p{L}[\p{L} ./-]{2,}?)\s+date|date\s+(\p{L}{3,}ed|paid|sent))$/iu;
const SAYS_DATE = /^date[ _]|[ _]date$/i;
/**
 * The step names of the step columns: each column's own name made readable, where that is unique. Round LM-C62: the
 * start and the end of one step (`pairs`) both under the step's name.
 */
export function stepNames(steps: readonly string[], pairs: readonly StepPair[] = stepPairs(steps)): string[] {
  const pairOf = new Map(pairs.flatMap((pair) => [[pair.start, pair], [pair.end, pair]]));
  // Round LM-C90: Pipedrive writes what each column belongs to ahead of its name ("Deal - Won time", "Deal - Lost time").
  const lead = /^\p{L}[\p{L} ]* - (?=\S)/u.exec(steps[0] ?? "")?.[0], own = lead && steps.length > 1 && steps.every((step) => step.startsWith(lead)) ? lead.length : 0;
  // Round LM-C101: "WHEELS_ON" beside "WHEELS_OFF": there "on" is not that of "Created on".
  // Round LM-C120: "Contract on, Laptop on, Account on" of a checklist: the date's word on each of them.
  const dated = steps.length > 1 && steps.every((step) => /\p{L} on$/iu.test(step.trim())) && steps.every((step) => !steps.some((other) => other.toLowerCase() === step.toLowerCase().replace(/on$/, "off")));
  const landed = (step: string) => /[ _]on$/i.test(step) && steps.some((other) => other.toLowerCase() === step.toLowerCase().replace(/on$/, "off"));
  // Round LM-C218: when a form was sent in is its answers' first step (Google Forms).
  // Round LM-C308: "Orçamento Data", "Aprovação Data": the word under each heading of a sheet's two head rows is no part of the step.
  const headed = steps.filter((step) => UNDER_HEADING.test(step.trim())).length > 1;
  // Round LM-C314: "Exchange (actual)" beside "Exchange (target)": of steps that all say so, it is no part of any.
  const truly = steps.length > 1 && steps.every((step) => ACTUALLY.test(step.trim()));
  const before = lead || dated ? null : dateBefore(steps);
  const named = steps.map((step, index) => pairOf.get(step)?.name ?? (before ? beginning(leftOfDate(step, before[index])) : null) ?? (truly ? stepNameOf(step.trim().replace(ACTUALLY, "")) : null) ?? (headed && UNDER_HEADING.test(step.trim()) ? step.trim().replace(UNDER_HEADING, "") : null) ?? (steps.length > 1 && SENT_IN.test(step.trim()) ? "Submitted" : null) ?? stageStepName(step, steps) ?? (landed(step) ? stepNameOf(step.slice(own)).replace(/(?: on)?$/i, " on") : stepNameOf(dated ? step.slice(own).trim().replace(/ on$/i, "") : step.slice(own))));
  // Round LM-C341: "Dispatched → Arrival Date → Completion Date → Invoice Date": where others lost the word that they are a date, so do these.
  if (steps.some((step, index) => !pairOf.has(step) && SAYS_DATE.test(step.trim()) && !/date/i.test(named[index]))) named.forEach((name, index) => {
    const [, ahead, behind] = pairOf.has(steps[index]) ? [] : AS_A_DATE.exec(name) ?? [], bare = beginning(ahead ?? behind ?? "");
    if (bare && !named.includes(bare)) named[index] = bare;
  });
  return named.map((name, index) => {
    const pair = pairOf.get(steps[index]);
    if (pair) return name;
    return named.indexOf(name) === named.lastIndexOf(name) && !steps.some((other, at) => at !== index && other === name) ? name : steps[index];
  });
}

/** Round LM-C62: a step as it is read: its name, its date's column, and the column of its start where it has one. */
export interface StepUnit { name: string; column: string; start?: string }

/** Round LM-C62: the steps the picked columns give, a start and an end column one step (none paired with `apart`). */
export function stepUnits(steps: readonly string[], apart = false): StepUnit[] {
  const pairs = apart ? [] : stepPairs(steps), named = stepNames(steps, pairs);
  const starts = new Set(pairs.map((pair) => pair.start));
  return steps.flatMap((column, index) => {
    if (starts.has(column)) return [];
    const pair = pairs.find((item) => item.end === column);
    return [{ name: named[index], column, ...(pair ? { start: pair.start } : {}) }];
  });
}

/** Who opened or created a case ("Reporter", "Creator", "Ersteller"): the person of its first step. */
const OPENER_STEM = /^(created?|opened?|raised|submitted|reported|logged|erstellt|angelegt|eroffnet|gemeldet)$/;
/** Round LM-C131: a date by its column's name the first of its case ("Angelegt am", "Order date", "Créé le"), wherever the column stands. */
const FIRST_NAME = /^(?:(?:date|datum|fecha|data) (?:de |di |der |du |d )?)?(?:created?|creation|opened|submitted|registered|ordered|order date|received|reported|erstellt|erstellung|angelegt|anlage|eroffnet|gemeldet|bestellt|bestelldatum|eingang|eingegangen|erfasst|cree|creee|ouvert|ouverte|recu|recue|commande|creado|creada|creacion|abierto|recibido|pedido|creato|creata|creazione|aperto|ricevuto|criado|criada|criacao|aberto|recebido|aangemaakt|besteld|ontvangen)(?: (?:date|datum|on|at|am|le|el|il|em|op))?$/;
const OPENER_NAME = /^(creator|author|reporter|requester|submitter|ersteller|erfasser|melder|angelegt von|erstellt von)$/;
/** Two stems for the same act: "approval" and "approved", "ship" and "shipped", "freigabe" and "freigegeben". */
function sameAct(a: string, b: string): boolean {
  if (a === b) return true;
  // Round LM-C324: the second of its kind is another one: "Call 1 Agent" did "Call 1 Date", and the agents of a lead's other four calls were nobody's. Those
  // of one number are compared without it ("Approver 2", "Approval 2 date").
  const [one, other] = [a, b].map((name) => /^(.*\D)?(\d+)$/.exec(name));
  if ((one?.[2] ?? "") !== (other?.[2] ?? "")) return false;
  if (one?.[1]?.trim() && other?.[1]?.trim()) return sameAct(one[1].trim(), other[1].trim());
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  return common >= 4 && common >= Math.min(a.length, b.length) - 3 && !a.slice(common).includes(" ") && !b.slice(common).includes(" ");
}

/** Round LM-C62: a column of people, named with the step they did ("Picking Operator", "Mitarbeiter Drehen"). */
// Round LM-C378: and their initials, as laboratories and wards sign each step: "Received Date", "Received Time", "Received Init.".
const PERSON_WORD = /^(operator|user|worker|employee|staff|agent|clerk|nurse|doctor|surgeon|technician|person|mitarbeiter|bearbeiter|werker|init|inits|initials?|initialen|iniciales|iniziali|kurzel|kurzzeichen|handzeichen|paraaf)$/;

/** Round LM-C245: who did a step, in one word: "Approver" beside "Approval Date". Not a "Receiver" or a "Shipper", who are companies as often. */
const DOER = /^(?:approver|interviewer|reviewer|verifier|validator|inspector|assessor|auditor|checker|examiner|tester|grader|packer|picker|assigner|dispatcher|genehmiger|freigeber|prufer|approbateur|valideur|verificateur|aprobador|revisor|aprovador)$/;
const DECIDER = /^(?:approver|decider)$/;
/** Round LM-C325: what is done to a reviewer, not by them: "Reviewer 1 Assigned", "Inspector notified". */
const DONE_TO_THEM = /^(?:re)?(?:assign|invit|ask|request|sent|send|notif|due|deadline|select|appoint|nominat|remind|contact|chosen|zugewiesen|beauftragt|eingeladen|asignad|invitad|assegnat|toegewezen|uitgenodigd)/;
/** Who a person's column stands for, by their number or their name. */
const THEIR_ID = /^(?:id|name|login|email|user|username)$/;
/** Round LM-C245: names in capitals without a gap: "INITIATEDBY" beside "DATETIMEINIT", "DISPATCHTO" beside "DATEDISPATCHTO" (Cityworks). */
const gluedBy = (word: string): string[] => { const found = /^([a-z]{4,})(by)$/.exec(word); return found ? [found[1], found[2]] : [word]; };
const gluedStep = (stem: string): string => /^(?:datetime|date)([a-z]{4,})$/.exec(stem)?.[1] ?? stem;

/**
 * Round LM-C60: the column holding who did each step, where the table has one: "opened_by" for "opened_at",
 * "Resolved By" for "Resolved", "Approved by" for "Approval Date", "Freigegeben von" for "Freigabe am"; for the step
 * that opens a case ("Created", "opened_at") also "Creator" or "Reporter". Null for a step with none.
 */
export function stepByColumns(names: readonly string[], rows: readonly string[][], steps: readonly string[], skip: readonly string[] = [],
  /** Round LM-C62: the steps read from a start and an end column, both by the same person ("Picked by"). */
  pairs: readonly StepPair[] = stepPairs(steps)): Array<string | null> {
  const dated = new Set(names.filter((_, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    return values.length > 0 && areDates(values);
  }));
  const notes = new Set(names.filter((_, index) => { const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean); return areDatedNotes(values) && values.some((value) => datedNotes(value).some((note) => note.who)); }));
  const filled = (name: string) => rows.some((row) => (row[names.indexOf(name)] ?? "").trim() !== "");
  const free = names.filter((name) => !dated.has(name) && !notes.has(name) && !steps.includes(name) && !skip.includes(name) && filled(name));
  // Round LM-C325: "Reviewer 1" is a person, and "Reviewer 1 Score" beside it what they gave: it was who returned the review.
  const persons = free.flatMap((name) => { const words = nameWords(name); return DOER.test(words[0]) && (words.length === 1 || words.length === 2 && /^\d+$/.test(words[1])) ? [{ name, said: words.join(" ") }] : []; });
  const people = free.filter((name) => { const said = nameWords(name).join(" "); return !persons.some((person) => said.startsWith(`${person.said} `) && !THEIR_ID.test(said.slice(person.said.length + 1))); });
  const byStem = new Map<string, string>();
  for (const name of people) {
    const said = nameWords(name), words = said.length === 1 ? gluedBy(said[0]) : said;
    // Round LM-C319: and who approved or refused a request made the decision.
    if (words.length === 1 && DECIDER.test(words[0]) && steps.some((step) => /^deci(?:sion|ded)$/.test(stepStem(step)))) { if (!byStem.has("decision")) byStem.set("decision", name); continue; }
    if (words.length === 1 && (DOER.test(words[0]) || /^(?:dispatch|assign|refer)(?:ed)?to$/.test(words[0]))) { if (!byStem.has(words[0])) byStem.set(words[0], name); continue; }
    if (words.length > 1 && words[words.length - 1] === "id" && words[words.length - 2] === "by") words.pop();
    // Round LM-C325: "grader_id" beside "graded_at": the student had graded their own work.
    if (words.length === 2 && DOER.test(words[0]) && THEIR_ID.test(words[1])) { if (!byStem.has(words[0]) || words[1] === "name") byStem.set(words[0], name); continue; }
    // Round LM-C324: "Approver 2", "Interviewer 2" beside "Approval 2 date", and "Agent 2" beside "Call 2".
    if (words.length === 2 && /^\d+$/.test(words[1]) && DOER.test(words[0])) { const stem = words.join(" "); if (!byStem.has(stem)) byStem.set(stem, name); continue; }
    const last = words[words.length - 1], leading = words.length > 1 && !PERSON_WORD.test(last) && PERSON_WORD.test(words[0]);
    if (words.length < 2 || !leading && !/^(by|von|door|par|por)$/.test(last) && !PERSON_WORD.test(last)) continue;
    const stem = (leading ? words.slice(1) : words.slice(0, -1)).filter((word, at) => !(at === 0 && PREFIX_WORD.test(word))).join(" ");
    if (stem && !byStem.has(stem)) byStem.set(stem, name);
  }
  const taken = new Set<string>();
  const found = new Map<string, string | null>();
  for (const step of steps) {
    // Round LM-C61: a dated entry names its author itself.
    if (notes.has(step)) { found.set(step, step); continue; }
    const pair = pairs.find((item) => item.start === step || item.end === step);
    if (pair && found.has(pair.start === step ? pair.end : pair.start)) { found.set(step, found.get(pair.start === step ? pair.end : pair.start)!); continue; }
    const stem = pair ? nameWords(pair.name).join(" ") : gluedStep(stepStem(step));
    // Round LM-C325: "Reviewer 1 Returned" was done by "Reviewer 1", and "Reviewer 1 Assigned" by somebody the table does not name.
    const theirs = persons.find((person) => stem.startsWith(`${person.said} `) && !/^\d/.test(stem.slice(person.said.length + 1)));
    if (theirs) { found.set(step, DONE_TO_THEM.test(stem.slice(theirs.said.length + 1)) ? null : theirs.name); continue; }
    const own = [...byStem].find(([by]) => sameAct(by, stem))?.[1];
    // Round LM-C119: "Contract signed, Signed by, Laptop ordered, Ordered by": beside its date, what was done is enough.
    const beside = names[names.indexOf(step) + 1], act = stem.split(" ").pop()!;
    const next = own === undefined && stem.includes(" ") ? [...byStem].find(([by, name]) => name === beside && sameAct(by, act))?.[1] : undefined;
    const opener = OPENER_STEM.test(stem) ? people.find((name) => OPENER_NAME.test(nameWords(name).join(" "))) : undefined;
    const by = own ?? next ?? opener ?? null;
    if (by !== null && taken.has(by)) { found.set(step, null); continue; }
    if (by !== null) taken.add(by);
    found.set(step, by);
  }
  if (steps.every((step) => !found.get(step))) for (const [step, by] of peopleBetween(names, rows, steps, people, pairs)) found.set(step, by);
  return steps.map((step) => found.get(step) ?? null);
}

/** Rows that may name somebody for a step that has no day yet. */
const TOO_SOON = 0.05;
/**
 * Round LM-C308: a sheet kept by hand has who did a step beside its day: "Date, Clerk, Date, Amount, In charge, Date, Start, End, Mechanic".
 * Two such columns at least, each after another step and filled in only where that has its day; one alone is the case's own.
 */
function peopleBetween(names: readonly string[], rows: readonly string[][], steps: readonly string[], people: readonly string[], pairs: readonly StepPair[]): Map<string, string> {
  const cell = (row: readonly string[], name: string) => (row[names.indexOf(name)] ?? "").trim(), found = new Map<string, string>();
  let last: string | undefined;
  for (const name of names) {
    if (steps.includes(name)) { last = name; continue; }
    if (last === undefined || found.has(last) || !people.includes(name) || !personNamed(name)) continue;
    const of = last, named = rows.filter((row) => cell(row, name));
    if (!named.length || named.filter((row) => !cell(row, of)).length > TOO_SOON * named.length) continue;
    found.set(of, name);
    const pair = pairs.find((item) => item.start === of || item.end === of);
    if (pair) { found.set(pair.start, name); found.set(pair.end, name); }
  }
  return new Set(found.values()).size > 1 ? found : new Map();
}

/** How the table is read: the case column, the date columns read as steps, and the new columns' names. */
export interface MilestonePlan {
  caseColumn: string;
  steps: string[];
  dayFirst: boolean;
  /** The step and its time in the rewritten file ("Activity", "Timestamp" when the table has neither). */
  stepName: string;
  timeName: string;
  /** Round LM-C60: each step's name in the log ("Opened" for "opened_at"), in the order of `steps`. */
  names?: string[];
  /**
   * Round LM-C60: the column holding who did each step (null: the resource picked), in the order of `steps`; round
   * LM-C61: the step's own column, the author of each of its dated entries.
   */
  by?: Array<string | null>;
  /** Round LM-C60: with `by`, the resource picked for the other steps, and the new column of each step's resource. */
  resourceColumn?: string;
  resourceName?: string;
  /** Round LM-C62: the start and end columns read as one step, and the new column of each step's start (also of work logged). */
  pairs?: StepPair[];
  startName?: string;
  /** Round LM-C71: of steps with a time of day only, the column of their day, in the order of `steps`. */
  days?: Array<string | null>;
  /** Round LM-C296: the step columns with words in place of some dates, and the columns these are kept in. */
  words?: { from: string; name: string; /** Round LM-C363: not its words are kept but the day an open deal is to be closed by; the column of its stage. */ stage?: string }[];
  /** Round LM-C90: the step columns whose dates past 2100 are real ones. */
  far?: string[];
  /** Round LM-C91: the step columns that hold days without a time. */
  dayOnly?: string[];
  /** And where the case is an id and its day, the day's column and the new column of the two. */
  caseDay?: string;
  caseName?: string;
  /** Round LM-C63: the new column of what each dated entry says (a comment's text, the work done). */
  textName?: string;
  /** Round LM-C120: the step columns whose dated entries say the step themselves. */
  said?: string[];
  /** Round LM-C194: a case whose name comes again on a row that begins at another time is another one: "Lena Haas (2)" (`namesOwnRows`). */
  ownRows?: boolean;
  /** Round OX: of steps named by a status, its column and the values that are no step, in the order of `steps`. */
  status?: Array<{ column: string; told: readonly string[]; deal?: true; closes?: true } | null>;
  /** Round LM-C313: the columns that say what came of a step, which is named by it too ("Decision: Accept"), in the order of `steps`. */
  outcomes?: Array<string | null>;
  /** Round OY: what a row without any of the dates is, and the name of that step. */
  calledOff?: CalledOff & { name: string };
  /** Round LM-C268: the planned times of day that stay columns, each with the column of its day: "07:45" alone is no date to hold a case to. */
  plannedClocks?: { name: string; day: string }[];
  /** Round LM-C263: what never came of a row that was called off. */
  never?: NeverCame;
  /** Round LM-C264: what is still to come of a row, or never came, by its status. */
  planned?: OnlyPlanned;
  /** Round LM-C265: or by the day the file was made. */
  still?: StillToCome;
  /** Round LM-C319: the status rows given up on the way have, which is their last step. */
  stopped?: GivenUp;
  /** Round LM-C335: the step of those who did not come. */
  away?: StayedAway;
  /** Round LM-C279: the first and the last day of what each row is, the last one counted to its end. */
  through?: { from: string; to: string };
}

/** A column name the table does not have yet, from the candidates. */
const freeName = (names: readonly string[], candidates: readonly string[]): string => {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  const found = candidates.find((candidate) => !taken.has(candidate.toLowerCase()));
  if (found) return found;
  let index = 2;
  while (taken.has(`${candidates[0].toLowerCase()} ${index}`)) index++;
  return `${candidates[0]} ${index}`;
};

const statusOfStep = (columns: MilestoneColumns, step: string) => { const date = columns.dates.find((item) => item.name === step); return date?.status === undefined ? null : { column: date.status, told: [...date.told ?? [], ...date.alike ?? []], ...(date.deal ? { deal: true as const } : {}), ...(date.closes ? { closes: true as const } : {}) }; };
const outcomeOf = (columns: MilestoneColumns, step: string) => columns.dates.find((item) => item.name === step)?.outcome ?? null;
/** Round OY: the step of what was called off, unless the table has a date of it, or its planned date is a step. */
const offStep = ({ calledOff: off }: MilestoneColumns, steps: readonly string[]): (CalledOff & { name: string }) | null => {
  if (!off || steps.includes(off.at)) return null;
  if (off.values) return { ...off, name: off.values[0] };
  const [name] = stepNames([/[a-z]/.test(off.flag) ? off.flag : off.flag.toLowerCase()]), shown = name.replace(/\?$/, "").replace(/^(?:is|was)[ _]/i, "");
  return steps.some((step) => plain(step).includes(plain(shown).slice(0, 6))) ? null : { ...off, name: shown.charAt(0).toUpperCase() + shown.slice(1) };
};
/** Round LM-C263: of the picked steps those that never came where the row was called off, which must be a step itself. */
const neverOf = ({ never }: MilestoneColumns, steps: readonly string[]): NeverCame | null => {
  const dates = never && steps.includes(never.off) ? never.dates.filter((name) => steps.includes(name)) : [];
  return dates.length ? { off: never!.off, dates } : null;
};
/** Round LM-C335: who did not come, unless when they were expected was picked as a step. */
const awayOf = ({ away }: MilestoneColumns, steps: readonly string[]): StayedAway | null => away && !steps.includes(away.at) ? away : null;
/** Round LM-C264: the picked steps that are still to come, or never came, of rows with some status. */
const plannedOf = ({ planned }: MilestoneColumns, steps: readonly string[]): OnlyPlanned | null => {
  if (!planned) return null;
  const picked = (names: readonly string[]) => names.filter((name) => steps.includes(name)), dates = picked(planned.dates);
  const ahead = planned.ahead.map((item) => ({ value: item.value, dates: picked(item.dates) })).filter((item) => item.dates.length);
  return dates.length && (ahead.length || planned.missed.length) ? { ...planned, dates, ahead } : null;
};
/** Round LM-C265: the picked steps that are no step where they are still to come. */
const stillOf = ({ still }: MilestoneColumns, steps: readonly string[]): StillToCome | null => {
  const dates = still?.dates.filter((name) => steps.includes(name)) ?? [];
  return dates.length ? { ...still!, dates } : null;
};
/** Round LM-C279: the days both picked as steps, and no other. */
const throughOf = ({ through }: MilestoneColumns, steps: readonly string[]) => through && steps.length === 2 && steps.includes(through.from) && steps.includes(through.to) ? through : null;
const dayOfStep = (columns: MilestoneColumns, step: string) => columns.dates.find((date) => date.name === step)?.day ?? null;

/** Round LM-C268: the planned times of day no step was made of, where the picked steps are times of day too. */
const plannedClocks = (columns: MilestoneColumns, steps: readonly string[]) => !steps.some((step) => dayOfStep(columns, step)) ? []
  : columns.dates.flatMap((date) => date.why === "plan" && date.day && !steps.includes(date.name) ? [{ name: date.name, day: date.day }] : []);

/** Round LM-C296: the picked steps whose columns say in words what became of some of them. */
const wordsOf = (columns: MilestoneColumns, steps: readonly string[]) => steps.filter((step) => columns.dates.some((date) => date.name === step && date.words));

/** Round LM-C363: the picked dates on which a deal was closed, or is to be. */
const dealsOf = (columns: MilestoneColumns, steps: readonly string[]) => columns.dates.filter((date) => date.deal && steps.includes(date.name));

/** The plan for the picked step columns, and the case column picked. */
export function milestonePlan(names: readonly string[], columns: MilestoneColumns, steps: readonly string[], caseColumn = columns.caseColumn ?? "",
  /** Round LM-C60: who did each picked step (by its column's name), and the resource picked for the others. */
  stepBy?: Readonly<Record<string, string>>, resourceColumn?: string,
  /** Round LM-C62: a step's start and end column read as two steps. */
  apart = false): MilestonePlan {
  const stepName = freeName(names, ["Activity", "Step", "Milestone"]);
  const timeName = freeName([...names, stepName], ["Timestamp", "Step time", "Milestone date"]);
  const ordered = names.filter((name) => steps.includes(name));
  const by = ordered.map((step) => stepBy?.[step] && names.includes(stepBy[step]) ? stepBy[step] : null);
  const own = by.some((column) => column !== null)
    ? { by, resourceName: freeName([...names, stepName, timeName], ["Resource", "Step by", "Done by"]), ...(resourceColumn && names.includes(resourceColumn) ? { resourceColumn } : {}) } : {};
  const pairs = apart ? [] : stepPairs(ordered);
  const timed = pairs.length > 0 || columns.dates.some((date) => date.work && ordered.includes(date.name));
  const starts = timed ? { ...(pairs.length ? { pairs } : {}), startName: freeName([...names, stepName, timeName], ["Start", "Step start", "Started"]) } : {};
  const noted = columns.dates.some((date) => date.notes && !date.said && ordered.includes(date.name));
  const texts = noted ? { textName: freeName([...names.filter((name) => !ordered.includes(name)), stepName, timeName], ["Entry text", "Step text"]) } : {};
  return { caseColumn, steps: ordered, dayFirst: columns.dayFirst, stepName, timeName, names: stepNames(ordered, pairs), ...own, ...starts, ...texts,
    ...(columns.dates.some((date) => date.said && ordered.includes(date.name)) ? { said: ordered.filter((step) => columns.dates.some((date) => date.said && date.name === step)) } : {}),
    ...(ordered.some((step) => statusOfStep(columns, step)) ? { status: ordered.map((step) => statusOfStep(columns, step)) } : {}),
    ...(ordered.some((step) => outcomeOf(columns, step)) ? { outcomes: ordered.map((step) => outcomeOf(columns, step)) } : {}),
    ...(ordered.some((step) => dayOfStep(columns, step)) ? { days: ordered.map((step) => dayOfStep(columns, step)) } : {}),
    ...(throughOf(columns, ordered) ? { through: throughOf(columns, ordered)! } : columns.dates.some((date) => date.days && ordered.includes(date.name)) ? { dayOnly: ordered.filter((step) => columns.dates.some((date) => date.days && date.name === step)) } : {}),
    ...(columns.dates.some((date) => date.far && ordered.includes(date.name)) ? { far: ordered.filter((step) => columns.dates.some((date) => date.far && date.name === step)) } : {}),
    ...(wordsOf(columns, ordered).length || dealsOf(columns, ordered).length ? { words: [...wordsOf(columns, ordered).map((from) => ({ from, name: freeName(names, [wordsColumn(from)]) })), ...dealsOf(columns, ordered).map(({ name, status }) => ({ from: name, name: freeName(names, [expectedColumn(name)]), stage: status! }))] } : {}),
    ...(plannedClocks(columns, ordered).length ? { plannedClocks: plannedClocks(columns, ordered) } : {}),
    ...(offStep(columns, ordered) ? { calledOff: offStep(columns, ordered)! } : {}),
    ...(neverOf(columns, ordered) ? { never: neverOf(columns, ordered)! } : {}),
    ...(plannedOf(columns, ordered) ? { planned: plannedOf(columns, ordered)! } : {}),
    ...(columns.stopped && ordered.length > 1 ? { stopped: columns.stopped } : {}),
    ...(awayOf(columns, ordered) ? { away: awayOf(columns, ordered)! } : {}),
    ...(stillOf(columns, ordered) ? { still: stillOf(columns, ordered)! } : {}),
    ...(columns.caseDay && caseColumn === columns.caseColumn ? { caseDay: columns.caseDay, caseName: freeName([...names, stepName, timeName], ["Case", "Case ID"]) } : {}) };
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** What is known of the rows read as cases of their own (`withMilestoneSteps`). */
export interface RowsAgain { again: number; begun?: Map<string, Map<number, number>>; /** Rows without any date, which no step comes of. */ undated?: number; }

/** What the lines of a row are written with: the places of its columns (`withMilestoneSteps`). */
interface PlainRowPlan {
  width: number; kept: readonly number[]; steps: readonly number[]; startOf: ReadonlyMap<number, number>; startOrders: ReadonlySet<number>;
  by: readonly number[] | null; other: number; starts: boolean; texts: boolean; place: readonly number[]; dayOnly: ReadonlySet<number>; dayFirst: boolean;
  /** The steps' names as cells. */
  names: readonly string[];
  /** Round OX: the step's name in the row at hand, where a status names it; null where that is no step of its own. */
  statusOf: ReadonlyMap<number, (status: string) => string | null>; statusAt: ReadonlyMap<number, number>;
  dateIn: (value: string, column: number) => string;
}
/** A row read by `plainRows`: `write` adds its lines, only those `first` lets through where it is given. */
interface PlainRow { cell(column: number): string; write(lines: string[], first: ((order: number, text: string, start: string) => boolean) | null): void }

/**
 * Round OU: the rows most tables are made of, no cell in quotes and no notes in the dates' place, written without taking them
 * apart: the cells beside the steps are copied as they stand, only the dates are read. Every row of a million was split into
 * twenty cells and put together again. Null for any other row; the same lines to the last character.
 */
function plainRows(delimiter: string, plan: PlainRowPlan): (record: string) => PlainRow | null {
  const { width, steps, startOf, names, place, statusOf, statusAt } = plan, ends = new Int32Array(width);
  // Columns that stand side by side are copied together.
  const runs: { from: number; to: number }[] = [];
  for (const column of plan.kept) { const last = runs[runs.length - 1]; if (last && last.to === column - 1) last.to = column; else runs.push({ from: column, to: column }); }
  const orders = steps.map((_, order) => order).filter((order) => !plan.startOrders.has(order));
  const found: number[] = [], texts: string[] = [], starts: string[] = [], times: number[] = [];
  let record = "";
  const cellAt = (column: number) => record.slice(column ? ends[column - 1] + 1 : 0, ends[column]);
  const row: PlainRow = {
    cell: cellAt,
    write(lines, first) {
      let rest = "";
      for (const { from, to } of runs) rest += record.slice(from ? ends[from - 1] + 1 : 0, ends[to]) + delimiter;
      for (const at of found) {
        const order = orders[at], text = texts[at], start = starts[at];
        if (first && !first(order, text, start)) continue;
        const status = statusAt.get(order);
        let line = rest + (status === undefined ? names[order] : statusOf.get(order)!(cellAt(status))) + delimiter + text;
        if (plan.starts) line += delimiter + start;
        if (plan.by) {
          const from = plan.by[order], column = from >= 0 ? from : plan.other;
          line += delimiter + (from >= 0 && from === steps[order] || column < 0 ? "" : cellAt(column).trim());
        }
        lines.push(plan.texts ? line + delimiter : line);
      }
    },
  };
  return (next) => {
    if (next.includes('"')) return null;
    record = next;
    for (let column = 0, from = 0; column < width; column++) {
      const end = next.indexOf(delimiter, from);
      if (end < 0) { if (column < width - 1) return null; ends[column] = next.length; break; }
      ends[column] = end;
      from = end + 1;
    }
    found.length = 0;
    let read = true, days = 0;
    for (let at = 0; at < orders.length; at++) {
      const order = orders[at], begun = startOf.get(order), status = statusAt.get(order), raw = status !== undefined && statusOf.get(order)!(cellAt(status)) === null ? "" : cellAt(steps[order]);
      let text = raw, time = fullTime(raw, plan.dayFirst), start = "";
      if (Number.isNaN(time)) {
        text = raw && plan.dateIn(raw, steps[order]);
        if (text && begun === undefined && (text.length > LONGEST_DATE || datedNotes(text).length)) return null;
        if (text) time = changeTime(text, plan.dayFirst);
      }
      if (begun !== undefined) {
        start = plan.dateIn(cellAt(begun), begun);
        // Not ended yet: it stands at its start.
        if (!text && start) { text = start; start = ""; time = changeTime(text, plan.dayFirst); }
      }
      texts[at] = text; starts[at] = start; times[at] = time;
      if (!text) continue;
      if (Number.isNaN(time)) read = false;
      if (plan.dayOnly.has(order) && !start) days++;
      found.push(at);
    }
    // Days beside times are placed among them, and a row without any date is counted, as every other row is.
    if (!found.length || days && days < found.length) return null;
    if (read) for (let at = 1; at < found.length; at++) {
      // Few steps, mostly in their order. At the same time, one that ended then goes before a moment.
      const own = found[at];
      let to = at;
      for (; to > 0; to--) {
        const other = found[to - 1], later = times[other] - times[own] || Number(!!starts[own]) - Number(!!starts[other]) || place[orders[other]] - place[orders[own]];
        if (later <= 0) break;
        found[to] = other;
      }
      found[to] = own;
    }
    return row;
  };
}
/** A longer text in a date's place is looked through for notes with the rest of its row. */
const LONGEST_DATE = 40;
/** The time of a date written in full (`plainTime`), in a year that no system fills in for want of a date; NaN for any other text. */
function fullTime(text: string, dayFirst: boolean): number {
  const time = plainTime(text, dayFirst);
  return time >= FIRST_FULL && time < LAST_FULL ? time : Number.NaN;
}
const FIRST_FULL = Date.UTC(1971, 0), LAST_FULL = Date.UTC(2099, 0);

/**
 * Round LM-C59: the CSV text as one row per step: each row of the table once for every step column it has a date in,
 * the column's name as the step and the date as its time, in time order (a tie, or a date that does not read, in the
 * columns' order); the step columns left out, the others kept on every step of the case.
 */
export function withMilestoneSteps(text: string, delimiter: string, plan: MilestonePlan,
  /** The steps already written for each case ("case\0step\0date"): a case of several rows (an order's lines) gets each step at each date once. */
  seen = new Set<string>(),
  /** Round LM-C194: with `ownRows`, how many rows were read as another case of a name there was; and the cases of each name by when they begin. */
  counted: RowsAgain = { again: 0 },
  /** Round OO: with the cases that have a single row, whose steps need no comparing. */
  single?: Pick<ReadonlySet<string>, "has">,
  /** Round OR: with `caseDay`, which case of its day each row is, 0 for one that came before. */
  places?: Int32Array): string {
  const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
  if (!records.length) return text;
  const header = csvHeaderNames(records[0], delimiter);
  const stepAt = plan.steps.map((name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`The file has no "${name}" column.`);
    return index;
  });
  const caseAt = header.indexOf(plan.caseColumn);
  const skipped = new Set(stepAt);
  const kept = header.map((_, index) => index).filter((index) => !skipped.has(index));
  const byAt = plan.by && plan.resourceName ? plan.by.map((name) => name === null ? -1 : header.indexOf(name)) : null;
  const otherAt = plan.resourceColumn ? header.indexOf(plan.resourceColumn) : -1;
  // Round LM-C62: the start column of each step that has one, by its end column's place; a start is no step by itself.
  const startOf = new Map((plan.pairs ?? []).map((pair) => [plan.steps.indexOf(pair.end), stepAt[plan.steps.indexOf(pair.start)]]));
  const startOrders = new Set((plan.pairs ?? []).map((pair) => plan.steps.indexOf(pair.start)));
  const dayAt = plan.days?.map((name) => name === null ? -1 : header.indexOf(name)), caseDayAt = plan.caseDay ? header.indexOf(plan.caseDay) : -1;
  const wordsAt = (plan.words ?? []).map(({ from }) => header.indexOf(from));
  const lines = [[...kept.map((index) => header[index]), ...(plan.words ?? []).map(({ name }) => name), ...(plan.caseName ? [plan.caseName] : []), plan.stepName, plan.timeName, ...(plan.startName ? [plan.startName] : []), ...(byAt ? [plan.resourceName!] : []), ...(plan.textName ? [plan.textName] : [])].map((value) => cell(value, delimiter)).join(delimiter)];
  const stagesAt = (plan.words ?? []).map(({ stage }) => stage === undefined ? -1 : header.indexOf(stage));
  const beside = kept.length + wordsAt.length;
  const named = plan.names ?? plan.steps, dayOnly = new Set(plan.dayOnly?.map((name) => plan.steps.indexOf(name)));
  // Round LM-C131: the day a case was created on goes before the steps of that day, also from the last column.
  // Round OX: and the status a row has now after them.
  const place = plan.steps.map((name, order) => plan.status?.[order] ? order + plan.steps.length : dayOnly.has(order) && FIRST_NAME.test(nameWords(name).join(" ")) ? order - plan.steps.length : order);
  const statusAt = new Map((plan.status ?? []).flatMap((status, order) => status ? [[order, header.indexOf(status.column)] as const] : []));
  const statusOf = new Map([...statusAt.keys()].map((order) => {
    const told = new Set(plan.status![order]!.told), deal = plan.status![order]!.deal, closes = plan.status![order]!.closes;
    return [order, (value: string) => { const status = value.trim(); return closes && !status ? cell(named[order], delimiter) : !status || told.has(status) || deal && !dealOver(status) ? null : cell(status, delimiter); }] as const;
  }));
  (plan.outcomes ?? []).forEach((column, order) => {
    const at = column === null ? -1 : header.indexOf(column);
    if (at < 0 || statusAt.has(order)) return;
    statusAt.set(order, at);
    statusOf.set(order, (value) => cell(outcomeName(named[order], value), delimiter));
  });
  const said = new Set(plan.said?.map((name) => plan.steps.indexOf(name)));
  const farAt = new Set(plan.far?.map((name) => header.indexOf(name)));
  const dateIn = (value: string | undefined, column: number) => { const text = (value ?? "").trim(); return NO_VALUE.test(text) || namesNoDay(text) || text && !farAt.has(column) && isFillerDate(text, plan.dayFirst) ? "" : dashedDate(text) ?? (/^1\d{12}$/.test(text) ? anyUnixTimeText(text) ?? text : text); };
  const off = plan.calledOff, [flagAt, offAt, offDayAt] = [off?.flag, off?.at, off?.day].map((name) => name === undefined ? -1 : header.indexOf(name));
  const clocksAt = (plan.plannedClocks ?? []).map(({ name, day }) => [header.indexOf(name), header.indexOf(day)]).filter(([at, day]) => at >= 0 && day >= 0), joinedAt = new Set(clocksAt.map(([at]) => at)), offValues = off?.values && new Set(off.values);
  const never = plan.never ? { at: header.indexOf(plan.never.off), order: plan.steps.indexOf(plan.never.off), orders: new Set(plan.never.dates.map((name) => plan.steps.indexOf(name))) } : null;
  const planned = plan.planned, standsAt = planned ? header.indexOf(planned.status) : -1, ordersOf = (dates: readonly string[]) => new Set(dates.map((name) => plan.steps.indexOf(name)));
  const agreed = ordersOf(planned?.dates ?? []), aheadOf = new Map(planned?.ahead.map(({ value, dates }) => [value, ordersOf(dates)])), missedBy = new Map<string, boolean>();
  /** Whether a status says that nobody came: there are few of them, on many rows. */
  const missed = (status: string): boolean => { let is = missedBy.get(status); if (is === undefined) { is = !!planned?.missed.length && DID_NOT_COME.test(status); if (missedBy.size < 1000) missedBy.set(status, is); } return is; };
  const stoppedAt = plan.stopped ? header.indexOf(plan.stopped.status) : -1, stops = new Set(plan.stopped?.values);
  const [awayAt, expectedAt] = plan.away ? [plan.away.status, plan.away.at].map((name) => header.indexOf(name)) : [-1, -1], stayed = new Set(plan.away?.values);
  const until = plan.still?.until ?? Infinity, stillAt = Number.isFinite(until) ? plan.still!.dates.map((name) => header.indexOf(name)) : [], stillOrders = ordersOf(stillAt.length ? plan.still!.dates : []);
  const yetToCome = (text: string, column: number) => { const date = dateIn(text, column); return date !== "" && changeTime(date, plan.dayFirst) > until; };
  /** When a row that was called off had been planned for, "" for any other. */
  const plannedFor = (values: readonly string[]): string => {
    if (flagAt < 0 || offAt < 0) return "";
    const flag = (values[flagAt] ?? "").trim(), text = (values[offAt] ?? "").trim();
    if (offValues ? !offValues.has(flag) : !IS_SO.test(flag)) return "";
    if (offDayAt < 0 || joinedAt.has(offAt)) return dateIn(text, offAt);
    const day = (values[offDayAt] ?? "").trim();
    return day && !Number.isNaN(clockSeconds(text)) ? joinedDayClock(day, text) : "";
  };
  const [throughFrom, throughTo] = [plan.through?.from, plan.through?.to].map((name) => name === undefined ? -1 : header.indexOf(name));
  const plainLines = wordsAt.length || plan.through || plan.ownRows || caseDayAt >= 0 || dayAt || header.length < 2 || header.some((name, at) => header.indexOf(name) !== at) ? null
    : plainRows(delimiter, { width: header.length, kept, steps: stepAt, startOf, startOrders, by: byAt, other: otherAt, starts: !!plan.startName, texts: !!plan.textName, place, dayOnly, dayFirst: plan.dayFirst,
      names: named.map((name) => cell(name, delimiter)), statusOf, statusAt, dateIn });
  for (let index = 1; index < records.length; index += 1) {
    const plainRow = plainLines?.(records[index]);
    const stands = plainRow && standsAt >= 0 ? plainRow.cell(standsAt).trim() : "";
    if (plainRow && !(never && plainRow.cell(never.at).trim()) && !(stands && (aheadOf.has(stands) || missed(stands))) && !(stoppedAt >= 0 && stops.has(plainRow.cell(stoppedAt).trim())) && !(awayAt >= 0 && stayed.has(plainRow.cell(awayAt).trim())) && !stillAt.some((column) => yetToCome(plainRow.cell(column), column))) {
      const id = caseAt < 0 ? "" : plainRow.cell(caseAt).trim();
      plainRow.write(lines, places !== undefined || single?.has(id) === true ? null : (order, text, start) => {
        const key = `${id}\u0000${order}\u0000${text}${start ? `\u0000${start}` : ""}`;
        return !seen.has(key) && !!seen.add(key);
      });
      continue;
    }
    const values = csvHeaderNames(records[index], delimiter);
    if (values.length === 1 && values[0].trim() === "") continue;
    let id = caseAt >= 0 ? `${(values[caseAt] ?? "").trim()}${caseDayAt >= 0 ? ` ${(values[caseDayAt] ?? "").trim()}` : ""}` : "";
    if (places) {
      if (!places[index - 1]) continue;
      if (places[index - 1] > 1) id = `${id} (${places[index - 1]})`;
    } else if (caseDayAt >= 0) {
      // Round LM-C72: another row of the same day is another case ("Ann 2025-03-03 (2)"), the same row twice is not.
      const row = `${id}\u0000=${records[index]}`;
      if (seen.has(row)) continue;
      seen.add(row);
      let count = 1;
      while (seen.has(`${id}\u0000#${count}`)) count += 1;
      seen.add(`${id}\u0000#${count}`);
      if (count > 1) id = `${id} (${count})`;
    }
    if (plan.ownRows && caseAt >= 0 && id) {
      const begin = beginOf(stepAt.map((column) => values[column]), plan.dayFirst);
      let count = 1;
      if (!Number.isNaN(begin)) {
        // Round OR: by when it begins, not one after the other: a flight number comes a hundred times, and each of its rows was held against all before.
        const known = counted.begun ??= new Map<string, Map<number, number>>();
        let own = known.get(id);
        if (!own) known.set(id, own = new Map());
        const same = own.get(begin);
        count = same ?? own.size + 1;
        if (same === undefined) { own.set(begin, count); if (count > 1) counted.again++; }
      }
      if (count > 1) values[caseAt] = id = `${id} (${count})`;
    }
    for (const [at, time] of [[throughFrom, "00:00:00"], [throughTo, "23:59:59"]] as const) if (at >= 0) { const date = dateIn(values[at], at); values[at] = date && `${dayPart(date)} ${time}`; }
    let late = NaN, nextDay = 0;
    for (const [at, dayOf] of clocksAt) {
      // The planned end of what is to begin at 23:00 is on the next day.
      const day = (values[dayOf] ?? "").trim(), clock = (values[at] ?? "").trim(), time = clockSeconds(clock);
      if (!day || Number.isNaN(time)) continue;
      if (late - time > MIDNIGHT) nextDay++;
      late = time;
      const written = joinedDayClock(day, clock);
      values[at] = nextDay ? laterTime(written, nextDay * 86_400, plan.dayFirst) : written;
    }
    const rest = [...kept.map((column) => values[column] ?? ""), ...wordsAt.map((column, at) => { const text = (values[column] ?? "").trim(); if (stagesAt[at] >= 0) return dealOver(values[stagesAt[at]] ?? "") ? "" : dateIn(values[column], column); return saysMore(text) ? text : ""; }), ...(plan.caseName ? [id] : [])].map((value) => cell(value, delimiter)).join(delimiter);
    if (dayAt) {
      // Along the row a time earlier than the one before it is past midnight, one day later each time.
      const before = new Map<number, { time: number; days: number }>();
      stepAt.forEach((column, order) => {
        const day = (values[dayAt[order]] ?? "").trim(), clock = (values[column] ?? "").trim(), time = clockSeconds(clock), last = before.get(dayAt[order]);
        if (dayAt[order] < 0) return;
        if (!day || Number.isNaN(time)) { values[column] = ""; return; }
        const days = (last?.days ?? 0) + (last && last.time - time > MIDNIGHT ? 1 : 0), written = joinedDayClock(day, clock);
        before.set(dayAt[order], { time, days });
        values[column] = days ? laterTime(written, days * 86_400, plan.dayFirst) : written;
      });
    }
    let filled = stepAt.flatMap((column, order): Array<{ order: number; text: string; note?: DatedNote; start?: string; called?: string }> => {
      if (startOrders.has(order) || statusAt.has(order) && statusOf.get(order)!(values[statusAt.get(order)!] ?? "") === null) return [];
      const text = dateIn(values[column], column);
      const begun = startOf.get(order);
      if (begun !== undefined) {
        // A step started and not ended yet stands at its start, its duration not known.
        const start = dateIn(values[begun], begun);
        return text === "" ? start === "" ? [] : [{ order, text: start }] : [{ order, text, ...(start ? { start } : {}) }];
      }
      if (text === "") return [];
      // Round LM-C61: a cell of dated entries ("05/Mar/25 3:15 PM;ana;…") is a step for each, at its own time.
      const notes = datedNotes(text);
      return notes.length ? notes.map((note) => note.seconds === undefined ? { order, text: note.date, note }
        // Round LM-C62: work logged ran from its date for the seconds it names.
        : { order, text: laterTime(note.date, note.seconds, plan.dayFirst), note, start: note.date }) : [{ order, text }];
    });
    if (never) {
      const over = filled.find(({ order }) => order === never.order), since = over ? changeTime(over.text, plan.dayFirst) : NaN;
      // A step with its start and end is one that began before it, or none.
      if (Number.isFinite(since)) filled = filled.filter(({ order, text, start }) => !never.orders.has(order) || !(changeTime(start ?? text, plan.dayFirst) > since));
    }
    const without = (gone: (order: number, text: string) => boolean) => filled.flatMap((item) => {
      if (!gone(item.order, item.text)) return [item];
      // Of a stay with its start and end in one step, that has begun but not ended, the start is left.
      const start = item.start ? plan.steps.indexOf(plan.pairs!.find((pair) => pair.end === plan.steps[item.order])!.start) : -1;
      return start >= 0 && !gone(start, item.start!) ? [{ order: item.order, text: item.start! }] : [];
    });
    if (stillAt.length) filled = without((order, text) => stillOrders.has(order) && changeTime(text, plan.dayFirst) > until);
    if (standsAt >= 0) {
      const status = (values[standsAt] ?? "").trim(), ahead = aheadOf.get(status);
      if (ahead) {
        filled = without((order) => ahead.has(order));
      } else if (missed(status)) {
        const first = filled.filter(({ order }) => agreed.has(order)).map((item) => ({ item, time: changeTime(item.start ?? item.text, plan.dayFirst) })).sort((a, b) => a.time - b.time)[0]?.item;
        filled = filled.flatMap((item) => item === first ? [{ order: item.order, text: item.start ?? item.text, called: status }] : agreed.has(item.order) ? [] : [item]);
      }
    }
    const expected = filled.length ? "" : plannedFor(values);
    if (expected) {
      const key = `${id}\u0000off\u0000${expected}`;
      if (!seen.has(key)) { seen.add(key); lines.push(`${rest}${beside ? delimiter : ""}${[offValues ? values[flagAt].trim() : off!.name, expected, ...(plan.startName ? [""] : []), ...(byAt ? [(values[otherAt] ?? "").trim()] : []), ...(plan.textName ? [""] : [])].map((value) => cell(value, delimiter)).join(delimiter)}`); }
      continue;
    }
    if (!filled.length) { if (values.some((value) => value.trim())) counted.undated = (counted.undated ?? 0) + 1; continue; }
    if (awayAt >= 0 && stayed.has((values[awayAt] ?? "").trim())) {
      const text = dateIn(values[expectedAt], expectedAt), due = text ? changeTime(text, plan.dayFirst) : NaN;
      if (Number.isFinite(due) && !filled.some((item) => changeTime(item.text, plan.dayFirst) > due)) filled.push({ order: plan.steps.length, text, called: values[awayAt].trim() });
    }
    const times = filled.map((item) => changeTime(item.text, plan.dayFirst));
    // Round LM-C91: a day without a time, on a day that has steps with one, stands at the step before it that day, else at the
    // first of them: at midnight it gave every wait after it hours that nobody waited.
    const written = filled.map((item) => item.text);
    if (dayOnly.size && times.every(Number.isFinite)) {
      const day = times.map((time) => Math.floor(time / DAY)), timed = filled.flatMap((item, at) => dayOnly.has(item.order) || item.start ? [] : [at]);
      filled.forEach((item, at) => {
        if (!dayOnly.has(item.order) || item.start || item.note) return;
        const same = timed.filter((other) => day[other] === day[at]), before = same.filter((other) => place[filled[other].order] < place[item.order]);
        const to = before.length ? before.reduce((a, b) => times[b] > times[a] ? b : a) : same.length ? same.reduce((a, b) => times[b] < times[a] ? b : a) : -1;
        if (to >= 0) { item.text = written[to]; times[at] = times[to]; }
      });
    }
    const ordered = times.every(Number.isFinite)
      ? filled.map((item, at) => ({ ...item, time: times[at], as: written[at] }))
        // Round LM-C62: at the same time, a step that ended then goes before a moment (HubSpot's close date is the end of its last stage).
        .sort((a, b) => a.time - b.time || Number(b.start !== undefined) - Number(a.start !== undefined) || place[a.order] - place[b.order])
      : filled.map((item) => ({ ...item, as: item.text }));
    const last = stoppedAt >= 0 && ordered.length && stops.has((values[stoppedAt] ?? "").trim()) ? ordered[ordered.length - 1] : null;
    if (last && !ordered.some(({ called }) => called !== undefined)) ordered.push({ order: plan.steps.length, text: last.text, called: (values[stoppedAt] ?? "").trim(), as: last.as });
    const sole = (places !== undefined || single?.has(id) === true) && filled.every((item) => !item.note);
    for (const item of ordered) {
      const key = sole ? "" : `${id}\u0000${item.order}\u0000${item.as}${item.start ? `\u0000${item.start}` : ""}${item.note ? `\u0000${item.note.who}\u0000${item.note.text}` : ""}`;
      if (!sole) { if (seen.has(key)) continue; seen.add(key); }
      // Round LM-C60: who did the step, from its own column ("opened_by"); a step without one, the resource picked.
      const from = byAt ? byAt[item.order] : -1;
      const who = !byAt ? null : item.order >= stepAt.length ? "" : from >= 0 && from === stepAt[item.order] ? item.note?.who ?? "" : (values[from >= 0 ? from : otherAt] ?? "").trim();
      lines.push(`${rest}${beside ? delimiter : ""}${item.called === undefined && statusAt.has(item.order) ? statusOf.get(item.order)!(values[statusAt.get(item.order)!] ?? "") : cell(item.called ?? (item.note?.text && said.has(item.order) ? item.note.text : named[item.order]), delimiter)}${delimiter}${cell(item.text, delimiter)}${plan.startName ? `${delimiter}${cell(item.start ?? "", delimiter)}` : ""}${who === null ? "" : `${delimiter}${cell(who, delimiter)}`}${plan.textName ? `${delimiter}${cell(item.note?.text ?? "", delimiter)}` : ""}`);
    }
  }
  return lines.join("\n") + "\n";
}

/** A piece written as `withMilestoneSteps` does, with how many of its rows have no date. */
function toldSteps(piece: string, delimiter: string, plan: MilestonePlan, single?: Pick<ReadonlySet<string>, "has">, places?: Int32Array): Told {
  const counted: RowsAgain = { again: 0 }, text = withMilestoneSteps(piece, delimiter, plan, undefined, counted, single, places);
  return { text, told: counted.undated ?? 0 };
}

/** Round LM-C265: when the last of a piece's recorded dates is, how many planned dates it has, and those after that one. */
const recordedJob = tableJob("milestones recorded", ({ delimiter, still, dayFirst }: { delimiter: string; still: StillToCome; dayFirst: boolean }) => (piece) => {
  const header = csvHeaderNames(csvRecords(piece, false, 1)[0] ?? "", delimiter), at = [...still.recorded, ...still.dates].map((name) => header.indexOf(name)), read = [...new Set(at)].sort((a, b) => a - b), rows = new CellRows(piece, delimiter, read), own = new Set(still.dates.map((name) => read.indexOf(header.indexOf(name)))), planned: number[] = [];
  let last = -Infinity;
  rows.next();
  while (rows.next()) read.forEach((_, place) => { const time = fileTime(rows.cell(place) ?? "", dayFirst); if (Number.isNaN(time)) return; if (own.has(place)) planned.push(time); else if (time > last) last = time; });
  return Float64Array.from([last, planned.length, ...planned.filter((time) => time > last)]);
});
const SLASHED = /^(\d{1,2})\/(\d{1,2})\//;
/** Round LM-C325: whether dates of a piece begin with a number over 12, or have one in the second place. */
const orderJob = tableJob("milestone date order", ({ delimiter, columns }: { delimiter: string; columns: readonly string[] }) => (piece) => {
  const header = csvHeaderNames(csvRecords(piece, false, 1)[0] ?? "", delimiter), read = [...new Set(columns.map((name) => header.indexOf(name)))].filter((at) => at >= 0).sort((a, b) => a - b), rows = new CellRows(piece, delimiter, read);
  let first = 0, second = 0;
  rows.next();
  while (!first && !second && rows.next()) for (let place = 0; place < read.length; place++) { const date = SLASHED.exec((rows.cell(place) ?? "").trim()); if (!date) continue; if (Number(date[1]) > 12) first = 1; else if (Number(date[2]) > 12) second = 1; }
  return Float64Array.from([first, second]);
});
/**
 * Round LM-C325: the plan with the dates' order as the whole file shows it. The first rows of a file sorted by day end before the 13th ("02/03/2026" to
 * "09/03/2026"): read month first there, a patient who left a dialysis session after midnight on 4 March did so on 5 April.
 */
async function ordered(file: File, delimiter: string, plan: MilestonePlan): Promise<MilestonePlan> {
  if (plan.dayFirst) return plan;
  const columns = [...plan.steps, ...(plan.caseDay ? [plan.caseDay] : []), ...(plan.days ?? []).filter((day): day is string => day !== null)];
  const [header, ...sample] = csvRecords(await file.slice(0, 1 << 16).text(), file.size > 1 << 16, 200), names = csvHeaderNames(header ?? "", delimiter), places = columns.map((name) => names.indexOf(name)).filter((at) => at >= 0);
  const dates = sample.flatMap((record) => { const row = csvHeaderNames(record, delimiter); return places.flatMap((at) => { const date = SLASHED.exec((row[at] ?? "").trim()); return date ? [date] : []; }); });
  if (!dates.length || dates.some((date) => Number(date[2]) > 12)) return plan;
  let dayFirst: boolean | null = null;
  await eachPieceBy(file, orderJob, { delimiter, columns }, ([first, second]) => { if (first || second) dayFirst = !!first; return dayFirst === null; });
  return dayFirst ? { ...plan, dayFirst } : plan;
}
/** The plan with the day the file was made (`until`), where planned dates lie well after it; else at least with today. */
async function untilOf(file: File, delimiter: string, plan: MilestonePlan): Promise<MilestonePlan> {
  plan = await ordered(file, delimiter, plan);
  const { still } = plan, now = Date.now();
  if (!still) return plan;
  if (!still.recorded.length) return { ...plan, still: { ...still, until: now } };
  let last = -Infinity, all = 0, ahead: number[] = [];
  await eachPieceBy(file, recordedJob, { delimiter, still, dayFirst: plan.dayFirst }, ([own, count, ...later]) => { if (own > last) last = own; all += count; ahead = ahead.concat(later).filter((time) => time > last); });
  const told = ahead.length >= Math.max(FEWEST_TO_COME, TO_COME * all) && ahead.some((time) => time >= last + WELL_AFTER);
  return { ...plan, still: { ...still, until: told ? Math.min(last, now) : now } };
}

/** Round OO: the cases a piece of the table has rows of, as hashes, each once. */
const caseIdsJob = tableJob("milestone cases", ({ delimiter, column }: { delimiter: string; column: string }) => (piece) => {
  const at = csvHeaderNames(csvRecords(piece, false, 1)[0] ?? "", delimiter).indexOf(column), rows = new CellRows(piece, delimiter, [at]), ids = new Set<number>();
  rows.next();
  while (rows.next()) ids.add(rowHash((rows.cell(0) ?? "").trim()));
  return Float64Array.from(ids);
});
const milestoneStepsJob = tableJob("milestone steps", ({ delimiter, plan }: { delimiter: string; plan: MilestonePlan }) => (piece) => {
  const at = csvHeaderNames(csvRecords(piece, false, 1)[0] ?? "", delimiter).indexOf(plan.caseColumn), rows = new CellRows(piece, delimiter, [at]), met = new Set<string>(), single = new Set<string>();
  rows.next();
  while (rows.next()) { const id = (rows.cell(0) ?? "").trim(); if (met.has(id)) single.delete(id); else { met.add(id); single.add(id); } }
  return toldSteps(piece, delimiter, plan, single);
});
/** Round OR: of each row of a piece the hash of its case (somebody's or something's day) and its own, one after the other. */
const rowsOfDaysJob = tableJob("milestone days", ({ delimiter, plan }: { delimiter: string; plan: MilestonePlan }) => (piece) => {
  const header = csvHeaderNames(csvRecords(piece, false, 1)[0] ?? "", delimiter), at = [plan.caseColumn, plan.caseDay!].map((name) => header.indexOf(name));
  // The cells are read from the left.
  const read = [...new Set(at)].sort((a, b) => a - b), places = at.map((column) => read.indexOf(column)), rows = new CellRows(piece, delimiter, read), found: number[] = [];
  rows.next();
  while (rows.next()) found.push(rowHash(places.map((place) => (rows.cell(place) ?? "").trim()).join(" ")), rowHash(rows.record));
  return Float64Array.from(found);
});
const milestoneDaysJob = tableJob("milestone day steps", ({ delimiter, plan, places }: { delimiter: string; plan: MilestonePlan; places: readonly Int32Array[] }) => (piece, at) =>
  toldSteps(piece, delimiter, plan, undefined, places[at]));
const EVERY = { has: () => true };
/** Round OU: the steps of a table whose rows are the cases, numbered as `withRowNumbers` does: in one go, as no row has to do with another. */
const numberedStepsJob = tableJob("numbered steps", ({ delimiter, plan, first }: { delimiter: string; plan: MilestonePlan; first: readonly number[] }) => (piece, at) =>
  toldSteps(withRowNumbers(piece, delimiter, plan.caseColumn, first[at]), delimiter, plan, EVERY));
/** The steps of a piece, and, as they stand, the rows of the cases that other pieces have rows of too: turn about, each under its header. */
const milestonePartsJob = tableJob("milestone parts", ({ delimiter, plan, apart }: { delimiter: string; plan: MilestonePlan; apart: ReadonlySet<number> }) => (piece) => {
  const [header, ...records] = csvRecords(piece, false, Number.POSITIVE_INFINITY), at = csvHeaderNames(header ?? "", delimiter).indexOf(plan.caseColumn), seen = new Set<string>(), parts: string[] = [], counted: RowsAgain = { again: 0 };
  let run = [header ?? ""], out = false;
  const end = () => {
    const text = run.join("\n");
    parts.push(out ? text : withMilestoneSteps(text, delimiter, plan, seen, counted));
    out = !out;
    run = [header];
  };
  for (const record of records) {
    if (apart.has(rowHash((csvHeaderNames(record, delimiter)[at] ?? "").trim())) !== out) end();
    run.push(record);
  }
  end();
  return { parts, undated: counted.undated ?? 0 };
});
/** Of the cases, the part with rows in several pieces up to which only their rows are left to the page. */
const FEW_APART = 0.1;

/**
 * The file as one row per step (see withMilestoneSteps), rewritten in pieces. Round OO: by helpers where the file is
 * large. A step a case has at one time on several rows is written once, so the rows of a case with some in another piece
 * (an order's lines at the end of a piece) are written here, one after the other.
 */
export async function fileWithMilestoneSteps(file: File, delimiter: string, given: MilestonePlan, counted: RowsAgain = { again: 0 }): Promise<File> {
  const plan = await untilOf(file, delimiter, given);
  const left = (undated: number) => { counted.undated = (counted.undated ?? 0) + undated; };
  if (plan.caseDay && helped(file)) {
    // Round OR: flights, a number and a day each, were all written here, 10 s of short stops. Which of its day a row is goes by the rows of all pieces; its steps are its own.
    const met = new RowHashes(), last = new Map<number, number>(), places: Int32Array[] = [];
    await eachPieceBy(file, rowsOfDaysJob, { delimiter, plan }, (hashes) => {
      const own = new Int32Array(hashes.length / 2);
      for (let row = 0; row < own.length; row++) {
        const day = hashes[2 * row], text = hashes[2 * row + 1];
        if (met.has(text)) continue;
        met.add(text);
        own[row] = (last.get(day) ?? 0) + 1;
        last.set(day, own[row]);
      }
      places.push(own);
    });
    return fileRewrittenBy(file, milestoneDaysJob, { delimiter, plan, places }, file.name, left);
  }
  const seen = new Set<string>(), line = helped(file) && !plan.ownRows && !plan.caseDay ? csvRecords(await file.slice(0, 1 << 16).text(), false, 1)[0] ?? "" : "";
  if (csvHeaderNames(line, delimiter).includes(plan.caseColumn)) {
    const met = new Set<number>(), apart = new Set<number>();
    await eachPieceBy(file, caseIdsJob, { delimiter, column: plan.caseColumn }, (ids) => {
      for (const id of ids) if (met.has(id)) apart.add(id); else met.add(id);
      return apart.size <= Math.max(1000, met.size * FEW_APART);
    });
    if (!apart.size) return fileRewrittenBy(file, milestoneStepsJob, { delimiter, plan }, file.name, left);
    if (apart.size <= Math.max(1000, met.size * FEW_APART)) {
      return fileJoinedBy(file, milestonePartsJob, { delimiter, plan, apart }, ({ parts, undated }) => {
        left(undated);
        return parts.map((part, at) => ownPart(at % 2 ? withMilestoneSteps(part, delimiter, plan, seen, counted) : part, at === 0)).join("");
      });
    }
  }
  return fileRewrittenInPieces(file, (text) => withMilestoneSteps(text, delimiter, plan, seen, counted));
}

/** Round OU: the same for a table whose rows are the cases; `plan`'s case column is the one their numbers get (`rowColumnOf`). */
export const fileWithNumberedSteps = async (file: File, delimiter: string, plan: MilestonePlan, counted: RowsAgain = { again: 0 }): Promise<File> =>
  fileRewrittenBy(file, numberedStepsJob, { delimiter, plan: await untilOf(file, delimiter, plan), first: await firstRows(file, delimiter) }, file.name, (undated) => { counted.undated = (counted.undated ?? 0) + undated; });

/** What the picker says of the table read as steps. */
export function milestoneText(columns: MilestoneColumns, steps: readonly string[],
  /** Round LM-C60: the column holding who did each step, and the resource picked for the others. */
  stepBy: Readonly<Record<string, string>> = {}, resource?: string, apart = false,
  /** Round LM-C194: the case column, where it holds names that come again for other cases. */
  ownRows?: string,
  /** Round LM-C217: each row is a case, whatever its columns hold. */
  rowsAreCases = false): string {
  const quoted = (items: readonly string[]) => items.map((name) => `“${name}”`).join(", ");
  const units = stepUnits(steps, apart);
  // Round LM-C366: "each “Status” from “Resolved”" named no step anybody would find on the map: "“Done”, “Won't Do” or “Duplicate” from “Resolved”, as “Status” says".
  const orWords = (ends: readonly string[]) => ends.length > 4 ? `${quoted(ends.slice(0, 3))} or another end` : ends.length < 2 ? quoted(ends) : `${quoted(ends.slice(0, -1))} or “${ends.at(-1)}”`;
  const statusOf = (step: string) => columns.dates.find((date) => date.name === step)?.status;
  const dateOf = (step: string) => columns.dates.find((date) => date.name === step);
  const listed = units.map((unit) => dateOf(unit.column)?.endsAs ? `${orWords(dateOf(unit.column)!.endsAs!)} from “${unit.column}”, as “${statusOf(unit.column)}” says` : statusOf(unit.column) ? `each “${statusOf(unit.column)}” from “${unit.column}”` : dateOf(unit.column)?.outcome ? `“${unit.name}: …” from “${unit.column}”, with what “${dateOf(unit.column)!.outcome}” says` : unit.start ? `“${unit.name}” from “${unit.start}” to “${unit.column}”` : unit.name === unit.column ? `“${unit.name}”` : `“${unit.name}” from “${unit.column}”`).join(", ");
  const saying = steps.filter((step) => dateOf(step)?.said), noted = steps.filter((step) => dateOf(step)?.notes && !dateOf(step)?.work && !dateOf(step)?.said), worked = steps.filter((step) => dateOf(step)?.work);
  const own = units.map((unit) => { const by = stepBy[unit.column]; return !by ? "" : by === unit.column ? `each “${unit.name}” by its author` : `“${unit.name}” by “${by}”`; }).filter(Boolean);
  const others = units.filter((unit) => !stepBy[unit.column]).length;
  const pairText = units.some((unit) => unit.start) ? " A step with a start and an end is read as one step, so Timing shows how long it took; one not ended yet stands at its start." : "";
  const fillerText = columns.fillers ? " A date that stands for none yet (such as 1900-01-01 or 9999-12-31) makes no step." : "";
  const days = [...new Set(steps.flatMap((step) => dateOf(step)?.day ?? []))];
  const dayText = days.length ? ` The times of day are read on the day in ${quoted(days)}, past midnight on the next one.` : "";
  const through = throughOf(columns, steps), throughText = through ? ` The day in “${through.to}” counts as a whole: what begins and ends on one day lasts a day.` : "";
  const dayOnly = steps.filter((step) => dateOf(step)?.days), placed = dayOnly.length > 0 && dayOnly.length < steps.length ? ` ${quoted(dayOnly)} ${dayOnly.length === 1 ? "holds a day" : "hold days"} without a time: on a day with other steps ${dayOnly.length === 1 ? "it stands" : "they stand"} beside them.` : "";
  const off = offStep(columns, steps), offText = !off ? "" : off.values ? ` A row with none of them whose ${off.flag} is ${off.values.map((value) => `“${value}”`).join(" or ")} is a step of that name, at “${off.at}”.` : ` A row with none of them whose “${off.flag}” says so is the step “${off.name}”, at “${off.at}”.`;
  const never = neverOf(columns, steps), neverText = never ? ` ${quoted(never.dates)} after “${never.off}” ${never.dates.length === 1 ? "never came, and is" : "never came, and are"} no step.` : "";
  const planned = plannedOf(columns, steps), aheadText = planned?.ahead.map((item) => ` ${quoted(item.dates)} of rows with ${planned.status} “${item.value}” ${item.dates.length === 1 ? "is still to come, and is" : "are still to come, and are"} no step.`).join("") ?? "";
  const missedText = planned?.missed.length ? ` Rows with ${planned.status} ${planned.missed.map((value) => `“${value}”`).join(" or ")} have the step ${planned.missed.length === 1 ? `“${planned.missed[0]}”` : "of that name"} at the time they were expected, instead of ${quoted(planned.dates)}.` : "";
  const stopped = steps.length > 1 ? columns.stopped : undefined, stoppedText = stopped ? ` Rows with ${stopped.status} ${stopped.values.map((value) => `“${value}”`).join(" or ")} end with a step of that name, at the time of the last one before it, as the table has none for it.` : "";
  const away = awayOf(columns, steps), awayText = away ? ` Rows with ${away.status} ${away.values.map((value) => `“${value}”`).join(" or ")} have a step of that name, at “${away.at}”.` : "";
  const still = stillOf(columns, steps), stillText = still ? ` ${quoted(still.dates)} after ${still.recorded.length ? "the last of the other dates in the file" : "today"} ${still.dates.length === 1 ? "is still to come, and is" : "are still to come, and are"} no step.` : "";
  const wordy = wordsOf(columns, steps), wordText = wordy.length ? ` Where ${wordy.map((step) => `“${step}” says ${dateOf(step)!.words!.slice(0, 3).map((word) => `“${word}”`).join(" or ")}`).join(" and ")} instead of a date there is no such step; the word is kept in ${quoted(wordy.map(wordsColumn))}.` : "";
  const deals = dealsOf(columns, steps), dealText = deals.length ? ` Where “${deals[0].status}” says that a row is still open, ${quoted(deals.map(({ name }) => name))} is when it is expected to be closed: that is no step, and is kept in ${quoted(deals.map(({ name }) => expectedColumn(name)))}.` : "";
  const notesText = pairText + fillerText + wordText + dealText + dayText + throughText + placed + offText + neverText + aheadText + stillText + missedText + awayText + stoppedText + (noted.length ? ` Each entry of ${quoted(noted)} (date, author and text) is a step of its own, its text kept beside it.` : "")
    + (saying.length ? ` Each line of ${quoted(saying)} is a step of its own, on the day it starts with and called by what it says.` : "")
    + (worked.length ? ` Each entry of ${quoted(worked)} is a step of its own, from its start for the time logged.` : "");
  const byText = notesText + (own.length ? ` Each step's resource from its own column: ${own.join(", ")}${others && resource ? `; the other${others === 1 ? "" : "s"} by “${resource}”` : ""}.` : "");
  const left = columns.dates.filter((date) => !steps.includes(date.name));
  const plans = left.filter((date) => date.why === "plan" && !date.asked).map((date) => date.name), wanted = left.filter((date) => date.asked).map((date) => date.name);
  const last = left.filter((date) => date.why === "last").map((date) => date.name);
  const system = left.filter((date) => date.why === "system").map((date) => date.name);
  const entries = left.filter((date) => date.why === "notes").map((date) => date.name);
  const elsewhere = left.filter((date) => date.why === "other").map((date) => date.name);
  const birth = left.filter((date) => date.why === "birth").map((date) => date.name);
  const same = left.filter((date) => (date.why === "same" || date.why === "day") && steps.includes(date.as!)).map((date) => `“${date.name}” (the ${date.why === "day" ? "day" : "moment"} of “${stepNames(steps)[steps.indexOf(date.as!)]}”)`);
  const other = left.filter((date) => (!date.why || (date.why === "same" || date.why === "day") && !steps.includes(date.as!)) && !date.notes).map((date) => date.name);
  const kept = [
    ...(last.length ? [`${quoted(last)} (when the row last changed, no step)`] : []),
    ...(wanted.length ? [`${quoted(wanted)} (the days asked for, no step)`] : []),
    ...(plans.length ? [`${quoted(plans)} (a plan or due date)`] : []),
    ...(system.length ? [`${quoted(system)} (the record's own dates, no step)`] : []),
    ...(elsewhere.length ? [`${quoted(elsewhere)} (the dates of something else named in the row)`] : []),
    ...(entries.length ? [`${quoted(entries)} (dated entries: tick to read each as a step by its author)`] : []),
    ...same,
    ...(birth.length ? [`${quoted(birth)} (a birthday, no step)`] : []),
    ...(other.length ? [quoted(other)] : []),
  ];
  // Round LM-C91: a table read this way on its own says why.
  const why = columns.likely ? `Each row has several dates, one after the other, and no column names a step${columns.eachRow && rowsAreCases ? " or a case" : ""}. ` : "";
  if (columns.rounds) return `${why}Each row is a round of its case (${columns.caseColumn}): each date filled in is read as a step named after its column, at that date (${listed}), in time order.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  if (columns.lines) return `${why}Each case (${columns.caseColumn}) keeps its dates through its rows: each date filled in is read as a step named after its column, at that date, once a case (${listed}), in time order.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  if (rowsAreCases) return `${why}Each row is a case of its own: each date filled in is read as a step named after its column, at that date (${listed}), in time order.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  if (columns.caseColumn === null) return `${why}Each date filled in is read as a step named after its column, at that date (${listed}), in time order; ${ownRows ? `a ${ownRows} that comes again with other dates is another case` : "a step at the same date in another row of the same case is read once"}.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
  return `${why}One row per case (${columns.caseColumn}${columns.caseDay ? ` and ${columns.caseDay}${columns.again ? ", a second row of the same day a case of its own" : ""}` : ownRows && !columns.caseDay ? "; one that comes again with other dates is another case" : ""}): each ${days.length ? "time" : "date"} filled in is read as a step named after its column, at that ${days.length ? "time" : "date"} (${listed}), in time order.${byText}${kept.length ? ` Kept as columns: ${kept.join("; ")}.` : ""}`;
}
