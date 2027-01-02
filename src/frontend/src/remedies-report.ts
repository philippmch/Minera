// Round LM-C376: what the changes one has in mind would bring (remedy-effects.ts), in words: on "What would help", and as
// the report's section and the sheet of its workbook.

import { targetDoes, targetGoal, targetShareHead } from "./case-target";
import type { RemedyTold } from "./components/useRemedyEffects";
import type { CrossBars } from "./cross-bars";
import type { Figure } from "./cross-table";
import { OBJECT_TYPE_COLORS } from "./object-type-colors";
import { remedyWords, type Remedy } from "./remedies";
import type { Kept } from "./remedy-effects";
import { REPORT_SECTIONS, type ReportBlock, type ReportSection, type ReportText } from "./report";
import { SINCE_TITLE } from "./remedy-since-report";
import { barsPicture } from "./report-pictures";
import { shareText } from "./share-words";
import { hours, type SheetTable } from "./sheet-export";
import type { WorkingSchedule } from "./working-hours";

const count = (value: number) => value.toLocaleString("en-US");
type Words = (seconds: number) => string;
export const keptShare = ({ met, of }: Kept): string => of ? shareText(met, of) : "–";

/** What they come to: how long the typical case takes then, and how many keep each target. */
export function togetherSentences({ outcome }: RemedyTold, changes: number, duration: Words): ReportText[][] {
  const { cases, changed, median: [now, then], mean: [average, less], targets } = outcome, what = changes === 1 ? "this change" : `these ${changes} changes`;
  if (!changed) return [[`With ${what} none of the ${count(cases)} finished cases would have been over sooner.`]];
  const sooner = average - less, lines: ReportText[][] = [], [before, after] = [duration(now), duration(then)];
  lines.push(before === after ? [`With ${what} the typical case would take `, { b: after }, ` as before, but on average the ${count(cases)} finished cases would be over `, { b: `${duration(sooner)} sooner` }, `.`]
    : [`With ${what} half of the ${count(cases)} finished cases would be over within `, { b: after }, ` instead of ${before}, and on average they would end `, { b: `${duration(sooner)} sooner` }, `.`]);
  for (const { target, now: kept, then: would } of targets) lines.push(would.met === kept.met ? [`As many as now would ${targetDoes(target)} ${targetGoal(target)}: ${keptShare(kept)}.`]
    : [{ b: keptShare(would) }, ` instead of ${keptShare(kept)} would ${targetDoes(target)} ${targetGoal(target)}: ${count(would.met - kept.met)} more ${would.met - kept.met === 1 ? "case" : "cases"}.`]);
  return lines;
}

/** How the figures come about, and what they do not say. */
export const HOW_COUNTED = "Counted again from the log's own finished cases: what is over the limit is cut to it, everything after it moves up by as much, and what goes on beside it stays where it is. Savings do not add up where changes touch the same time. Whether somebody has the time to be quicker is not in the log.";

/** How many cases take how long, as it was and then, as bars beside each other. */
export function remedyBars({ bands, outcome: { cases } }: Pick<RemedyTold, "bands" | "outcome">): CrossBars | null {
  if (bands.length < 2) return null;
  const top = Math.max(1, ...bands.flatMap(({ now, then }) => [now, then])), figure = (id: string, label: string): Figure => ({ id, label, title: label, how: "cases", kind: "count" });
  const field = (id: "now" | "then", label: string, color: string) => { const own = figure(id, label); return { figure: own, dots: false, low: 0, top, words: bands.map((band) => count(band[id])), marks: bands.flatMap((band, row) => band[id] ? [{ row, column: 0, color, from: 0, to: band[id], few: false, cell: { cases: band[id], of: cases, value: band[id] } }] : []) }; };
  return { rows: bands.map(({ label }, line) => ({ name: label, line })), fields: [field("now", "Cases as they were", "#9aa3ad"), field("then", "With the changes", OBJECT_TYPE_COLORS[0])], series: [], left: 0 };
}
export const BARS_TITLE = "How many cases take how long";

interface Written { remedies: readonly Remedy[]; each: ReadonlyMap<string, RemedyTold | null>; all: RemedyTold | null; keyOf: (remedy: Remedy) => string; schedule: WorkingSchedule | null; duration: Words; }
export function remediesSection({ remedies, each, all, keyOf, schedule, duration }: Written, since: readonly ReportBlock[] = []): ReportSection | null {
  if (!all || !remedies.length) return null;
  const targets = all.outcome.targets, rows = remedies.flatMap((remedy) => { const told = each.get(keyOf(remedy)); return told ? [{ name: remedyWords(remedy, schedule), outcome: told.outcome }] : []; });
  const line = (name: string, { changed, median, mean, targets: kept }: RemedyTold["outcome"]) => [name, count(changed), duration(median[1]), changed ? duration(mean[0] - mean[1]) : "–", ...kept.map(({ then }) => keptShare(then))];
  const bars = remedyBars(all);
  return { id: "remedies", title: REPORT_SECTIONS.find(({ id }) => id === "remedies")!.title, blocks: [
    ...(since.length ? [{ kind: "subheading" as const, text: SINCE_TITLE }, ...since, { kind: "subheading" as const, text: "What it would bring" }] : []),
    { kind: "text", text: togetherSentences(all, rows.length, duration).flatMap((own, at) => at ? [" ", ...own] : own) },
    { kind: "table", columns: [{ header: "What would change" }, { header: "Cases it changes", right: true }, { header: "Typical case then", right: true }, { header: "Saved on average", right: true }, ...targets.map(({ target }) => ({ header: targetShareHead(target), right: true }))],
      rows: [["As it was", "", duration(all.outcome.median[0]), "", ...targets.map(({ now }) => keptShare(now))], ...rows.map(({ name, outcome }) => line(name, outcome)), ...(rows.length > 1 ? [line("All of it together", all.outcome)] : [])] },
    { kind: "text", small: true, text: [HOW_COUNTED] },
    ...(bars && all.outcome.changed ? [{ kind: "picture" as const, ...barsPicture(bars, BARS_TITLE, duration) }] : []),
  ] };
}

/** The same as a sheet, each figure as it was beside what it would be. */
export function remediesSheet({ remedies, each, all, keyOf, schedule }: Omit<Written, "duration">): SheetTable {
  const unit = schedule ? "working hours" : "hours", told = remedies.flatMap((remedy) => { const own = each.get(keyOf(remedy)); return own ? [{ name: remedyWords(remedy, schedule), own }] : []; }), listed = all && told.length > 1 ? [...told, { name: "All of it together", own: all }] : told, targets = listed[0]?.own.outcome.targets ?? [];
  const share = ({ met, of }: Kept) => of ? met / of : null;
  return {
    name: "What would help", about: "What changes to the process would bring, counted again from the log's own finished cases",
    columns: [{ header: "What would change" }, { header: "Cases it changes", kind: "count" }, { header: "Finished cases", kind: "count" }, { header: `Median duration now (${unit})`, kind: "hours" }, { header: `Median duration then (${unit})`, kind: "hours" }, { header: `Saved per case on average (${unit})`, kind: "hours" }, { header: `Saved by all cases (${unit})`, kind: "hours" },
      ...targets.flatMap(({ target }) => [{ header: `${targetShareHead(target)} now`, kind: "percent" as const }, { header: `${targetShareHead(target)} then`, kind: "percent" as const }])],
    rows: listed.map(({ name, own: { outcome: { cases, changed, saved, median, mean, targets: kept } } }) => [name, changed, cases, hours(median[0]), hours(median[1]), hours(mean[0] - mean[1]), hours(saved), ...kept.flatMap(({ now, then }) => [share(now), share(then)])]),
  };
}
