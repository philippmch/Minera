// Round LM-C299: cases with steps in the file that nobody has done yet.
//
// A list of corrective actions, or of what a month's books are closed with, has a row for each task from the start, and a time only for those that are
// done. The others are left out, as an event needs a time, and the case ended with its last step done: "39 cases stop at a step most go on from, long
// before the log ends", "7% end with “Root cause analysis”", of cases whose next step stood in the file as "Open". They still run, however long ago
// their last step was. Known by the log on the screen, as the steps marked as ends are (end-marks.ts); read before anything is worked out from it.
import { shownEndMarks } from "./end-marks";

export interface StillOpen {
  /** Each such case by its id. */
  ids: readonly string[];
  /** Up to which last step (ms) it counts: the latest day planned for one of its open rows, where nothing but that says that they are open; null: however late. */
  until: readonly (number | null)[];
  /** When the log ends that they are of: a later export of the same cases may have them closed. */
  end: number;
  /** How many of the rows a column says are not done. */
  rows?: number;
  /** Round LM-C310: they are open as the file sees them in their last state up to its end (watched-until.ts), not for a row of theirs. */
  seen?: boolean;
  /** Round LM-C339: the column that says so of the cases ("STATUS_CURRENT": In Review), not a row of theirs (stated-open.ts). */
  stated?: string;
  /** Round LM-C310: none of the log's cases is unfinished, begun earlier or stopped early: they are what a timetable says. */
  complete?: boolean;
  /** Round LM-C357: the file seems to hold open cases alone (open-list.ts), so that all of them are; until somebody says that some are over (end-marks.ts). */
  listed?: boolean;
}

/** What tells two such lists apart: they are of one log. */
export const openKey = (open: StillOpen | null | undefined): string => open ? [open.end, open.ids.length, open.ids[0], open.ids[open.ids.length - 1], open.seen, open.complete, open.stated, open.listed].join("\u0000") : "";

let shown: StillOpen | null = null, byId: ReadonlyMap<string, number | null> = new Map();
/** Says which cases of the log on the screen are open; before anything is worked out from its cases. */
export function showStillOpen(open: StillOpen | null): void {
  // The same ones, sent to a helper thread once more or read again: what was found by them stays.
  if (shown === open || openKey(shown) === openKey(open)) return;
  shown = open;
  byId = new Map(open?.ids.map((id, at) => [id, open.until[at]]));
}
export const shownStillOpen = (): StillOpen | null => shown?.listed && shownEndMarks().length ? null : shown;
/** Round LM-C357: whether the log on the screen is a list of open cases alone. */
export const onlyOpen = (): boolean => shownStillOpen()?.listed === true;
/** What is so of the cases that are open: "have steps in the file that nobody has done yet", "are still open by their “STATUS_CURRENT”". */
export const openWords = (one: boolean): string => shown?.stated === undefined ? `${one ? "has" : "have"} steps in the file that nobody has done yet` : `${one ? "is" : "are"} still open by ${one ? "its" : "their"} “${shown.stated}”`;
/** Round LM-C310: whether none of the cases of the log on the screen is unfinished. */
export const allComplete = (): boolean => shown?.complete === true;

/** 1 for each of these cases that has an open step after its last one, which was at `last` (ms); null where none has. `end`: when their log ends. */
export function openByRows(ids: readonly string[], last: (index: number) => number, end: number): Uint8Array | null {
  if (!shownStillOpen() || !byId.size || end > shown!.end) return null;
  const found = new Uint8Array(ids.length);
  let any = false;
  for (let index = 0; index < ids.length; index++) {
    const until = byId.get(ids[index]);
    if (until === undefined || until !== null && !(last(index) <= until)) continue;
    found[index] = 1; any = true;
  }
  return any ? found : null;
}
