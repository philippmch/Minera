// Round LM-C160: each row's time zone in a column of its own.
//
//   Ticket   Action       Local time            Time zone
//   SD-4700  Handed over  2026-03-02 17:55:00   Europe/Berlin
//   SD-4700  Worked on    2026-03-02 10:05:00   America/Denver
//
// Desks that work around the clock, airlines, carriers and telehealth write the time on the clock of the place and the
// place's zone (or its distance from UTC) beside it. The column was one more attribute, so ten minutes from Berlin to Denver
// were eight hours back, the steps of a case stood in another order, and every wait between two places was wrong by hours.
// The times are written with their offsets here, before anything else reads them.
//
// A column of zones can as well be a visitor's own, beside times in UTC. Where two rows that follow each other are of
// different zones, only one of the two readings keeps the order the rows are in; that tells the two apart.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { dayFirstDates, excelSerialText, fileRewrittenInPieces, fileWithDateTimeColumn, forEachPieceOf, splitDateTimeColumns, writtenTimeText } from "./csv-date-time";
import { offsetText, parseInstant } from "./log-clock";
import { looseTimeText } from "./loose-times";
import { abbreviationOffset, zoneOffset } from "./zoned-times";

/** What a cell says of its zone: minutes east of UTC, or a place whose clock tells them. */
export type Zone = { fixed: number } | { place: string };

/** The clocks of a region by the letters all year round is written in ("ET", or "EST" where no row has "EDT"). */
const REGIONS: Record<string, string> = { ET: "America/New_York", CT: "America/Chicago", MT: "America/Denver", PT: "America/Los_Angeles", AKT: "America/Anchorage" };
const YEAR_ROUND: Record<string, [other: string, place: string]> = {
  EST: ["EDT", "America/New_York"], CST: ["CDT", "America/Chicago"], MST: ["MDT", "America/Denver"], PST: ["PDT", "America/Los_Angeles"],
  CET: ["CEST", "Europe/Berlin"], MEZ: ["MESZ", "Europe/Berlin"], EET: ["EEST", "Europe/Helsinki"], WET: ["WEST", "Europe/Lisbon"], AEST: ["AEDT", "Australia/Sydney"], NZST: ["NZDT", "Pacific/Auckland"],
};
/** As Windows and Rails name them, without "Standard Time" or "Time (US & Canada)". */
const NAMED: Record<string, string> = {
  eastern: "America/New_York", central: "America/Chicago", mountain: "America/Denver", pacific: "America/Los_Angeles", atlantic: "America/Halifax", alaskan: "America/Anchorage", alaska: "America/Anchorage", hawaiian: "Pacific/Honolulu", hawaii: "Pacific/Honolulu",
  "w. europe": "Europe/Berlin", "central europe": "Europe/Budapest", "romance": "Europe/Paris", "central european": "Europe/Warsaw", "e. europe": "Europe/Bucharest", fle: "Europe/Helsinki", gtb: "Europe/Athens", gmt: "Europe/London", greenwich: "Africa/Abidjan", turkey: "Europe/Istanbul", russian: "Europe/Moscow",
  india: "Asia/Kolkata", china: "Asia/Shanghai", tokyo: "Asia/Tokyo", korea: "Asia/Seoul", singapore: "Asia/Singapore", "se asia": "Asia/Bangkok", arabian: "Asia/Dubai", arab: "Asia/Riyadh", israel: "Asia/Jerusalem", "south africa": "Africa/Johannesburg", egypt: "Africa/Cairo",
  "aus eastern": "Australia/Sydney", "e. australia": "Australia/Brisbane", "w. australia": "Australia/Perth", "new zealand": "Pacific/Auckland", "e. south america": "America/Sao_Paulo", argentina: "America/Argentina/Buenos_Aires", "us mountain": "America/Phoenix", "canada central": "America/Regina", "sa pacific": "America/Bogota", "central (mexico)": "America/Mexico_City",
};
/** "Berlin", "New York": the last part of a zone's name. */
const cities = (() => { let known: Map<string, string> | null = null; return (name: string): string | undefined => {
  known ??= new Map((Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone").map((zone) => [zone.split("/").pop()!.replace(/_/g, " ").toLowerCase(), zone]) ?? []);
  return known.get(name);
}; })();

const zones = new Map<string, Zone | null>();
/** The zone a cell names: "Europe/Berlin", "+05:30", "UTC-3", "CEST", "Eastern Standard Time", "(UTC+01:00) Berlin"; null for any other text. */
export function zoneOf(value: string): Zone | null {
  const text = value.trim();
  let zone = zones.get(text);
  if (zone === undefined) {
    zone = readZone(text);
    if (zones.size < 5_000) zones.set(text, zone);
  }
  return zone;
}
function readZone(text: string): Zone | null {
  if (!text || text.length > 70) return null;
  const offset = /^(?:\(?(?:UTC|GMT|Z)\s*)?([+\-−–]?)(\d{1,2})(?:(?::?([0-5]\d)(?::00)?)|[.,](\d{1,2}))?\s*(?:h|hrs?|hours?)?\)?$/i.exec(text);
  if (offset) {
    const minutes = Number(offset[2]) * 60 + (offset[3] ? Number(offset[3]) : offset[4] ? Math.round(Number(`0.${offset[4]}`) * 60) : 0);
    return minutes <= 14 * 60 && minutes % 15 === 0 ? { fixed: offset[1] && offset[1] !== "+" ? -minutes : minutes } : null;
  }
  if (/^[A-Za-z]+(?:\/[A-Za-z_+\-\d]+){1,2}$/.test(text)) return zoneOffset(text, 0) === null ? null : { place: text };
  if (REGIONS[text.toUpperCase()]) return { place: REGIONS[text.toUpperCase()] };
  const letters = /^[A-Za-z]{1,5}$/.test(text) ? abbreviationOffset(text) : undefined;
  if (letters !== undefined) return { fixed: letters };
  const ahead = /^\((?:UTC|GMT)\s*([+\-−]\d{1,2}:?\d{2})?\)\s*(.+)$/i.exec(text), own = (ahead ? ahead[2] : text).toLowerCase();
  const named = own.replace(/\s*\((?:us|u\.s\.).*?\)$/, "").replace(/ (?:standard|daylight|summer)? ?time$/, "").trim(), place = NAMED[named] ?? own.split(/,\s*/).map((city) => cities(city.trim())).find(Boolean);
  if (place) return { place };
  return ahead?.[1] ? readZone(ahead[1]) : null;
}

const ZONE_NAME = /time ?_?-?zone|zeit ?_?-?zone|(?:^|[^a-z])tz(?:id|name|one)?(?:[^a-z]|$)|[a-z]TZ$|tzone|(?:utc|gmt)[ _-]?(?:offset|diff|versatz|shift)|(?:offset|versatz|diff)[ _-]?(?:from|to|zu)?[ _-]?(?:utc|gmt)|(?:^|[ _-])offset$|^(?:utc|gmt)(?:[ _]?[+±/-]+)?$|fuseau|zona horaria|huso|fuso|tijdzone|tidszon|strefa/i;
const BARE_NAME = /zone|utc|gmt|tz|fuseau|huso|fuso|strefa/i;
/** A person's own zone, which says nothing of the times unless the rows do. */
const PERSONAL = /customer|client|user|invitee|guest|visitor|kunde|contact|account|patient|member|browser|device|recipient|attendee|profile|default|preferred/i;
const IN_UTC = /(?:^|[^a-z])(?:utc|gmt|zulu)(?:[^a-z]|$)|[a-z](?:UTC|GMT)$/i, LOCAL = /(?:^|[^a-z])(?:local|lokal\w*|ortszeit|locale?|lokale|lcl|wall)(?:[^a-z]|$)|[a-z]Local(?:[A-Z]|$)|ortszeit/i;

const PLAIN = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)$/;
/** A time without a zone as the epoch ms of its fields read as UTC; NaN for any other text, a day alone too. */
export function wallOf(value: string, dayFirst: boolean): number {
  const text = value.trim(), plain = PLAIN.exec(text);
  const read = plain ? `${plain[1]}T${plain[2]}` : writtenTimeText(text) ?? excelSerialText(text) ?? (/\d[.:hH]\d\d/.test(text) ? looseTimeText(text, dayFirst) : null);
  // One with an offset, or in UTC, is told already.
  return !read || /(?:Z|[+-]\d\d:\d\d)$/.test(read) || !plain && !/\d[T: ]\d/.test(text) && !/^\d{5}\.\d/.test(text) ? NaN : parseInstant(read) ?? NaN;
}
const written = (wall: number, offset: number): string => { const iso = new Date(wall).toISOString(); return `${iso.slice(0, 19)}${wall % 1000 === 0 ? "" : iso.slice(19, 23)}${offsetText(offset)}`; };
const minutesOf = (zone: Zone, wall: number): number => "fixed" in zone ? zone.fixed : zoneOffset(zone.place, wall) ?? 0;

const words = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/\b(?:time|date|zone|timezone|tz|utc|gmt|offset|at|on|local|name|id|zeit|datum|zeitzone)\b/g, " ").split(/[^\p{L}\d]+/u).filter(Boolean);

export interface RowZones { /** The columns of times, each with the column of its zones. */ times: Array<{ at: number; zone: number }>; dayFirst: boolean }
/** The columns whose times are on the clock another column names, by the first rows; null for a table without. */
export function rowZones(names: readonly string[], rows: readonly (readonly string[])[]): RowZones | null {
  if (rows.length < 3) return null;
  const cells = names.map((_, at) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean));
  const zoned = names.flatMap((name, at) => {
    const values = cells[at];
    if (!ZONE_NAME.test(name.trim()) || values.length < rows.length * 0.5 || values.filter((value) => zoneOf(value) !== null).length < values.length * 0.98) return [];
    // "Offset 5" is a place in a queue as well.
    return !BARE_NAME.test(name) && values.every((value) => /^\d+$/.test(value)) ? [] : [at];
  });
  if (!zoned.length) return null;
  const timed = names.flatMap((name, at) => !zoned.includes(at) && !IN_UTC.test(name) && cells[at].length >= 3 && cells[at].some((value) => /\d[:.hT ]?\d\d/.test(value)) && cells[at].filter((value) => !Number.isNaN(wallOf(value, true)) || !Number.isNaN(wallOf(value, false))).length >= cells[at].length * 0.9
    // Days written with a midnight, as workbooks do, wait for the time of day beside them.
    && !cells[at].every((value) => /[T ]0?0:00(?::00(?:\.0+)?)?$/.test(value)) ? [at] : []);
  const shared = (time: number, zone: number) => { const of = words(names[zone]); return of.length ? words(names[time]).filter((word) => of.includes(word)).length : 0; };
  const times = timed.flatMap((at) => {
    const own = zoned.filter((zone) => shared(at, zone) > 0).sort((a, b) => shared(at, b) - shared(at, a))[0];
    if (own !== undefined) return [{ at, zone: own }];
    // One that names another column's times ("Departure time zone") is that column's.
    const free = zoned.filter((zone) => !timed.some((time) => shared(time, zone) > 0));
    const near = free.sort((a, b) => Number(PERSONAL.test(names[a])) - Number(PERSONAL.test(names[b])) || Math.abs(a - at) - Math.abs(b - at))[0];
    return near === undefined ? [] : [{ at, zone: near }];
  });
  return times.length ? { times, dayFirst: dayFirstDates(times.flatMap(({ at }) => cells[at])) } : null;
}

/** What the whole table says: the zones it has, and for how many rows after one of another zone each reading keeps the order. */
export class ZoneEvidence {
  readonly zones = new Set<string>();
  /** Rows after another that both readings put later, and earlier. */
  private up = 0; private down = 0;
  /** Rows after one of another zone, in the order of the rows (first) or against it, by the times as written alone and with their zones alone. */
  private readonly alone = { written: [0, 0], zoned: [0, 0] };
  private last: { wall: number; zone: Zone } | null = null;
  add(value: string, label: string, dayFirst: boolean): void {
    const zone = zoneOf(label), wall = wallOf(value, dayFirst);
    if (!zone || Number.isNaN(wall)) return;
    const { last } = this;
    if (this.zones.size < 500) this.zones.add(label.trim());
    this.last = { wall, zone };
    if (!last) return;
    const plain = Math.sign(wall - last.wall), real = Math.sign(wall - minutesOf(zone, wall) * 60_000 - last.wall + minutesOf(last.zone, last.wall) * 60_000);
    if (plain === real) { if (plain > 0) this.up++; else if (plain < 0) this.down++; return; }
    if (!plain || !real) return;
    this.alone.written[plain > 0 ? 0 : 1]++;
    this.alone.zoned[real > 0 ? 0 : 1]++;
  }
  /** "zoned" or "written" where the order of the rows says which reading is the right one. */
  verdict(): "zoned" | "written" | null {
    // The latest rows can come first.
    const way = this.down > this.up ? 1 : 0, zoned = this.alone.zoned[way], plain = this.alone.written[way];
    return zoned >= 5 && zoned > 3 * plain ? "zoned" : plain >= 5 && plain > 3 * zoned ? "written" : null;
  }
}

/** Offsets of one place alone tell no more than the times do. */
const several = (labels: ReadonlySet<string>): boolean => new Set([...labels].map((label) => JSON.stringify(zoneOf(label)))).size > 1;

export interface Told { /** The columns of times, each with the column of its zones. */ times: Array<{ time: string; zone: string }>; dayFirst: boolean; applied: boolean; /** Why not: the rows are in order without the zones, the zones are a person's, or it was asked for. */ why?: "order" | "person" | "asked"; example: [string, string, string] | null; labels: ReadonlySet<string> }
const read = new WeakMap<File, Told>();
export function keepRowZones(from: File, to: File): void { const found = read.get(from); if (found && !read.has(to)) read.set(to, found); }
/** Round LM-C161: kept with a log for a reload and in a saved analysis, so that its times can still be read the other way. */
export type KeptZones = Omit<Told, "labels"> & { labels: readonly string[] };
export const keptZones = (file: File): { zones?: KeptZones } => { const found = read.get(file); return found ? { zones: { ...found, labels: [...found.labels] } } : {}; };
export function rememberZones(file: File, { labels, ...told }: KeptZones): void { read.set(file, { ...told, labels: new Set(labels) }); }
/** Those written in a saved analysis; undefined for anything else. */
export function readKeptZones(value: unknown): KeptZones | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { times, dayFirst, applied, why, example, labels } = value as Record<string, unknown>, texts = (list: unknown): list is string[] => Array.isArray(list) && list.every((item) => typeof item === "string");
  if (!Array.isArray(times) || !times.length || !times.every((one) => typeof one?.time === "string" && typeof one?.zone === "string") || !texts(labels)) return undefined;
  return { times: times.map(({ time, zone }) => ({ time, zone })), dayFirst: dayFirst === true, applied: applied === true, ...(why === "order" || why === "person" || why === "asked" ? { why } : {}), example: texts(example) && example.length === 3 ? example as unknown as [string, string, string] : null, labels };
}
/** How the times of a table with a column of zones were read, or undefined. */
export const rowZonesOf = (file: File | null | undefined): Told | undefined => file ? read.get(file) : undefined;

/** A time as written on the clock of the zone beside it, with its offset; null where either is something else. */
function converter({ dayFirst, labels }: Pick<Told, "dayFirst" | "labels">): (value: string, label: string) => string | null {
  // "EST" in every row of a year is the clock of New York, not five hours from UTC in July as well.
  const shown = new Set([...labels].map((label) => label.toUpperCase()));
  return (value, label) => {
    const round = YEAR_ROUND[label.trim().toUpperCase()], zone = round && !shown.has(round[0]) ? { place: round[1] } : zoneOf(label), wall = zone ? wallOf(value, dayFirst) : NaN;
    return zone && !Number.isNaN(wall) ? written(wall, minutesOf(zone, wall)) : null;
  };
}
/** The table with the times of these columns written by `write`, which is given a time and its row's zone. */
const rewritten = (table: File, delimiter: string, pairs: ReadonlyArray<{ at: number; zone: number }>, write: (value: string, label: string) => string | null): Promise<File> => {
  const asked = [...new Set(pairs.flatMap(({ at, zone }) => [at, zone]))].sort((a, b) => a - b), places = pairs.map(({ at, zone }) => ({ at: asked.indexOf(at), zone: asked.indexOf(zone) }));
  return fileRewrittenInPieces(table, (text) => {
    const own = new CellRows(text, delimiter, asked);
    while (own.next()) {
      const next: Array<string | null> = asked.map(() => null);
      if (own.index) for (const { at, zone } of places) next[at] = write(own.cell(at) ?? "", own.cell(zone) ?? "");
      if (next.some((cell) => cell !== null)) own.replace(next); else own.keep();
    }
    return own.written();
  });
};

const WITH_OFFSET = /^\d{4}-\d\d-\d\dT[\d:.]+[+-]\d\d:\d\d$/, AS_WRITTEN = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
/** An opened table read the other way: its times without their zones, or with them. */
export async function fileWithRowZonesTurned(file: File, delimiter: string): Promise<File> {
  const told = read.get(file);
  if (!told) return file;
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()) ?? "", delimiter).map((name) => name.trim());
  const pairs = told.times.map(({ time, zone }) => ({ at: names.indexOf(time), zone: names.indexOf(zone) })).filter(({ at, zone }) => at >= 0 && zone >= 0);
  if (!pairs.length) return file;
  const convert = converter(told), result = await rewritten(file, delimiter, pairs, told.applied
    // In UTC, as times without a zone are read: so the file, opened again after a reload, is not asked about its zones once more.
    ? (value) => WITH_OFFSET.test(value) ? `${value.slice(0, -6)}Z` : null : (value, label) => AS_WRITTEN.test(value) ? convert(value.slice(0, -1), label) : convert(value, label));
  read.set(result, { ...told, applied: !told.applied, why: told.applied ? "asked" : undefined });
  return result;
}

/** The table with its times on the clock of each row's zone, or null for one that has no such column, or needs none. */
export async function fileWithRowZones(file: File, sample: string, truncated: boolean): Promise<File | null> {
  if (read.has(file)) return null;
  const header = csvHeaderLine(sample);
  if (!header || !csvHeaderNames(header, delimiterForHeader(file.name, header, []) ?? ",").some((name) => ZONE_NAME.test(name.trim()))) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  let table = file, names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter)), found = rowZones(names, rows);
  // A day and a time of day in two columns are one time first.
  const split = found ? null : splitDateTimeColumns(names, rows), zoneAt = names.findIndex((name) => ZONE_NAME.test(name.trim()));
  if (split && zoneAt >= 0 && rows.filter((row) => zoneOf(row[zoneAt] ?? "") !== null).length >= rows.length * 0.5) {
    table = await fileWithDateTimeColumn(file, delimiter, split);
    const start = await table.slice(0, 1 << 16).text();
    names = csvHeaderNames(csvHeaderLine(start) ?? "", delimiter);
    rows = csvDataRows(start, table.size > 1 << 16, 400).map((row) => csvHeaderNames(row, delimiter));
    found = rowZones(names, rows);
  }
  if (!found) return null;
  const { times } = found, asked = [...new Set(times.flatMap(({ at, zone }) => [at, zone]))].sort((a, b) => a - b), place = (at: number) => asked.indexOf(at);
  const pairs = times.map(({ at, zone }) => ({ at: place(at), zone: place(zone), evidence: new ZoneEvidence() }));
  // Which number is the day may show only far down.
  let { dayFirst } = found, sure = dayFirst;
  await forEachPieceOf(table, (text) => {
    const own = new CellRows(text, delimiter, asked), numbers: string[] = [], held: Array<Array<string | undefined>> = [];
    while (own.next()) if (own.index) held.push(asked.map((_, at) => own.cell(at)));
    if (!sure) { for (const cells of held) for (const { at } of pairs) if (cells[at]) numbers.push(cells[at]!); sure = dayFirst = dayFirstDates(numbers); }
    for (const cells of held) for (const { at, zone, evidence } of pairs) evidence.add(cells[at] ?? "", cells[zone] ?? "", dayFirst);
  });
  const zonesFound = new Set(pairs.flatMap(({ evidence }) => [...evidence.zones]));
  if (!several(zonesFound)) return null;
  const verdict = pairs.map(({ evidence }) => evidence.verdict()).find(Boolean) ?? null, main = times[0], personal = PERSONAL.test(names[main.zone]);
  const applied = verdict === "zoned" || times.some(({ at }) => LOCAL.test(names[at])) || verdict === null && !personal;
  const convert = converter({ dayFirst, labels: zonesFound });
  // One that is not in UTC shows more.
  const example = rows.map((row): [string, string, string] | null => { const value = (row[main.at] ?? "").trim(), label = (row[main.zone] ?? "").trim(), as = convert(value, label); return as === null || /(?:\+00:00|Z)$/.test(as) ? null : [value, label, as]; }).find((one) => one !== null) ?? null;
  const told: Told = { times: times.map(({ at, zone }) => ({ time: names[at].trim(), zone: names[zone].trim() })), dayFirst, applied, ...(applied ? {} : { why: verdict === "written" ? "order" : "person" }), example, labels: zonesFound };
  if (!applied) { read.set(file, told); return null; }
  const result = await rewritten(table, delimiter, times, convert);
  read.set(result, told);
  return result;
}

/** What is said of a table with a column of zones, or null. */
export function rowZonesText(file: File | null | undefined): string | null {
  const found = rowZonesOf(file);
  if (!found) return null;
  const { times, applied, why, example } = found, list = (names: readonly string[]) => names.map((name) => `“${name}”`).join(", ").replace(/, ([^,]*)$/, " and $1");
  const shown = list(times.slice(0, 3).map(({ time }) => time)), zone = list([...new Set(times.map((time) => time.zone))].slice(0, 3));
  if (applied) return `The times in ${shown} are read on the clock of the time zone each row names in ${zone}${example ? `: “${example[0]}” with “${example[1]}” is ${example[0].includes(example[2].slice(11, 16)) ? "" : `${example[2].slice(0, 16).replace("T", " ")}, `}UTC${example[2].slice(-6)}` : ""}. So a wait between two places is as long as it was.`;
  return `The times in ${shown} are read as written, all on one clock, though ${zone} names several time zones${why === "order" ? ": the rows are in order only so" : why === "person" ? ": it seems to be a person's own zone" : ""}.`;
}
