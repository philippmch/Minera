// Round LM-C311: tables of bookings, a row for each: how many days ahead it was made, and when the guest came.
//
//   hotel         is_canceled  lead_time  arrival_date_year  arrival_date_month  arrival_date_day_of_month  stays_in_week_nights  reservation_status  reservation_status_date
//   Resort Hotel            0        342               2015  July                                        1                     2  Check-Out           2015-07-03
//
// Hotels and their systems give their bookings out so. It opened with the guest's country or the travel agent as the case and the
// meals as its steps, as only one of its times was seen. What it tells is a way: booked, then arrived and checked out, or
// cancelled, or never come. Each booking gets a row for each of these, on the days the table says.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { looksLikeDate } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** The columns a booking's rows end with, and the one its number is in where the table has none. */
export const BOOKING_STEP = "Booking step", BOOKING_DAY = "Booking step date", BOOKING_NUMBER = "Booking";
export const BOOKED = "Booked", ARRIVED = "Arrived", LEFT = "Checked out", CANCELLED = "Cancelled", NOT_COME = "Did not arrive";

const DAY = 86_400_000, ROWS = 10, FILLED = 0.95;
const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
const AHEAD = /^(?:(?:booking |reservation )?lead ?time(?: days| in days)?|(?:booked )?days? (?:ahead|in advance|before arrival|before stay)|buchungsvorlauf|vorlaufzeit|vorlauf)$/;
const COMES = /(?:^| )(?:arrivals?|check ?in|anreise|ankunft|llegada|arrivee|arrivo|aankomst)(?: |$)/, NIGHTS = /(?:^| )(?:nights?|nachte|ubernachtungen|noches|nuits|notti|nachten)(?: |$)/;
const STATE = /^(?:(?:reservation|booking) status|status)$/, OFF = /^(?:is )?cancell?ed$/, STATE_DAY = /^(?:reservation|booking) status date$/, OWN = /^(?:(?:booking|reservation|confirmation) ?(?:id|no|nr|number|code)?|id)$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const whole = (value: string) => /^\d{1,4}(?:\.0+)?$/.test(value) ? Number(value) : NaN;
const monthOf = (value: string) => { const number = whole(value), named = MONTHS.indexOf(value.slice(0, 3).toLowerCase()); return number >= 1 && number <= 12 ? number : named < 0 ? NaN : named + 1; };
const calledOff = (value: string) => /cancel|storn/i.test(value) && !/\bnot[ _-]?cancel/i.test(value.replace(/_/g, " ")), didNotCome = (value: string) => /no[ _-]?show/i.test(value);

export interface BookingColumns {
  ahead: number;
  /** The day of the arrival, or its year, month and day. */
  comes: readonly [number] | readonly [number, number, number];
  nights: readonly number[];
  /** What became of the booking, whether it was cancelled, and since when it is so. */
  status?: number; off?: number; since?: number;
  id?: number;
}

/** The columns of a table of bookings; null for any other table. */
export function bookingColumns(names: readonly string[], rows: readonly (readonly string[])[]): BookingColumns | null {
  if (rows.length < ROWS || names.length < 4 || names.includes(BOOKING_STEP)) return null;
  const said = names.map(plain), cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim())), most = (at: number, is: (value: string) => boolean) => cells[at].filter(is).length >= rows.length * FILLED;
  const ahead = said.findIndex((name, at) => AHEAD.test(name) && most(at, (value) => !Number.isNaN(whole(value))));
  if (ahead < 0) return null;
  const about = names.flatMap((_, at) => COMES.test(said[at]) ? [at] : []), day = about.find((at) => most(at, looksLikeDate));
  const part = (word: RegExp, is: (value: string) => boolean) => about.find((at) => word.test(said[at]) && most(at, is));
  const parts = [part(/(?:^| )year$/, (value) => /^(?:19|20)\d\d(?:\.0+)?$/.test(value)), part(/(?:^| )month$/, (value) => !Number.isNaN(monthOf(value))), about.find((at) => /(?:^| )(?:day|date|day of month)$/.test(said[at]) && !/week/.test(said[at]) && most(at, (value) => whole(value) >= 1 && whole(value) <= 31))];
  if (day === undefined && parts.includes(undefined)) return null;
  // A booking comes once: what the rows of one share is another table's.
  const own = names.findIndex((_, at) => OWN.test(said[at]) && cells[at].every(Boolean)), id = own >= 0 && new Set(cells[own]).size === rows.length ? own : undefined;
  if (own >= 0 && id === undefined) return null;
  const find = (word: RegExp, is: (value: string) => boolean) => { const at = names.findIndex((_, index) => word.test(said[index]) && most(index, is)); return at < 0 ? {} : { at }; };
  const status = find(STATE, (value) => value !== "" && !/^[\d.]+$/.test(value)).at, off = find(OFF, (value) => /^(?:0|1|y|n|yes|no|true|false)$/i.test(value)).at, since = find(STATE_DAY, looksLikeDate).at;
  return {
    ahead, comes: day !== undefined ? [day] : parts as unknown as readonly [number, number, number], nights: names.flatMap((_, at) => NIGHTS.test(said[at]) && most(at, (value) => !Number.isNaN(whole(value))) ? [at] : []),
    ...(status === undefined ? {} : { status }), ...(off === undefined ? {} : { off }), ...(since === undefined ? {} : { since }), ...(id === undefined ? {} : { id }),
  };
}

/** What happened to one booking, and on which day; nothing where the day of its arrival is not said. */
export function stepsOfBooking(row: readonly string[], columns: BookingColumns, dayFirst: boolean): [step: string, day: string][] {
  const value = (at: number | undefined) => at === undefined ? "" : (row[at] ?? "").trim(), { comes } = columns;
  const from = comes.length === 1 ? parseStartTime(value(comes[0]), dayFirst) : Date.UTC(whole(value(comes[0])), monthOf(value(comes[1])) - 1, whole(value(comes[2])));
  if (!Number.isFinite(from)) return [];
  const on = (time: number) => new Date(time).toISOString().slice(0, 10), ahead = whole(value(columns.ahead)), nights = columns.nights.map((at) => whole(value(at))), state = value(columns.status), since = parseStartTime(value(columns.since), dayFirst);
  const steps: [string, string][] = Number.isNaN(ahead) ? [] : [[BOOKED, on(from - ahead * DAY)]];
  if (didNotCome(state)) return [...steps, [NOT_COME, on(from)]];
  if (calledOff(state) || /^(?:1|y|yes|true)$/i.test(value(columns.off))) return Number.isFinite(since) ? [...steps, [CANCELLED, on(since)]] : steps;
  const stayed = nights.reduce((sum, count) => sum + (Number.isNaN(count) ? 0 : count), 0);
  return [...steps, [ARRIVED, on(from)], ...(nights.length ? [[LEFT, on(from + stayed * DAY)] as [string, string]] : [])];
}

const read = new WeakMap<File, string>();
export function keepBookings(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const bookingsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** The table with a row for each step of a booking; null for any other table. */
export async function fileWithBookings(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), rows = lines.map((line) => csvHeaderNames(line, delimiter)), found = bookingColumns(names, rows);
  if (!found) return null;
  const { comes, id, since, nights } = found, dayFirst = dayFirstColumn(rows.map((row) => (row[comes[0]] ?? "").trim())), told = names.flatMap((name, at) => comes.includes(at as never) || at === since || COMES.test(plain(name)) && /week|day|month|year|date/.test(plain(name)) ? [at] : []), rest = names.flatMap((_, at) => at === id || told.includes(at) ? [] : [at]);
  const write = (values: readonly string[]) => values.map((value) => cell(value, delimiter)).join(delimiter);
  let booking = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).flatMap((record, index) => {
    if (index === 0) return [write([id === undefined ? BOOKING_NUMBER : names[id], ...rest.map((at) => names[at]), BOOKING_STEP, BOOKING_DAY])];
    const row = csvHeaderNames(record, delimiter), own = [id === undefined ? String(++booking) : (row[id] ?? "").trim(), ...rest.map((at) => row[at] ?? "")];
    return stepsOfBooking(row, found, dayFirst).map((step) => write([...own, ...step]));
  }).join("\n") + "\n");
  const says = found.status !== undefined || found.off !== undefined, came = comes.map((at) => `“${names[at]}”`).join(", ");
  read.set(written, `Each row is a booking, and “${names[found.ahead]}” says how many days ahead it was made. Its steps are “${BOOKED}”, that long before the arrival (${came}), “${ARRIVED}”${nights.length ? ` and “${LEFT}” after its nights` : ""}.${says ? since === undefined ? ` A cancelled one has “${BOOKED}” alone, as nothing says when it was cancelled.` : ` A cancelled one has “${CANCELLED}” instead, on the day in “${names[since]}”.` : ""} These days are its steps now and no columns beside them.`);
  return written;
}
