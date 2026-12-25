// Round NT: times written alike as one form and a number each.
//
// The times of nearly every log are all written in one way ("2025-01-06 08:00:00", "2025-01-06T08:00:00.120+01:00"). Such
// a text says no more than its number of milliseconds and the form, and is made again from the two when it is asked for.
import { plainInstant, timestampOffset } from "./log-clock";

export interface TimeForm {
  length: number;
  /** What stands between the day and the hour. */
  between: number;
  /** The digits of the second's part, up to three. */
  digits: number;
  /** What follows the time ("Z", "+01:00"), where it starts, and the offset it names (ms). */
  tail: string;
  tailAt: number;
  offset: number;
}

const SECONDS_END = 19;

/** How a time is written; null where its text cannot be made from its number again. */
export function formOfTime(text: string): TimeForm | null {
  if (Number.isNaN(plainInstant(text))) return null;
  let tailAt = SECONDS_END;
  if (text.charCodeAt(tailAt) === 46) do tailAt++; while (text.charCodeAt(tailAt) >= 48 && text.charCodeAt(tailAt) <= 57);
  const digits = Math.max(0, tailAt - SECONDS_END - 1), tail = text.slice(tailAt);
  return digits > 3 ? null : { length: text.length, between: text.charCodeAt(10), digits, tail, tailAt, offset: (timestampOffset(text) ?? 0) * 60_000 };
}

/** The time (ms) where the text is written in this form, else NaN. `plain`: what `plainInstant` reads in it. */
export function isOfForm(text: string, { length, between, digits, tail, tailAt }: TimeForm, plain = plainInstant(text)): number {
  if (text.length !== length || text.charCodeAt(10) !== between) return NaN;
  // ".12Z" is as long as ".120".
  if (digits && !(text.charCodeAt(SECONDS_END) === 46 && text.charCodeAt(tailAt - 1) >= 48 && text.charCodeAt(tailAt - 1) <= 57)) return NaN;
  for (let at = tailAt; at < length; at++) if (text.charCodeAt(at) !== tail.charCodeAt(at - tailAt)) return NaN;
  return plain;
}

const DAY = 86_400_000;
/** The days written last. */
const days = new Map<number, string>();
let lastDay = NaN, lastText = "";
const two = (value: number) => value < 10 ? `0${value}` : `${value}`;

/** The text of a time in this form. */
export function textOfTime(time: number, { between, digits, tail, offset }: TimeForm): string {
  const wall = time + offset, day = Math.floor(wall / DAY), rest = wall - day * DAY;
  if (day !== lastDay) {
    let text = days.get(day);
    if (text === undefined) {
      if (days.size >= 20_000) days.clear();
      days.set(day, text = new Date(day * DAY).toISOString().slice(0, 10));
    }
    lastDay = day; lastText = text;
  }
  const seconds = Math.floor(rest / 1000), part = digits ? `.${String(rest % 1000).padStart(3, "0").slice(0, digits)}` : "";
  return `${lastText}${String.fromCharCode(between)}${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}${part}${tail}`;
}
