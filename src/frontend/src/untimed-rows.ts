// Round LM-C5: a CSV log's rows left out for their time. pm4py drops a row
// with an empty or NA time without a word and refuses the whole file for one
// time it cannot read; the app's open leaves such rows out instead and says
// how many it left out, so a log that lost a few percent of its events
// does not pass for complete.
import type { UntimedRows } from "./types";
import { numberFormat } from "./types";

const rows = (count: number) => `${numberFormat.format(count)} row${count === 1 ? "" : "s"}`;

/** The rows left out for their time in words, or null when none were. */
export function untimedRowsText(untimed: UntimedRows | null | undefined): string | null {
  if (!untimed) return null;
  const missing = Math.max(0, untimed.missing || 0), unreadable = Math.max(0, untimed.unreadable || 0);
  if (!missing && !unreadable) return null;
  const example = untimed.example?.trim()
    ? ` (like “${untimed.example.length > 40 ? `${untimed.example.slice(0, 39)}…` : untimed.example}”${untimed.example_row ? ` in row ${numberFormat.format(untimed.example_row)}` : ""})`
    : "";
  if (!unreadable) return `${rows(missing)} of the file ${missing === 1 ? "was" : "were"} left out because ${missing === 1 ? "its" : "their"} time is empty.`;
  if (!missing) return `${rows(unreadable)} of the file ${unreadable === 1 ? "was" : "were"} left out because ${unreadable === 1 ? "its" : "their"} time is not a date${example}.`;
  return `${rows(missing + unreadable)} of the file were left out for their time: ${numberFormat.format(missing)} had none and ${numberFormat.format(unreadable)} had text that is not a date${example}.`;
}
