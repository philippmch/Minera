// Round LM-C299: cases with steps in the file that nobody has done yet.
//
// A list of corrective actions, or of what a month's books are closed with, has a row for each task from the start, and a time only for those that are
// done. The others are left out, as an event needs a time, and the case ended with its last step done: "39 cases stop at a step most go on from, long
// before the log ends", "7% end with “Root cause analysis”", of cases whose next step stood in the file as "Open". They still run, however long ago
// their last step was. Known by the log on the screen, as the steps marked as ends are (end-marks.ts); read before anything is worked out from it.
import { ALL_OPEN, endMarksOf, shownEndMarks } from "./end-marks";
import type { Slices } from "./slices";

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
  /** Round LM-C358: as somebody says so of a file that does not give it away (ALL_OPEN of end-marks.ts); `ids` is empty. */
  said?: boolean;
}

/** What tells two such lists apart: they are of one log. */
export const openKey = (open: StillOpen | null | undefined): string => open ? [open.end, open.ids.length, open.ids[0], open.ids[open.ids.length - 1], open.seen, open.complete, open.stated, open.listed, open.said].join("\u0000") : "";

let shown: StillOpen | null = null, byId: ReadonlyMap<string, number | null> = new Map();
/** Says which cases of the log on the screen are open; before anything is worked out from its cases. */
export function showStillOpen(open: StillOpen | null): void {
  // The same ones, sent to a helper thread once more or read again: what was found by them stays.
  if (shown === open || openKey(shown) === openKey(open)) return;
  shown = open;
  byId = idsOf(open);
}
const NO_IDS: ReadonlyMap<string, number | null> = new Map(), known = new WeakMap<StillOpen, ReadonlyMap<string, number | null>>();
function idsOf(open: StillOpen | null): ReadonlyMap<string, number | null> {
  let ids = open ? known.get(open) : NO_IDS;
  if (!ids) known.set(open!, ids = new Map(open!.ids.map((id, at) => [id, open!.until[at]])));
  return ids;
}
/** Round LM-C358: what the file of the log on the screen says, whatever was marked since: kept with the log, to compare a later one with it. */
export const saidStillOpen = (): StillOpen | null => shown;
/** Round LM-C358: what stands for the cases of a log somebody says are all open. */
const SAID_OPEN: StillOpen = { ids: [], until: [], end: Infinity, listed: true, said: true };
const byMarks = <T extends StillOpen | null | undefined>(open: T, marks: readonly string[]): T | StillOpen | null => marks.includes(ALL_OPEN) ? SAID_OPEN : open?.listed && !open.said && marks.length ? null : open;
/** Another log than the one on the screen is being read: what was marked there is heeded already. */
let aside = false;
/** The same of a log kept beside it: null where its people marked since that some of a list of open cases are over. */
export const openOfKept = ({ name, stillOpen }: { name: string; stillOpen?: StillOpen | null }): StillOpen | null | undefined => byMarks(stillOpen, endMarksOf(name));
/**
 * Round LM-C358: works something out of another log than the one on the screen, by what that log's own file says of its cases: last week's list of open orders was read by
 * this week's, and every order that was closed since stood in it as one that had "stopped early". `open`: undefined where that is not known (a log kept by an earlier version).
 */
export function* asItsFileSays<T>(said: StillOpen | null | undefined, work: () => Slices<T>): Slices<T> {
  const open = said !== undefined ? said : onlyOpen() ? null : shownStillOpen();
  let own: Slices<T> | undefined;
  for (;;) {
    const before = shown, ids = byId, was = aside;
    shown = open; byId = idsOf(open); aside = true;
    let step: IteratorResult<void | Promise<unknown>, T>;
    // Other views are at work between two slices, on the log on the screen.
    try { step = (own ??= work()).next(); } finally { shown = before; byId = ids; aside = was; }
    if (step.done) return step.value;
    yield step.value;
  }
}
export const shownStillOpen = (): StillOpen | null => aside ? shown : byMarks(shown, shownEndMarks());
/** Round LM-C357: whether the log on the screen is a list of open cases alone. */
export const onlyOpen = (): boolean => shownStillOpen()?.listed === true;
/** What is so of the cases that are open: "have steps in the file that nobody has done yet", "are still open by their “STATUS_CURRENT”". */
export const openWords = (one: boolean): string => shown?.stated === undefined ? `${one ? "has" : "have"} steps in the file that nobody has done yet` : `${one ? "is" : "are"} still open by ${one ? "its" : "their"} “${shown.stated}”`;
/** Round LM-C361: whether this column is what says which cases are open ("InvoiceAmountDue": nothing is due of those paid): it comes of a case, and is no reason for anything. */
export const saysWhatIsOpen = (label: string): boolean => shown?.stated !== undefined && shown.stated === label;
/** Round LM-C310: whether none of the cases of the log on the screen is unfinished. */
export const allComplete = (): boolean => shown?.complete === true;

/** 1 for each of these cases that has an open step after its last one, which was at `last` (ms); null where none has. `end`: when their log ends. */
export function openByRows(ids: readonly string[], last: (index: number) => number, end: number): Uint8Array | null {
  const open = shownStillOpen();
  if (open?.said) return new Uint8Array(ids.length).fill(1);
  if (!open || !byId.size || end > shown!.end) return null;
  const found = new Uint8Array(ids.length);
  let any = false;
  for (let index = 0; index < ids.length; index++) {
    const until = byId.get(ids[index]);
    if (until === undefined || until !== null && !(last(index) <= until)) continue;
    found[index] = 1; any = true;
  }
  return any ? found : null;
}
