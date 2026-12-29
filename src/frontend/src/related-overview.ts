// Plain-language summaries and column guesses for the Relate logs tool
// (round KL). The native request/response handling stays in related-logs.ts.
import { csvHeaderLine, csvHeaderNames, delimiterForHeader, isDelimitedTextName, suggestCsvColumns } from "./app-logic";
import { type ModelGraph } from "./model-graph";
import { type RelatedForm, type RelatedRun } from "./related-logs";
import { formatDuration, numberFormat, type LinkAnalysisResult, type TimestampInterleavingsResult } from "./types";

/** The header names of a CSV/TSV upload (read from its first 64 KiB); none for XES or other files. */
export async function relatedHeaderNames(file: File | null): Promise<string[]> {
  if (!file || !isDelimitedTextName(file.name)) return [];
  const sample = await file.slice(0, 65536).text();
  const header = csvHeaderLine(sample);
  if (!header) return [];
  return csvHeaderNames(header, delimiterForHeader(file.name, header) ?? ",").map((name) => name.trim());
}

/**
 * The two columns of a case-relation table: a pair named alike with _LEFT and
 * _RIGHT (pm4py's case:concept:name_LEFT/_RIGHT), else the first two columns.
 */
export function relationColumnPair(names: readonly string[]): [string, string] | null {
  for (const left of names) {
    const match = /^(.*)_LEFT$/i.exec(left);
    if (!match) continue;
    const right = names.find((name) => name.toLowerCase() === (match[1] + "_right").toLowerCase());
    if (right) return [left, right];
  }
  return names.length >= 2 ? [names[0], names[1]] : null;
}

/**
 * Selector fields guessed from the uploaded headers for interleavings and
 * merges, so pm4py-style files (case:concept:name, time:timestamp and a
 * relation table with case:concept:name_LEFT/_RIGHT) work without typing.
 * Only empty fields are filled; what the user typed stays.
 */
export function suggestRelatedFields(
  form: RelatedForm,
  logHeader: readonly string[],
  relationHeader: readonly string[],
): Record<string, string> {
  const fields = { ...form.fields };
  const fill = (key: string, value: string | undefined) => {
    if (value !== undefined && value !== "" && !(fields[key] ?? "").trim()) fields[key] = value;
  };
  const roles = suggestCsvColumns(logHeader);
  const caseColumn = roles.caseColumn ?? (logHeader.includes("case_id") ? "case_id" : undefined);
  const timestampColumn = roles.timestampColumn ??
    (logHeader.includes("time:timestamp") ? "time:timestamp" : logHeader.includes("timestamp") ? "timestamp" : undefined);
  const activityColumn = roles.activityColumn;
  const pair = relationColumnPair(relationHeader);
  if (form.method === "interleavings") {
    if (caseColumn && caseColumn !== "case_id") fill("csv_case_column", caseColumn);
    if (activityColumn) fill("csv_activity_column", activityColumn);
    if (roles.timestampColumn) fill("csv_timestamp_column", roles.timestampColumn);
    if (pair) {
      fill("interleavings_left_column", pair[0]);
      fill("interleavings_right_column", pair[1]);
    }
  } else if (form.method === "merge" && form.mergeInputFormat !== "event_table_json") {
    if (caseColumn) fill("merge_case_id_key", caseColumn);
    if (timestampColumn) fill("merge_timestamp_key", timestampColumn);
    if (pair) {
      fill("merge_left_column", pair[0]);
      fill("merge_right_column", pair[1]);
    }
  }
  return fields;
}

export interface ActivityPair {
  source: string;
  target: string;
  count: number;
}

/** pm4py's artificial start and end markers in words. */
export function activityDisplay(name: string): string {
  return name === "\u25b6" ? "Start of case" : name === "\u25a0" ? "End of case" : name;
}

function topPairs(pairs: Iterable<[string, string]>): ActivityPair[] {
  const counts = new Map<string, ActivityPair>();
  for (const [source, target] of pairs) {
    const key = source + "\u0000" + target;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { source, target, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}

/** Links counted per (earlier activity, later activity). */
export function linkActivityPairs(result: LinkAnalysisResult): ActivityPair[] {
  return topPairs(result.links.map((link) => [String(link.source.activity), String(link.target.activity)] as [string, string]));
}

export interface LinkOverview {
  links: number;
  events: number;
  linkedEvents: number;
  cases: number;
  crossCase: number;
  pairs: ActivityPair[];
  outColumn: string;
  inColumn: string;
}

export function linkOverview(result: LinkAnalysisResult): LinkOverview {
  const all = result.counted;
  if (all)
    return {
      links: all.links,
      events: result.event_count,
      linkedEvents: all.linked_events,
      cases: all.cases,
      crossCase: all.across_cases,
      pairs: all.pairs,
      outColumn: result.out_column,
      inColumn: result.in_column,
    };
  const linked = new Set<number>();
  const cases = new Set<string>();
  let crossCase = 0;
  for (const link of result.links) {
    linked.add(Number(link.source.index));
    linked.add(Number(link.target.index));
    cases.add(String(link.source.case_id));
    cases.add(String(link.target.case_id));
    if (String(link.source.case_id) !== String(link.target.case_id)) crossCase += 1;
  }
  return {
    links: result.links.length,
    events: result.event_count,
    linkedEvents: linked.size,
    cases: cases.size,
    crossCase,
    pairs: linkActivityPairs(result),
    outColumn: result.out_column,
    inColumn: result.in_column,
  };
}

/**
 * The links as a graph of activities (an edge per activity pair, weighted by
 * its links): readable where the event-level graph of thousands of linked
 * events is not.
 */
export function linkActivityGraph(pairs: readonly ActivityPair[], maxEdges = 80): ModelGraph {
  const kept = pairs.slice(0, maxEdges);
  const names = new Map<string, number>();
  for (const pair of kept) for (const name of [pair.source, pair.target]) names.set(name, (names.get(name) ?? 0) + pair.count);
  return {
    nodes: [...names.entries()].map(([name, count]) => ({ id: "activity/" + name, label: name, detail: numberFormat.format(count) + " link ends" })),
    edges: kept.map((pair, index) => ({
      id: "pair/" + index,
      source: "activity/" + pair.source,
      target: "activity/" + pair.target,
      label: numberFormat.format(pair.count),
      value: pair.count,
      directed: true,
    })),
  };
}

export interface InterleavingOverview {
  /** Hand-overs between real events of the two logs (rows to or from a case's ▶/■ marker are counted apart). */
  total: number;
  leftToRight: number;
  rightToLeft: number;
  medianGap: number | null;
  pairs: ActivityPair[];
  /** Rows from a case's start marker or to its end marker (round KT: they topped the pair table and say little). */
  atCaseEdges: number;
}

const caseEdge = (activity: unknown) => activity === "▶" || activity === "■";

export function interleavingOverview(result: TimestampInterleavingsResult): InterleavingOverview {
  let leftToRight = 0;
  const gaps: number[] = [];
  const real = result.interleavings.filter((item) => !caseEdge(item.source_activity) && !caseEdge(item.target_activity));
  for (const item of real) {
    if (item.direction === "LR") leftToRight += 1;
    if (Number.isFinite(item.timestamp_diff)) gaps.push(Math.abs(item.timestamp_diff));
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length
    ? gaps.length % 2 ? gaps[(gaps.length - 1) / 2] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2
    : null;
  return {
    total: real.length,
    leftToRight,
    rightToLeft: real.length - leftToRight,
    medianGap,
    pairs: topPairs(real.map((item) => [String(item.source_activity), String(item.target_activity)] as [string, string])),
    atCaseEdges: result.interleavings.length - real.length,
  };
}

export function gapText(seconds: number | null): string {
  return seconds === null ? "—" : formatDuration(seconds);
}

/** A failure of the related-log tools in words a user can act on. */
export function relatedErrorText(message: string, method: RelatedForm["method"]): string {
  if (/exceeded max_links/.test(message))
    return "Too many links: more than the maximum number of event pairs share a value in these columns. " +
      "Link each event to the next matching event only, choose a more specific column, or raise the maximum under More options.";
  if (/exceeded max_(interleavings|results)|max_interleavings/.test(message))
    return "Too many interleavings for the maximum. Raise it under Columns and limits, or relate fewer cases.";
  const column = /CSV column not found: (.*)$/.exec(message) ?? /missing case id column (.*)$/.exec(message);
  if (column) {
    const where = method === "interleavings" || method === "merge" ? "Columns and limits" : "More options";
    return `A log has no column named "${column[1]}". Choose the right column names under ${where}.`;
  }
  return message;
}

/** One line on what the run produced, for the top of the result. */
export function relatedRunHeadline(run: RelatedRun): string | null {
  if (run.method === "links") {
    const overview = linkOverview(run.result as unknown as LinkAnalysisResult);
    return `${numberFormat.format(overview.links)} links between ${numberFormat.format(overview.linkedEvents)} of ${numberFormat.format(overview.events)} events`;
  }
  if (run.method === "interleavings") {
    const overview = interleavingOverview(run.result as unknown as TimestampInterleavingsResult);
    return `${numberFormat.format(overview.total)} interleavings between the two logs`;
  }
  return null;
}
