// Round LM-C4: times written with a zone name instead of an offset
// ("2024-01-15 10:00:00 CET", "...CEST", Java's "Mon Jan 15 10:00:00 CET
// 2024", "2024-01-15 10:00:00 Europe/Berlin") are text to the backend (as to
// pandas) and to the browser, so such a log opened without durations and
// without the "read the times as dates" offer. The common abbreviations and
// IANA zone names are read here, and the offer re-opens the log with each
// time written with its offset.
import { offsetText, parseInstant } from "./log-clock";

/** Minutes east of UTC of common zone abbreviations (CST/IST/BST name several zones: their most common use). */
const ABBREVIATIONS: Record<string, number> = {
  UTC: 0, UT: 0, GMT: 0, Z: 0, WET: 0, WEZ: 0, WEST: 60, WESZ: 60, BST: 60,
  CET: 60, MEZ: 60, CEST: 120, MESZ: 120, EET: 120, OEZ: 120, EEST: 180, OESZ: 180, MSK: 180,
  IST: 330, SGT: 480, HKT: 480, AWST: 480, JST: 540, KST: 540, ACST: 570, ACDT: 630, AEST: 600, AEDT: 660,
  NZST: 720, NZDT: 780, HST: -600, AKST: -540, AKDT: -480, PST: -480, PDT: -420, MST: -420, MDT: -360,
  CST: -360, CDT: -300, EST: -300, EDT: -240, AST: -240, ADT: -180, NST: -210, NDT: -150, BRT: -180, ART: -180,
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatOf(zone: string): Intl.DateTimeFormat | null {
  let format = formats.get(zone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch { format = null; }
    if (formats.size < 1000) formats.set(zone, format);
  }
  return format;
}
const QUARTER = 900_000;
const quarters = new Map<string, Map<number, number>>();
/** The offset (minutes) of an IANA zone at a wall-clock time (epoch ms of those fields read as UTC); null for an unknown zone. */
export function zoneOffset(zone: string, wall: number): number | null {
  // Round LM-C160: clocks change at a quarter of an hour, so a column of a million times asks for each only once.
  const quarter = Math.floor(wall / QUARTER);
  let known = quarters.get(zone);
  if (!known) quarters.set(zone, known = new Map());
  let offset = known.get(quarter);
  if (offset !== undefined) return offset;
  const format = formatOf(zone);
  if (!format) return null;
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    return Math.round((shown - Math.floor(instant / 1000) * 1000) / 60_000);
  };
  // The offset in force at the instant the wall time names (twice: DST edges).
  offset = offsetAt(quarter * QUARTER);
  offset = offsetAt(quarter * QUARTER - offset * 60_000);
  if (known.size > 200_000) known.clear();
  known.set(quarter, offset);
  return offset;
}
/** The offset an abbreviation stands for ("CEST"), undefined for another word. */
export const abbreviationOffset = (name: string): number | undefined => ABBREVIATIONS[name.toUpperCase()];

/**
 * The time with its offset ("2024-01-15T10:00:00+01:00") when the text names
 * its zone by abbreviation or IANA name; null for any other text.
 */
export function zonedTimeText(text: string): string | null {
  const trimmed = text.trim();
  let wallText: string, zone: string;
  const java = /^[A-Za-z]{3},? ([A-Za-z]{3}) (\d{1,2}) (\d\d:\d\d(?::\d\d(?:\.\d+)?)?) ([A-Za-z]{2,5}) (\d{4})$/.exec(trimmed);
  if (java) {
    const month = MONTHS.indexOf(java[1].toLowerCase());
    if (month < 0) return null;
    wallText = `${java[5]}-${String(month + 1).padStart(2, "0")}-${java[2].padStart(2, "0")}T${java[3]}`;
    zone = java[4];
  } else {
    const match = /^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)\s*\(?([A-Za-z]{2,5}|[A-Za-z]+\/[A-Za-z_+\-/]+)\)?$/.exec(trimmed);
    if (!match) return null;
    wallText = match[1].replace(" ", "T");
    zone = match[2];
  }
  const wall = parseInstant(wallText);
  if (wall === null) return null;
  const offset = zone.includes("/") ? zoneOffset(zone, wall) : ABBREVIATIONS[zone.toUpperCase()];
  if (offset === null || offset === undefined) return null;
  const iso = new Date(wall).toISOString();
  const fraction = wall % 1000 === 0 ? "" : iso.slice(19, 23);
  return `${iso.slice(0, 19)}${fraction}${offsetText(offset)}`;
}

/** A distance from UTC, as tables write it beside a local time. */
const UTC_OFFSET = /^(?:(?:UTC|GMT)? ?[+\-\u2212]\d{1,2}(?::?\d{2})?|00:?00|UTC|GMT|Z)$/i;
/** Round LM-C160: whether a column's values are such distances: "+02:00" in place of "+01:00" is summer in Berlin, not another kind of case. */
export const onlyOffsets = (values: readonly string[]): boolean => values.length > 1 && values.every((value) => UTC_OFFSET.test(value.trim())) && values.some((value) => /:|utc|gmt|^[+-]0\d{3}$/i.test(value.trim()));
