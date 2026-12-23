// Round LM-C121: what people tell each other, and write down day by day.
//
//   [03.03.25, 08:15:10] Ann: O-12 received        Monday, 3 March 2025
//   [03.03.25, 09:40:02] Bob: thanks!              08:15 O-12 received (Ann)
//   03/03/2025, 08:15 - Ann: O-12 received         09:40 O-14 packed (Bob)
//
// A small team's log is often its group chat, exported as a text, or a
// journal with the day over the lines written on it. The first of these was
// cut into columns at its commas, and neither opened. Each line here is its
// time, who wrote it and what it says; program-log.ts finds the order it is
// about and the step, as it does for lines that begin with their day.
import { looksLikeDateOnly } from "./csv-date-time";
import { looseTimeText } from "./loose-times";
import { dayFirstColumn, parseStartTime } from "./step-durations";

export interface NotedLine { /** "2025-03-03T08:15:00". */ time: string; who: string; text: string; /** Round LM-C123: when an appointment ends, and what a mail or an appointment says beside its title. */ end?: string; more?: string }
type Reader = (line: string) => NotedLine | null;

const two = (value: number) => String(value).padStart(2, "0");
/** A day as people write it, "2025-03-03"; null for any other text. */
export function dayText(day: string, dayFirst: boolean): string | null {
  const whole = day.replace(/^(\d{1,2}[./-]\d{1,2}[./-])(\d\d)$/, (_, before: string, year: string) => `${before}20${year}`), at = new Date(parseStartTime(`${whole} 00:00:00`, dayFirst));
  return Number.isNaN(at.getTime()) ? null : `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
}
export function clockText(hour: string, minute: string, second = "00", half = ""): string | null {
  const at = half ? Number(hour) % 12 + (/^p/i.test(half) ? 12 : 0) : Number(hour);
  return at > 23 || Number(minute) > 59 ? null : `${two(at)}:${minute}:${second}`;
}

/** Marks a phone writes around names and media, which nobody sees. */
export const UNSEEN = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const SPACES = /[\u00a0\u2007\u2009\u202f]/g;
/** WhatsApp's lines on an iPhone ("[03.03.25, 08:15:10] Ann: …") and on Android ("03/03/2025, 08:15 - Ann: …"), Signal's and Telegram's copies of them. */
const SAID = /^\[?(\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d\d)|\d{4}-\d\d-\d\d),? (?:um )?(\d{1,2})[:.](\d\d)(?:[:.](\d\d))?(?: ?([ap])\.? ?m\b\.?)?(?:\] ?| [-–] )(?:([^:]{1,60}?): )?(.*)$/i;

/** What a program writes there ("2025-03-03 08:15:10 - INFO: …"), whose lines program-log.ts reads. */
const LEVEL = /^(?:trace|debug|info(?:rmation)?|notice|warn(?:ing)?|err(?:or)?|fatal|severe|critical|crit)$/i;

/** The reader of a chat's lines, or null for a text that is none. */
function chatReader(lines: readonly string[]): Reader | null {
  const plain = (line: string) => line.replace(UNSEEN, "").replace(SPACES, " ").trim(), said = lines.map((line) => SAID.exec(plain(line))).filter((match) => match !== null);
  // A message of several lines goes on without a time; whoever wrote the others comes back.
  const writers = new Set(said.flatMap((match) => match[6] ?? [])), written = said.filter((match) => match[6]).length;
  if (said.length < Math.max(3, lines.length * 0.4) || written < said.length * 0.6 || writers.size > Math.max(3, written * 0.5) || [...writers].some((name) => LEVEL.test(name.trim()))) return null;
  const dayFirst = dayFirstColumn(said.map((match) => match[1]));
  return (line) => {
    const match = SAID.exec(plain(line)), day = match && dayText(match[1], dayFirst), clock = match && clockText(match[2], match[3], match[4], match[5]);
    return day && clock ? { time: `${day}T${clock}`, who: match[6]?.trim() ?? "", text: match[7] } : null;
  };
}

const CLOCK_FIRST = /^[\s*•–-]{0,4}(\d{1,2})[:.]([0-5]\d)(?::([0-5]\d))?(?:\s?(?:uhr|h)\b|\s?([ap])\.?m\b\.?)?[\s:,;–-]+(?=\S)(.*)$/i;
/** Whoever did it, in brackets or behind a dash at a line's end. */
export const SIGNED = /^(.*\S)\s*(?:[([](\p{Lu}[\p{L}.' -]{1,30})[)\]]|\s[–-]\s(\p{Lu}[\p{L}.']{1,20}(?: \p{Lu}[\p{L}.']+)?))\s*$/u;
/** A line that is nothing but a day: "Monday, 3 March 2025", "## 2025-03-03", "Mo 03.03.25:", "3. März 2025". */
function headingDay(line: string): string | null {
  const text = line.replace(/^[\s#*=–-]+|[\s#*=:–-]+$/g, "").replace(/^\p{L}{2,12}\.?,?\s+(?=\d)/u, "");
  if (text.length < 6 || text.length > 40 || !/\d/.test(text) || /\d:\d\d/.test(text)) return null;
  return looksLikeDateOnly(text) || /^\d{1,2}[./-]\d{1,2}[./-]\d\d$/.test(text) || /\p{L}/u.test(text) && /\d{4}$|^\d{4}/.test(text) && looseTimeText(text, true) ? text : null;
}

/** The reader of a journal with a day over its lines, or null for a text that is none. */
function journalReader(lines: readonly string[]): Reader | null {
  const heads = lines.flatMap((line) => headingDay(line) ?? []), rest = lines.length - heads.length, first = lines.findIndex((line) => headingDay(line) !== null);
  // The lines under a day begin with their time, or none does.
  const clocked = lines.filter((line) => CLOCK_FIRST.test(line)).length;
  if (heads.length < 3 || new Set(heads).size < heads.length * 0.9 || first > 5 || rest < heads.length * 0.5 || clocked < rest * 0.6 && clocked > rest * 0.1) return null;
  const dayFirst = dayFirstColumn(heads);
  let day: string | null = null;
  return (line) => {
    const head = headingDay(line);
    if (head !== null) { day = looseTimeText(head, dayFirst)?.slice(0, 10) ?? dayText(head, dayFirst); return null; }
    const match = clocked ? CLOCK_FIRST.exec(line) : null, clock = match ? clockText(match[1], match[2], match[3], match[4]) : clocked ? null : "00:00:00";
    if (day === null || clock === null) return null;
    const text = match ? match[5] : line.replace(/^[\s*•–-]+/, ""), signed = SIGNED.exec(text);
    return { time: `${day}T${clock}`, who: signed?.[2] ?? signed?.[3] ?? "", text: signed ? signed[1] : text };
  };
}

export interface NotedText { kind: "chat" | "journal" | "mailbox" | "calendar"; read: Reader }
/** What a text's lines are: a chat's, a journal's, or null for any others. The reader of a journal is given every line in order. */
export function notedText(lines: readonly string[]): NotedText | null {
  const chat = chatReader(lines), journal = chat ? null : journalReader(lines);
  return chat ? { kind: "chat", read: chat } : journal && { kind: "journal", read: journal };
}
