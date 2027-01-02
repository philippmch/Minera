// Round LM-C373: an analysis of the cases shown alone. "Save analysis" wrote the whole log, also what the filters leave out:
// a supplier asked about their forty orders, or a colleague who gets their share, was sent everybody's. Here the log in the
// file holds the cases shown and nothing of the others. What came of them finds its way back: the file says which log they are
// from, and opened where that log is, its notes are taken into the whole (see App's `partsBack`).
import type { Analysis, AnalysisSetup } from "./analysis-file";
import type { CaseReviews } from "./case-review";
import { csvBlobInTurns } from "./download";
import { downloadColumns, exportBaseName, logCsvSlices, type LogColumnNames } from "./log-csv";
import { inSlices } from "./slices";
import type { MineraExport, Trace } from "./types";
import type { MineOptions } from "./api";

/** The log a part was made from, by its name, how many cases that had, and how many of them the part holds. */
export interface PartOf { log: string; cases: number; held: number; }
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;
export const readPartOf = (value: unknown): PartOf | undefined => {
  const { log, cases, held } = (typeof value === "object" && value !== null ? value : {}) as Partial<PartOf>;
  return typeof log === "string" && log && isCount(cases) && isCount(held) ? { log, cases, held } : undefined;
};

/** "orders - 40 cases.csv"; a part of a part is named after the whole log too. */
export const partName = (log: string, cases: number): string => `${exportBaseName(log, false)} - ${cases} ${cases === 1 ? "case" : "cases"}.csv`;

/** The cases shown as a log of their own, as they are shown: renamed steps and columns of one's own are in it, so no filter goes along. */
export async function partLog(data: MineraExport, traces: readonly Trace[], name: string, names?: LogColumnNames | null, signal: AbortSignal = new AbortController().signal): Promise<{ file: File; columns: string[]; miningOptions: MineOptions }> {
  const blob = await csvBlobInTurns(await inSlices(logCsvSlices(traces, data.activities.map(({ name: step }) => step), undefined, names), signal), signal), { header, roles } = downloadColumns(traces, names);
  return { file: new File([blob], name, { type: "text/csv" }), columns: header, miningOptions: roles };
}

const among = <T>(map: ReadonlyMap<string, T> | undefined, ids: ReadonlySet<string>): ReadonlyMap<string, T> | undefined => map && new Map([...map].filter(([id]) => ids.has(id)));
/** What was set up on the whole log, without all that only says something of cases, people or files that are not in the part. */
export function partSetup(setup: AnalysisSetup, { ids, people, steps, name, partOf }: { ids: ReadonlySet<string>; people: ReadonlySet<string>; steps: readonly string[]; name: string; partOf: PartOf }): Omit<Analysis, "file"> {
  const { xesActivityAttribute: _xes, xesOptions: _options, pick: _pick, made: _made, apart: _apart, table: _table, zones: _zones, unusual: _unusual, chosen: _chosen, compare: _compare, filters: _filters, systems, ...rest } = setup;
  return { ...rest, dataset: name, filters: null, compare: null, steps, partOf, notes: among(setup.notes, ids), noteMarks: among(setup.noteMarks, ids), review: among(setup.review, ids) as CaseReviews | undefined,
    ...(systems ? { systems: Object.fromEntries(Object.entries(systems).filter(([who]) => people.has(who.toLowerCase()))) } : {}) };
}
/** Who did the steps of these cases, in small letters. */
export const peopleIn = (data: MineraExport): ReadonlySet<string> => new Set((data.resources?.resources ?? []).map(({ name }) => name.trim().toLowerCase()));
