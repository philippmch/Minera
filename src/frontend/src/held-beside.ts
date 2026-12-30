// Round QW: what "Newer events against this log" found of a later export, for when that export itself is opened.
//
// The page stands on the earlier log. Whoever went on to the newer file by "Open the newer file" had left behind which of its cases are
// unusual: its report did not name them, and to look at them on the map or in Timing they had to be picked one by one.
import { newerSections, unusualIn, type NewerAll } from "./newer-report";
import { shownLogName } from "./opened-log-file";
import { REPORT_SECTIONS, type ReportSection } from "./report";

export interface HeldBeside { /** The earlier export. */ against: string; /** The cases of the newer one, and which of them are unusual. */ cases: number; ids: readonly string[]; section: ReportSection; }

/** By the name of the newer export; while the page is open. */
const held = new Map<string, HeldBeside>();
/** Rows of a table of its cases in the report of the whole log. */
const ROWS = 10;

export function keepHeld(all: NewerAll, nameOf: (id: string) => string): void {
  const [summary, ...others] = newerSections(all, nameOf, { rows: ROWS, more: (left) => `and ${left} more` });
  const blocks = [...summary.blocks, ...others.flatMap(({ title, blocks: own }) => [{ kind: "subheading" as const, text: title }, ...own])];
  held.set(shownLogName(all.file), { against: all.own, cases: all.found.cases, ids: unusualIn(all).ids, section: { id: "unusual", title: REPORT_SECTIONS.find(({ id }) => id === "unusual")!.title, blocks } });
}
/** What was found of the open log, where that is the file that was held against another: of the same name and with as many cases. */
export const heldBeside = (name: string, cases: number): HeldBeside | null => { const found = held.get(shownLogName(name)); return found?.cases === cases ? found : null; };
