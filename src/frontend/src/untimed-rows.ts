// Round LM-C5: a CSV log's rows left out for their time (LM-C6: and an XES log's events). pm4py drops a row
// with an empty or NA time without a word and refuses the whole file for one
// time it cannot read; the app's open leaves such rows out instead and says
// how many it left out, so a log that lost a few percent of its events
// does not pass for complete.
import type { IncompleteRows, UntimedRows } from "./types";
import { numberFormat } from "./types";

const rows = (count: number) => `${numberFormat.format(count)} row${count === 1 ? "" : "s"}`;
const events = (count: number) => `${numberFormat.format(count)} event${count === 1 ? "" : "s"}`;
const quoted = (text: string) => `“${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`;

/**
 * Round LM-C6: an XES log's events left out for their time ("2 events were
 * left out because their time is not a date (like “unknown” in case 3)").
 */
function untimedEventsText(missing: number, unreadable: number, untimed: UntimedRows): string {
  const where = untimed.example_case ? ` in case ${quoted(untimed.example_case)}` : "";
  const example = untimed.example?.trim() ? ` (like ${quoted(untimed.example)}${where})` : where ? ` (one${where})` : "";
  if (!unreadable) return `${events(missing)} of the log ${missing === 1 ? "was" : "were"} left out because ${missing === 1 ? "it has" : "they have"} no time${example}.`;
  if (!missing) return `${events(unreadable)} of the log ${unreadable === 1 ? "was" : "were"} left out because ${unreadable === 1 ? "its" : "their"} time is not a date${example}.`;
  return `${events(missing + unreadable)} of the log were left out for their time: ${numberFormat.format(missing)} had none and ${numberFormat.format(unreadable)} had text that is not a date${example}.`;
}

/** The rows left out for their time in words, or null when none were. */
export function untimedRowsText(untimed: UntimedRows | null | undefined): string | null {
  if (!untimed) return null;
  const missing = Math.max(0, untimed.missing || 0), unreadable = Math.max(0, untimed.unreadable || 0);
  if (!missing && !unreadable) return null;
  if (untimed.events) return untimedEventsText(missing, unreadable, untimed);
  const example = untimed.example?.trim()
    ? ` (like “${untimed.example.length > 40 ? `${untimed.example.slice(0, 39)}…` : untimed.example}”${untimed.example_row ? ` in row ${numberFormat.format(untimed.example_row)}` : ""})`
    : "";
  if (!unreadable) return `${rows(missing)} of the file ${missing === 1 ? "was" : "were"} left out because ${missing === 1 ? "its" : "their"} time is empty.`;
  if (!missing) return `${rows(unreadable)} of the file ${unreadable === 1 ? "was" : "were"} left out because ${unreadable === 1 ? "its" : "their"} time is not a date${example}.`;
  return `${rows(missing + unreadable)} of the file were left out for their time: ${numberFormat.format(missing)} had none and ${numberFormat.format(unreadable)} had text that is not a date${example}.`;
}

/**
 * Round LM-C84: the rows left out for an empty case or activity, with the column picked for it. A timeline opened by a
 * column most of its rows leave empty lost nine of ten events without a word.
 */
export function incompleteRowsText(incomplete: IncompleteRows | null | undefined, caseColumn?: string, activityColumn?: string): string | null {
  const noCase = Math.max(0, incomplete?.without_case || 0), noActivity = Math.max(0, incomplete?.without_activity || 0);
  if (!noCase && !noActivity) return null;
  const empty = (column: string | undefined, fallback: string) => column ? `${quoted(column)} is empty` : `the ${fallback} is empty`;
  const parts = [noCase ? `${rows(noCase)} where ${empty(caseColumn, "case")}` : "", noActivity ? `${rows(noActivity)} where ${empty(activityColumn, "activity")}` : ""].filter(Boolean);
  return `The log is without ${parts.join(" and ")}: an event needs a case and an activity.${noCase ? " If these rows belong in the log, choose another column for the case." : ""}`;
}
