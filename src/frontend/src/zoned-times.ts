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

/** The offset (minutes) of an IANA zone at a wall-clock time (epoch ms of those fields read as UTC); null for an unknown zone. */
function zoneOffset(zone: string, wall: number): number | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch { return null; }
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    return Math.round((shown - Math.floor(instant / 1000) * 1000) / 60_000);
  };
  // The offset in force at the instant the wall time names (twice: DST edges).
  let offset = offsetAt(wall);
  offset = offsetAt(wall - offset * 60_000);
  return offset;
}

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
