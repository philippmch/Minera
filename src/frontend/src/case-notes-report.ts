// Round LM-C371: the notes on cases (case-notes.ts) as a section of the report.
import type { CaseNotes } from "./case-notes";
import { progressSentence, reviewProgress, type CaseReviews } from "./case-review";
import { caseDurationSeconds } from "./case-order";
import { REPORT_SECTIONS, type ReportSection } from "./report";
import type { Trace } from "./types";

/** Notes on a page at most; the table of cases has all of them. */
const MOST = 60;

/** The notes on these cases, in the log's order, or none where there are none. */
export function caseNotesSection(notes: CaseNotes, traces: readonly Trace[], duration: (seconds: number) => string, measure?: (start: number, end: number) => number, by: ReadonlyMap<string, string> | null = null, reviews?: CaseReviews): ReportSection | null {
  const noted = notes.size ? traces.filter(({ case_id }) => notes.has(case_id)) : [];
  // Round LM-C373: how far the cases are gone through, and of each whether it is settled.
  const progress = reviews?.size ? reviewProgress(traces.map(({ case_id }) => case_id), reviews) : null, settled = !!progress?.settled, said = progress ? [{ kind: "text" as const, text: [progressSentence(progress)] }] : [];
  if (!noted.length) return progress && { id: "notes", title: "Cases looked into", blocks: said };
  return { id: "notes", title: by ? "Notes on cases" : REPORT_SECTIONS.find(({ id }) => id === "notes")!.title, blocks: [
    ...said,
    { kind: "table", columns: [{ header: "Case" }, { header: "Took", right: true }, { header: by ? "Note" : "Your note" }, ...(by ? [{ header: "By" }] : []), ...(settled ? [{ header: "Settled" }] : [])],
      rows: noted.slice(0, MOST).map((trace) => { const took = caseDurationSeconds(trace, measure); return [trace.case_id, !took ? "" : duration(took), notes.get(trace.case_id)!, ...(by ? [by.get(trace.case_id) ?? ""] : []), ...(settled ? [reviews!.get(trace.case_id)?.done ? "yes" : "no"] : [])]; }) },
    ...(noted.length > MOST ? [{ kind: "text" as const, small: true, text: [`The first ${MOST} of ${noted.length.toLocaleString("en-US")}; “Cases as Excel” in the Event log view has all of them.`] }] : []),
  ] };
}
