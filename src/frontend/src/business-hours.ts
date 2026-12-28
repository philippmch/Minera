// Round LM-C8: business hours in words. The miners' business-hour schedules
// were typed as weekly seconds ("25200-61200,111600-147600"), which nobody
// can write or read without a calculator, so the option was effectively the
// default (Monday to Friday, 07:00 to 17:00) or nothing. A schedule can now
// be written as it is said ("Mon-Fri 09:00-17:00", "Mo-Fr 8-12, 13-17; Sa
// 10-14", "weekdays 8:30-17:30"); the weekly seconds still work, and the
// field says which hours it read.

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_SECONDS = 86400;
const WEEK_SECONDS = 7 * DAY_SECONDS;

// English and German day names and their common short forms; index 0 is Monday.
const DAY_WORDS: ReadonlyArray<readonly string[]> = [
  ["mon", "monday", "mo", "montag"],
  ["tue", "tues", "tuesday", "tu", "di", "dienstag"],
  ["wed", "wednesday", "we", "mi", "mittwoch"],
  ["thu", "thur", "thurs", "thursday", "th", "do", "donnerstag"],
  ["fri", "friday", "fr", "freitag"],
  ["sat", "saturday", "sa", "samstag", "sonnabend"],
  ["sun", "sunday", "su", "so", "sonntag"],
];

function dayIndex(word: string): number | null {
  const lower = word.toLowerCase().replace(/\.$/, "");
  const index = DAY_WORDS.findIndex(words => words.includes(lower));
  return index < 0 ? null : index;
}

/** Days named by words and ranges ("Mon-Fri", "Sa", "Mon, Wed", "weekdays", "daily"), Monday first; null when not days. */
function daysOf(text: string): number[] | null {
  const lower = text.trim().toLowerCase().replace(/\s*(?:-|–|\bto\b|\bbis\b)\s*/g, "-");
  const days: number[] = [];
  for (const part of lower.split(/\s*[,/&+\s]\s*|\s+and\s+|\s+und\s+/).filter(word => word && word !== "and" && word !== "und")) {
    if (/^(?:weekdays?|workdays?|werktags|working-?days?)$/.test(part)) { days.push(0, 1, 2, 3, 4); continue; }
    if (/^(?:daily|everyday|all-?week|täglich|taeglich)$/.test(part)) { days.push(0, 1, 2, 3, 4, 5, 6); continue; }
    if (/^(?:weekends?|wochenende)$/.test(part)) { days.push(5, 6); continue; }
    const range = /^([a-zäö.]+)-([a-zäö.]+)$/.exec(part);
    if (range) {
      const from = dayIndex(range[1]), to = dayIndex(range[2]);
      if (from === null || to === null) return null;
      for (let day = from; ; day = (day + 1) % 7) { days.push(day); if (day === to) break; }
      continue;
    }
    const day = dayIndex(part);
    if (day === null) return null;
    days.push(day);
  }
  return days.length ? [...new Set(days)] : null;
}

/** Seconds into the day of "9", "09:30", "9.30", "17:00", "24:00", "9am", "5:30 pm"; null when not a time. */
function timeOf(text: string): number | null {
  const match = /^(\d{1,2})(?:[:.](\d\d))?\s*(am|pm|h|uhr)?$/i.exec(text.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] === undefined ? 0 : Number(match[2]), half = match[3]?.toLowerCase();
  if (half === "am" || half === "pm") {
    if (hours < 1 || hours > 12) return null;
    hours = hours % 12 + (half === "pm" ? 12 : 0);
  }
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes > 0)) return null;
  return hours * 3600 + minutes * 60;
}

/** A weekly schedule: [start, end) seconds from Monday 00:00, sorted, merged. */
export type WeeklySlots = Array<[number, number]>;

function merged(slots: WeeklySlots): WeeklySlots {
  const sorted = [...slots].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: WeeklySlots = [];
  for (const slot of sorted) {
    const last = out[out.length - 1];
    if (last && slot[0] <= last[1]) last[1] = Math.max(last[1], slot[1]);
    else out.push([slot[0], slot[1]]);
  }
  return out;
}

/** Whether the text is the weekly seconds the backend takes ("25200-61200,111600-147600" or "none"). */
export const isWeeklySeconds = (text: string): boolean =>
  /^\s*none\s*$/i.test(text) ||
  // Pairs of numbers, one of them past 24 (so "9-17" reads as hours).
  /^\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?)*\s*$/.test(text) && (text.match(/\d+(?:\.\d+)?/g) ?? []).some(number => Number(number) > 24);

/**
 * The weekly slots of a schedule written in words: groups of days and their
 * hours, separated by ";" or by a new day name ("Mon-Fri 9-17, Sat 10-14");
 * hours without days take the days before them ("Mo-Fr 8-12, 13-17"), and the
 * first group without days means Monday to Friday. Hours past midnight
 * ("22:00-06:00") run into the next day, Sunday's into Monday. An error when
 * a part is neither days nor hours.
 */
export function parseBusinessHours(text: string): {slots: WeeklySlots} | {error: string} {
  const source = text.trim();
  if (!source) return {error: "Write the hours, like “Mon-Fri 09:00-17:00”."};
  if (isWeeklySeconds(source)) {
    if (/^none$/i.test(source)) return {slots: []};
    const slots: WeeklySlots = [];
    for (const pair of source.split(",")) {
      const [start, end] = pair.split("-").map(Number);
      if (!(start >= 0 && start < end && end <= WEEK_SECONDS)) return {error: `“${pair.trim()}” is not a stretch of one week (0 to 604800 seconds from Monday 00:00).`};
      slots.push([start, end]);
    }
    return {slots: merged(slots)};
  }
  const slots: WeeklySlots = [];
  let days: number[] | null = null, at = 0;
  // Ranges of hours; the text before each names its days ("Mon-Fri 9-17, Sat: 10-14"), or is only a separator.
  const time = String.raw`\d{1,2}(?:[:.]\d\d)?\s*(?:am|pm|h|uhr)?`;
  const ranges = new RegExp(String.raw`(${time})\s*(?:-|–|\bto\b|\bbis\b)\s*(${time})(?![\d:.])`, "gi");
  for (const range of source.matchAll(ranges)) {
    const lead = source.slice(at, range.index).replace(/^[\s,;:]+|[\s,;:]+$/g, "").replace(/^(?:and|und)\s+/i, "");
    at = range.index + range[0].length;
    if (lead) {
      const named = daysOf(lead.replace(/\s*:$/, ""));
      if (!named) return {error: `“${lead}” is not a day or a range of days, like “Mon-Fri”.`};
      days = named;
    } else if (!days) days = [0, 1, 2, 3, 4];
    const start = timeOf(range[1]), end = timeOf(range[2]);
    if (start === null || end === null) return {error: `“${range[0]}” is not a range of hours, like “09:00-17:00”.`};
    if (start === end) return {error: `“${range[0]}” starts and ends at the same time.`};
    for (const day of days) {
      const from = day * DAY_SECONDS + start;
      const to = day * DAY_SECONDS + (end > start ? end : end + DAY_SECONDS);
      if (to <= WEEK_SECONDS) slots.push([from, to]);
      else { slots.push([from, WEEK_SECONDS]); slots.push([0, to - WEEK_SECONDS]); }
    }
  }
  const rest = source.slice(at).replace(/^[\s,;:]+|[\s,;:]+$/g, "");
  if (rest || !days) return {error: rest ? `“${rest}” has no hours; write them after the days, like “Sat 10:00-14:00”.` : `“${source}” has no hours, like “Mon-Fri 09:00-17:00”.`};
  return {slots: merged(slots)};
}

/** The weekly seconds the backend takes ("25200-61200,111600-147600"; "none" for no hours). */
export const weeklySecondsText = (slots: WeeklySlots): string =>
  slots.length ? slots.map(([start, end]) => `${start}-${end}`).join(",") : "none";

const clock = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600), minutes = Math.round((seconds % 3600) / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};

/**
 * The schedule in words: "Mon–Fri 09:00–17:00", "Mon–Fri 08:00–12:00 and
 * 13:00–17:00, Sat 10:00–14:00", with the hours a week ("40 h a week").
 */
export function businessHoursText(slots: WeeklySlots): string {
  if (!slots.length) return "no business hours (every duration is 0)";
  // Each day's hours, a slot over midnight split at it.
  const perDay: string[][] = Array.from({length: 7}, () => []);
  for (const [start, end] of slots) {
    for (let from = start; from < end;) {
      const day = Math.floor(from / DAY_SECONDS), dayEnd = (day + 1) * DAY_SECONDS, to = Math.min(end, dayEnd);
      perDay[day].push(`${clock(from - day * DAY_SECONDS)}–${clock(to - day * DAY_SECONDS)}`);
      from = to;
    }
  }
  const groups: string[] = [];
  for (let day = 0; day < 7;) {
    const hours = perDay[day].join(" and ");
    let last = day;
    while (last + 1 < 7 && perDay[last + 1].join(" and ") === hours) last += 1;
    if (hours) groups.push(`${last === day ? DAY_NAMES[day] : last === day + 1 ? `${DAY_NAMES[day]}, ${DAY_NAMES[last]}` : `${DAY_NAMES[day]}–${DAY_NAMES[last]}`} ${hours}`);
    day = last + 1;
  }
  const total = slots.reduce((sum, [start, end]) => sum + end - start, 0) / 3600;
  return `${groups.join("; ")} (${Number.isInteger(total) ? total : total.toFixed(1)} h a week)`;
}

/** The default schedule of the miners (pm4py's): Monday to Friday, 07:00 to 17:00. */
export const DEFAULT_BUSINESS_HOURS: WeeklySlots = [0, 1, 2, 3, 4].map(day => [day * DAY_SECONDS + 7 * 3600, day * DAY_SECONDS + 17 * 3600]);

/**
 * What a schedule field holds, for the field's note and for the request: the
 * weekly seconds to send (undefined for the default), the hours in words, or
 * the error. An empty field is the default.
 */
export function businessHoursField(text: string): {wire?: string; words: string; error?: string} {
  if (!text.trim()) return {words: `${businessHoursText(DEFAULT_BUSINESS_HOURS)}, the default`};
  const parsed = parseBusinessHours(text);
  if ("error" in parsed) return {words: "", error: parsed.error};
  return {wire: isWeeklySeconds(text) ? text.trim() : weeklySecondsText(parsed.slots), words: businessHoursText(parsed.slots)};
}

/**
 * Seconds of working time between two instants (epoch ms), each read on the
 * log's own clock (`offsetAt` gives the minutes east of UTC at an instant,
 * so a +01:00/+02:00 log works 09:00 to 17:00 in winter and in summer): the
 * weekly schedule's seconds between their places in their weeks, as the
 * miners' business hours count them. Round LM-C128: without those of `daysOff`
 * ("2025-12-25", in order), as the filters count them.
 */
export function workingSeconds(slots: WeeklySlots, offsetAt: (time: number) => number = () => 0, daysOff: readonly string[] = []): (start: number, end: number) => number {
  const weekly = slots.reduce((sum, [from, to]) => sum + to - from, 0);
  const counted = (offset: number) => slots.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, offset) - from), 0);
  // Round PA: what was worked up to each minute of the week, and whether the minute is: a million events ask for some ten million times, and each went through all days' hours.
  const byMinute = slots.every(([from, to]) => from % 60 === 0 && to % 60 === 0 && from >= 0 && to <= WEEK_SECONDS), minutes = WEEK_SECONDS / 60;
  const upTo = byMinute ? Float64Array.from({ length: minutes + 1 }, (_, minute) => counted(minute * 60)) : null;
  const prefix = (offset: number) => {
    if (!upTo || !(offset >= 0 && offset < WEEK_SECONDS)) return counted(offset);
    const minute = Math.floor(offset / 60), before = upTo[minute];
    return before + (upTo[minute + 1] - before) / 60 * (offset - minute * 60);
  };
  // 1970-01-01 was a Thursday: three days on, weeks start on Monday.
  const wall = (time: number, offset: number) => (time + offset * 60000) / 1000 + 3 * DAY_SECONDS;
  // The days off, their midnights counted from that Monday, and the hours of all of them up to each.
  const midnights = Float64Array.from(daysOff, (day) => Date.parse(day) / 1000 + 3 * DAY_SECONDS), lost = new Float64Array(midnights.length + 1);
  const within = (index: number, until: number) => { const from = midnights[index] % WEEK_SECONDS; return prefix(from + Math.min(DAY_SECONDS, until - midnights[index])) - prefix(from); };
  midnights.forEach((_, index) => { lost[index + 1] = lost[index] + within(index, Infinity); });
  const lostUntil = (at: number) => {
    let low = 0, high = midnights.length;
    while (low < high) { const mid = (low + high) >> 1; if (midnights[mid] < at) low = mid + 1; else high = mid; }
    return low ? lost[low - 1] + within(low - 1, at) : 0;
  };
  return (start, end) => {
    if (!(end > start) || !slots.length) return 0;
    // Round LM-C160: from one place to another it is counted on the clock of the first: ten minutes from Berlin to Denver end before they began.
    const here = offsetAt(start), there = offsetAt(end), from = wall(start, here), to = wall(end, Math.abs(there - here) > 60 ? here : there), startWeek = Math.floor(from / WEEK_SECONDS), endWeek = Math.floor(to / WEEK_SECONDS);
    const worked = weekly * (endWeek - startWeek) + prefix(to - endWeek * WEEK_SECONDS) - prefix(from - startWeek * WEEK_SECONDS);
    return Math.max(0, midnights.length ? worked - lostUntil(to) + lostUntil(from) : worked);
  };
}
