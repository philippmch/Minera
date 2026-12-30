// Round QW: what "Newer events against this log" found of a later export, for when that export itself is opened.
//
// The page stands on the earlier log. Whoever went on to the newer file by "Open the newer file" had left behind which of its cases are
// unusual: its report did not name them, and to look at them on the map or in Timing they had to be picked one by one.
import { newerSections, unusualIn, type NewerAll } from "./newer-report";
import { shownLogName } from "./opened-log-file";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection, type ReportText } from "./report";
import { readStored, writeStored } from "./storage";

export interface HeldBeside { /** The earlier export. */ against: string; /** The cases of the newer one, and which of them are unusual. */ cases: number; ids: readonly string[]; section: ReportSection; }

// Round QY: kept in the browser by the log's name, as its targets and the report's notes are, and in a saved analysis: a reload, or a colleague
// who got the file, was left with a report that no longer said what is unusual about these cases.
const KEY = "minera.heldBeside", MOST = 10;
/** Letters stored of one log at most: some 30,000 case ids. What is longer is known while the page is open, and goes into a saved analysis. */
const LONGEST = 500_000;
/** By the name of the newer export, the latest last. */
let held: Map<string, HeldBeside> | null = null;
/** Rows of a table of its cases in the report of the whole log. */
const ROWS = 10;

export function keepHeld(all: NewerAll, nameOf: (id: string) => string): void {
  const [summary, ...others] = newerSections(all, nameOf, { rows: ROWS, more: (left) => `and ${left} more` });
  const blocks = [...summary.blocks, ...others.flatMap(({ title, blocks: own }) => [{ kind: "subheading" as const, text: title }, ...own])];
  setHeld(all.file, { against: all.own, cases: all.found.cases, ids: unusualIn(all).ids, section: sectionOf(blocks) });
}
/** What was found of the open log, where that is the file that was held against another: of the same name and with as many cases. */
export const heldBeside = (name: string, cases: number): HeldBeside | null => { const found = known().get(shownLogName(name)); return found?.cases === cases ? found : null; };

export function setHeld(name: string, found: HeldBeside): void {
  const all = known(), log = shownLogName(name);
  all.delete(log);
  all.set(log, found);
  while (all.size > MOST) all.delete(all.keys().next().value!);
  store();
}
/** With the log itself, where that is not to be kept any longer. */
export function forgetHeld(name: string): void { if (known().delete(shownLogName(name))) store(); }
/** Forgets what was read so far (tests start each case from storage). */
export function resetHeld(): void { held = null; }

function store(): void {
  writeStored(KEY, `[${[...known()].map(([log, found]) => JSON.stringify({ log, ...found })).filter(({ length }) => length <= LONGEST).join()}]`);
}
function known(): Map<string, HeldBeside> {
  if (held) return held;
  held = new Map();
  try {
    const stored = JSON.parse(readStored(KEY) ?? "[]") as unknown;
    if (Array.isArray(stored)) for (const one of stored) { const found = readHeld(one); if (found && typeof one.log === "string") held.set(one.log, found); }
  } catch { /* nothing kept */ }
  return held;
}

type Plain = Record<string, unknown>;
const isPlain = (value: unknown): value is Plain => typeof value === "object" && value !== null && !Array.isArray(value);
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const runs = (value: unknown): value is ReportText[] => Array.isArray(value) && value.every((run) => typeof run === "string" || isPlain(run) && typeof run.b === "string");
/** The kinds of blocks `keepHeld` writes. */
const isBlock = (value: unknown): value is ReportBlock => isPlain(value) && (value.kind === "text" ? runs(value.text) : value.kind === "subheading" ? typeof value.text === "string"
  : value.kind === "list" ? Array.isArray(value.items) && value.items.every(runs)
    : value.kind === "table" && Array.isArray(value.columns) && value.columns.every((column) => isPlain(column) && typeof column.header === "string") && Array.isArray(value.rows) && value.rows.every(texts));
/** What was stored, or stands in a saved analysis; null where it cannot be read. */
export function readHeld(value: unknown): HeldBeside | null {
  if (!isPlain(value) || typeof value.against !== "string" || typeof value.cases !== "number" || !texts(value.ids) || !isPlain(value.section) || !Array.isArray(value.section.blocks) || !value.section.blocks.every(isBlock)) return null;
  return { against: value.against, cases: value.cases, ids: value.ids, section: sectionOf(value.section.blocks) };
}
const sectionOf = (blocks: ReportBlock[]): ReportSection => ({ id: "unusual", title: REPORT_SECTIONS.find(({ id }) => id === "unusual")!.title, blocks });
