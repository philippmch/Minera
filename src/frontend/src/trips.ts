// Round LM-C309: tables of trips, a row for each: where it began and where it ended, and when.
//
//   ride_id           started_at           ended_at             start_station_name  end_station_name  member_casual
//   E9589B0B22DD316F  2018-01-01 21:19:01  2018-01-01 21:20:41  Exchange Place      Paulus Hook       member
//
// Bike shares, taxis and ride services give their trips out so, and a company car's log is kept so. Such a table opened with
// two steps, "Started" and "Ended", the same for every trip, or by the kind of its riders at the station it began at. What it
// tells is who goes from where to where, and how long that takes: a trip gets a row at the place it begins and one at the
// place it ends. Where nothing is said of a rider, the vehicle's way from place to place is the case.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { caseNamed, looksLikeDate, machineNamed, personNamed, surelyStep } from "./csv-column-guess";
import { fileRewrittenInPieces, looksLikeDateOnly, looksLikeTimeOfDay } from "./csv-date-time";
import { dayFirstColumn, parseStartTime } from "./step-durations";

/** The columns a trip's two rows end with: where it began or ended, and when. */
export const TRIP_PLACE = "Trip place", TRIP_TIME = "Trip time", TRIP_NUMBER = "Trip";
/** A trip that began or ended at no station the table names. */
export const ELSEWHERE = "Elsewhere";

const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/^(PU|DO)(?=[A-Z][a-z])/, "$1 ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
/** What the beginning of a trip is called, and its end beside it. */
const ENDS: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:start|started|begin|began)$/, /^(?:end|ended|stop|stopped|finish|finished|ziel)$/], [/^(?:from|source)$/, /^(?:to|dest|destination|target)$/], [/^(?:origin|orig)$/, /^(?:destination|dest)$/], [/^(?:pickup|pu)$/, /^(?:dropoff|do)$/],
  [/^(?:departure|departed|dep|depart|departs)$/, /^(?:arrival|arrived|arr|arrive|arrives|destination)$/], [/^(?:von|abfahrt|abfahrtsort|startort|abflug|start)$/, /^(?:nach|bis|ankunft|zielort|ziel|ankunftsort)$/],
  [/^(?:depart|origine|de)$/, /^(?:arrivee|destination|a)$/], [/^(?:salida|origen|desde)$/, /^(?:llegada|destino|hasta)$/], [/^(?:partenza|origine|da)$/, /^(?:arrivo|destinazione|a)$/], [/^(?:vertrek|van)$/, /^(?:aankomst|naar)$/],
];
const words = (name: string) => plain(name).replace(/\bpick up\b/, "pickup").replace(/\bdrop off\b/, "dropoff").replace(/\b(start|stop|end)(time|date)\b/, "$1 $2").split(" ");
/** The name without the word that says which end it is of ("station name" of "start_station_name"); null where it has none. */
const without = (name: string, end: RegExp): string | null => { const own = words(name), at = own.findIndex((word) => end.test(word)); return at < 0 ? null : own.filter((_, index) => index !== at).join(" ").replace(/^(?:at|on|in)$/, ""); };

/** The kinds of columns that say something of the rider or of what they paid: the trip is theirs. */
const OF_RIDER = /(?:^| )(?:user ?type|member|membership|rider|subscriber|customer|passengers?|birth|gender|sex|fares?|tips?|payment|fahrgast|kunde)(?: |$)/;
const VEHICLE = /(?:^| )(?:bike|bikeid|bicycle|scooter|taxi|cab|medallion|vehicle|car|truck|van|bus|fahrzeug|kfz|kennzeichen|wagen|vehicule|vehiculo|veicolo|voertuig|unit|driver|fahrer|chauffeur|conducteur|conductor|autista)(?: |$)/;
const OWN_ID = /(?:^| )(?:trip|ride|rental|journey|fahrt|booking|tour|course|viaje|viaggio|rit|id)(?: |$)/;

const ROWS = 10;
/** Rows that must have both times, and those in order; places that begin and end trips. */
const FILLED = 0.95, IN_ORDER = 0.95, BOTH_WAYS = 0.5, PLACED = 0.5;

export interface TripColumns {
  places: readonly [string, string];
  times: readonly [string, string];
  /** The day of both times, where these are times of day. */
  day?: string;
  /** Other things said of both ends: the station's number, where it lies. */
  details: readonly { name: string; of: readonly [string, string] }[];
  /** The trip's own number. */
  id?: string;
  /** Whose way the trips are, where they are no rider's and have no number. */
  vehicle?: string;
}

/** The columns of a table of trips, or null for any other table. */
export function tripColumns(names: readonly string[], rows: readonly (readonly string[])[]): TripColumns | null {
  if (rows.length < ROWS || names.length < 4 || names.includes(TRIP_PLACE)) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim())), filled = cells.map((own) => own.filter(Boolean));
  const pairs: { from: number; to: number; name: string }[] = [];
  names.forEach((name, from) => {
    for (const [start, end] of ENDS) {
      const rest = without(name, start);
      if (rest === null || pairs.some((pair) => pair.from === from || pair.to === from)) continue;
      const to = names.findIndex((other, at) => at !== from && !pairs.some((pair) => pair.to === at || pair.from === at) && without(other, end) === rest);
      if (to >= 0) pairs.push({ from, to, name: rest });
    }
  });
  const all = (at: number, is: (value: string) => boolean) => filled[at].length > 0 && filled[at].every(is), whole = (at: number) => filled[at].length >= rows.length * FILLED;
  const clocked = pairs.filter(({ from, to }) => whole(from) && whole(to) && [from, to].every((at) => all(at, looksLikeTimeOfDay))), dated = pairs.filter(({ from, to }) => whole(from) && whole(to) && [from, to].every((at) => all(at, (value) => looksLikeDate(value) && !looksLikeDateOnly(value))));
  const times = dated[0] ?? clocked[0];
  if (!times) return null;
  const days = names.flatMap((_, at) => at !== times.from && at !== times.to && filled[at].length >= rows.length * 0.2 && all(at, looksLikeDate) ? [at] : []);
  // A trip that was also asked for, accepted and paid has steps of its own.
  if (dated[0] ? days.length > 0 || clocked.length > 0 : days.length !== 1 || !whole(days[0]) || !all(days[0], looksLikeDateOnly)) return null;
  const number = (at: number) => all(at, (value) => /^-?\d+[.,]\d+$/.test(value));
  const visited = pairs.filter((pair) => pair !== times && filled[pair.from].length >= rows.length * PLACED && filled[pair.to].length >= rows.length * PLACED && !number(pair.from) && !number(pair.to) && comeAndGo(filled[pair.from], filled[pair.to]));
  // A station's name rather than its number.
  const [place] = [...visited].sort((a, b) => Number(all(a.from, (value) => /^[\d.]+$/.test(value))) - Number(all(b.from, (value) => /^[\d.]+$/.test(value))) || Number(/(?:^| )(?:id|no|nr|number|code)$/.test(a.name)) - Number(/(?:^| )(?:id|no|nr|number|code)$/.test(b.name)) || a.from - b.from);
  if (!place) return null;
  const used = new Set([place, times].flatMap(({ from, to }) => [from, to])), free = names.flatMap((_, at) => used.has(at) || days.includes(at) ? [] : [at]);
  const details = pairs.filter((pair) => pair !== place && pair !== times), inDetail = new Set(details.flatMap(({ from, to }) => [from, to])), rest = free.filter((at) => !inDetail.has(at));
  if (rest.some((at) => surelyStep(names[at]) && new Set(filled[at]).size > 1)) return null;
  const distinct = (at: number) => new Set(filled[at]).size, vehicles = rest.filter((at) => (machineNamed(names[at]) || VEHICLE.test(plain(names[at]))) && whole(at) && distinct(at) * 1.5 <= filled[at].length && (distinct(at) > 5 || VEHICLE.test(plain(names[at]))) && !/type|typ|kind|art$|company|model/.test(plain(names[at])));
  const id = rest.find((at) => distinct(at) === rows.length && OWN_ID.test(plain(names[at])));
  // The legs of a consignment, or of a crew's day, have a case of their own.
  if (id === undefined && rest.some((at) => !vehicles.includes(at) && caseNamed(names[at]) && !personNamed(names[at]) && !/vendor|rate|payment/.test(plain(names[at])) && whole(at) && distinct(at) > 3 && distinct(at) < rows.length && distinct(at) * 1.2 <= filled[at].length)) return null;
  // Written by hand, a day's trips may be in any order; the end of each comes after its beginning, or after midnight.
  if (dated[0]) {
    const [from, to] = [times.from, times.to].map((at) => { const dayFirst = dayFirstColumn(cells[at]); return cells[at].map((value) => value ? parseStartTime(value, dayFirst) : NaN); }), known = from.flatMap((start, at) => Number.isFinite(start) && Number.isFinite(to[at]) ? [start <= to[at]] : []);
    if (known.length < rows.length * PLACED || known.filter(Boolean).length < known.length * IN_ORDER) return null;
  }
  // By its number plate rather than by who drove it.
  const vehicle = id === undefined && !rest.some((at) => OF_RIDER.test(plain(names[at]))) ? vehicles.sort((a, b) => Number(personNamed(names[a])) - Number(personNamed(names[b])))[0] : undefined;
  const taken = new Set(names.map((name) => name.trim().toLowerCase())), of = ({ from, to }: { from: number; to: number }) => [names[from], names[to]] as const;
  return {
    places: of(place), times: of(times), ...(days.length ? { day: names[days[0]] } : {}),
    details: details.map((pair) => ({ name: taken.has(pair.name) || !pair.name ? `Trip ${pair.name || "end"}` : pair.name, of: of(pair) })),
    ...(id === undefined ? {} : { id: names[id] }), ...(vehicle === undefined ? {} : { vehicle: names[vehicle] }),
  };
}

/** Whether trips end where others begin: three places or more, unlike the airports of one city's flights and all they go to. */
function comeAndGo(from: readonly string[], to: readonly string[]): boolean {
  const begun = new Set(from), ended = new Set(to);
  return new Set([...begun, ...ended]).size >= 3 && begun.size > 1 && ended.size > 1 && (begun.size + ended.size) * 1.2 <= from.length + to.length && to.filter((place) => begun.has(place)).length >= to.length * BOTH_WAYS && from.filter((place) => ended.has(place)).length >= from.length * BOTH_WAYS;
}

const read = new WeakMap<File, string>();
export function keepTrips(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const tripsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
/** "21:19" and "9:05 PM", in minutes; NaN for anything else. */
const minutes = (value: string): number => { const said = /^(\d{1,2}):(\d\d)(?::(\d\d))?(?:\.\d+)?\s*([ap])?\.?m?\.?$/i.exec(value.trim()); return said ? ((Number(said[1]) % (said[4] ? 12 : 24)) + (said[4]?.toLowerCase() === "p" ? 12 : 0)) * 60 + Number(said[2]) + Number(said[3] ?? 0) / 60 : NaN; };
/** The day after "31.12.2018", "12/31/2018" or "2018-12-31", written the same way. */
export function dayAfter(day: string, dayFirst: boolean): string {
  const said = /^(\d{1,4})([-./])(\d{1,2})([-./])(\d{1,4})(.*)$/.exec(day.trim());
  if (!said) return day;
  const parts = [said[1], said[3], said[5]], year = parts[0].length === 4 ? 0 : 2, month = year === 0 ? 1 : dayFirst || said[2] === "." ? 1 : 0, of = 3 - year - month, written = Number(parts[year]);
  const next = new Date(Date.UTC(written < 100 ? 2000 + written : written, Number(parts[month]) - 1, Number(parts[of]) + 1)), like = (value: number, as: string) => String(value).slice(as.length === 2 ? -2 : 0).padStart(as.length, "0");
  parts[year] = like(next.getUTCFullYear(), parts[year]); parts[month] = like(next.getUTCMonth() + 1, parts[month]); parts[of] = like(next.getUTCDate(), parts[of]);
  return `${parts[0]}${said[2]}${parts[1]}${said[4]}${parts[2]}${said[6]}`;
}

/** The table with a row for each end of a trip, or with a vehicle's times written whole; null for any other table. */
export async function fileWithTrips(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter), rows = lines.map((line) => csvHeaderNames(line, delimiter)), found = tripColumns(names, rows);
  if (!found || found.vehicle !== undefined && found.day === undefined) return null;
  const at = (name: string) => names.indexOf(name), places = found.places.map(at), times = found.times.map(at), day = found.day === undefined ? -1 : at(found.day), id = found.id === undefined ? -1 : at(found.id), dayFirst = day >= 0 && dayFirstColumn(rows.map((row) => (row[day] ?? "").trim()));
  const write = (values: readonly string[]) => values.map((value) => cell(value, delimiter)).join(delimiter), value = (row: readonly string[], index: number) => (row[index] ?? "").trim();
  /** When a trip began or ended; over midnight where the clock says less at its end. */
  const when = (row: readonly string[], end: 0 | 1): string => { const said = value(row, times[end]); return day < 0 || !said || !value(row, day) ? said : `${end && minutes(said) < minutes(value(row, times[0])) ? dayAfter(value(row, day), dayFirst) : value(row, day)} ${said}`; };
  if (found.vehicle !== undefined) {
    const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, index) => {
      const row = csvHeaderNames(record, delimiter);
      return write(names.flatMap((_, column) => column === day ? [] : [index && times.includes(column) ? when(row, times.indexOf(column) as 0 | 1) : row[column] ?? ""]));
    }).join("\n") + "\n");
    read.set(written, `“${found.times[0]}” and “${found.times[1]}” are joined with the day in “${found.day}”.`);
    return written;
  }
  const left = new Set([...places, ...times, day, id, ...found.details.flatMap(({ of }) => of.map(at))]), rest = names.flatMap((_, column) => left.has(column) ? [] : [column]);
  let trips = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).flatMap((record, index) => {
    if (index === 0) return [write([found.id ?? TRIP_NUMBER, ...rest.map((column) => names[column]), ...found.details.map(({ name }) => name), TRIP_PLACE, TRIP_TIME])];
    const row = csvHeaderNames(record, delimiter), own = [id < 0 ? String(++trips) : value(row, id), ...rest.map((column) => row[column] ?? "")];
    return ([0, 1] as const).map((end) => write([...own, ...found.details.map(({ of }) => row[at(of[end])] ?? ""), value(row, places[end]) || ELSEWHERE, when(row, end)]));
  }).join("\n") + "\n");
  read.set(written, `Each row is a trip from “${found.places[0]}” to “${found.places[1]}”. The place it began at and the place it ended at are read as its steps, at “${found.times[0]}” and “${found.times[1]}”, so the map shows who goes from where to where and how long it takes.`);
  return written;
}

/** The roles of a table of trips: written by fileWithTrips, or of a vehicle's way; null for any other. */
export function tripRoles(names: readonly string[], rows: readonly (readonly string[])[]): { caseColumn: string; activityColumn: string; timestampColumn: string } | null {
  if (names.at(-2) === TRIP_PLACE && names.at(-1) === TRIP_TIME) return { caseColumn: names[0], activityColumn: TRIP_PLACE, timestampColumn: TRIP_TIME };
  const found = tripColumns(names, rows);
  return found?.vehicle !== undefined && found.day === undefined ? { caseColumn: found.vehicle, activityColumn: found.places[1], timestampColumn: found.times[1] } : null;
}
