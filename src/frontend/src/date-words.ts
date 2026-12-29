// Round LM-C296: words in the place of a date.
//
// Sheets kept by hand say in the column of a date what became of it: "cancelled" where a quote was never signed, "tbc" or
// "w/c 12 May 2025" where a visit has no day yet. With a word on every fifth row such a column was no date column any more and
// its step was missing from the log; with fewer, "tbc" stood in the log as a step whose time could not be read. A word is no
// step, and one that says more than "not yet" is kept in a column of its own.
import { looksLikeDate } from "./csv-column-guess";

/** Said of a day that is not fixed yet, or not known. */
const NOT_YET = /^(?:tb[acd]|t\.b\.[acd]\.?|to be (?:confirmed|agreed|decided|done|advised)|not (?:yet|known|applicable)|pending|open|outstanding|waiting|awaited|awaiting.*|unknown|none|n\.?\/?a\.?|nil|null|x|later|soon|asap|offen|ausstehend|folgt|steht aus|unbekannt|entfällt|k\. ?a\.?|en attente|en cours|à venir|pendiente|por confirmar|in attesa|da definire|volgt|onbekend|nog niet|[-–—?.\s]+)$/i;
/** "w/c 12 May 2025", "KW 14", "ca. 3.4.2025", "end of June 2025": about when, no day. */
const ABOUT = /^(?:w\/?c\b|week\b|wk\b|kw ?\d|ca\b|circa\b|approx|around\b|about\b|est\b|early\b|mid\b|mid-|late\b|end (?:of )?|begin(?:ning)? of\b|before\b|after\b|from\b|q[1-4]\b|anfang\b|mitte\b|ende\b|voraussichtlich\b|vsl\b|ab\b|semaine\b|vers\b|fin\b|semana\b|settimana\b)/i;
const LONGEST = 40;
/** Different words a column of dates holds at most: a column of remarks says something else each time. */
const MOST_WORDS = 8;

/** Whether a text in a date's place names no day. */
export const namesNoDay = (text: string): boolean => text !== "" && text.length <= LONGEST && (!/\d/.test(text) || ABOUT.test(text) && !looksLikeDate(text));
/** Whether it says more than that there is no day yet. */
export const saysMore = (text: string): boolean => namesNoDay(text) && !/\d/.test(text) && !NOT_YET.test(text.trim());

/** Whether a column's values are dates at least by half, and the others a few words in their place. */
export function datesAndWords(values: readonly string[]): boolean {
  const others = values.filter((value) => !looksLikeDate(value));
  return others.length > 0 && values.length - others.length >= Math.max(3, values.length * 0.5) && others.every(namesNoDay)
    && new Set(others.filter((value) => !/\d/.test(value)).map((value) => value.toLowerCase())).size <= Math.min(MOST_WORDS, others.length === 1 ? 1 : Math.ceil(others.length * 0.8));
}

/** The name of the column such words are kept in. */
export const wordsColumn = (name: string): string => `${name.trim()} (note)`;
