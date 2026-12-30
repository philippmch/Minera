// Round QM: the groups of similar cases, as a section of the report: what each is called, how many cases it has and how long they
// take, and what sets it apart; which case is in which group in the figures for Excel.
import { commonPathSlices, groupTimeSlices, leftOutGapped } from "./cluster-overview";
import { groupTraits, type GroupTrait } from "./group-traits";
import type { KeptGroups } from "./kept-groups";
import { pathWords, REPORT_SECTIONS, shareCell, type ReportSection, type ReportText } from "./report";
import { shareText } from "./share-words";
import type { SheetTable } from "./sheet-export";
import type { Slices } from "./slices";
import type { MineraExport, Trace } from "./types";
import type { WorkingNow } from "./working-hours";

export interface GroupsSection { section: ReportSection; tables: SheetTable[]; }
export const GROUPS_TITLE = REPORT_SECTIONS.find(({ id }) => id === "groups")!.title;
/** Traits told of each group; the page has them all. */
const TRAITS = 3;
const count = (value: number) => value.toLocaleString("en-US"), upper = (text: string) => text[0].toUpperCase() + text.slice(1);

/** A centroid is a sum of parts: all of them may be 0.9999999. */
const share = (part: number) => shareText(Math.round(part * 1e6), 1e6);
/** "“Wait” (100% of them, 2% of the others)". */
const traitWords = ({ label, also, here, elsewhere }: GroupTrait, first: boolean): string =>
  `${label}${also.length > 2 ? ` and ${also.length} more steps` : also.map((step) => `, “${step}”`).join("")} (${share(here)}${first ? " of them" : ""}, ${share(elsewhere)}${first ? " of the others" : ""})`;

export function* groupsSlices({ analysis, form, fallback }: KeptGroups, { data, traces, working }: { data: MineraExport; traces: readonly Trace[]; working: WorkingNow }): Slices<GroupsSection | null> {
  const { result } = analysis;
  if (result.family !== "PROFILE_CLUSTERING" || result.clusters.length < 2) return null;
  const found = groupTraits(result, form.activity), ids = result.clusters.map((members) => members.map((index) => analysis.cases[index].case_id));
  yield;
  const times = yield* groupTimeSlices(data, traces, ids, working), paths = yield* commonPathSlices(data, traces, ids);
  const total = analysis.cases.length, order = ids.map((own, index) => ({ index, size: own.length })).filter(({ size }) => size).sort((a, b) => b.size - a.size || a.index - b.index);
  const names = order.map(({ index }, rank) => found[index].name ? upper(found[index].name!) : `Group ${rank + 1}`);
  const byStepsAlone = form.eventStrings.trim() === form.activity || fallback, gapped = leftOutGapped(result.diagnostics.message);
  const intro: ReportText[] = [`Cases that go through similar steps in a similar order${byStepsAlone ? "" : ", and have similar values in their columns,"} are put together: ${count(order.length)} groups, each named by what sets it apart from the others.${gapped.length ? ` ${gapped.join(", ")} ${gapped.length === 1 ? "plays" : "play"} no part, as some cases have no value there.` : ""}`];
  const typical = (index: number) => { const own = times.of[index]; return own ? times.words(own.here) : "–"; };
  const section: ReportSection = { id: "groups", title: GROUPS_TITLE, blocks: [
    { kind: "text", text: intro },
    { kind: "table", columns: [{ header: "Group" }, { header: "Cases", right: true }, { header: "Of all", right: true }, ...(times.of.length ? [{ header: "Half finish within", right: true }] : [])],
      rows: order.map(({ index, size }, rank) => [names[rank], count(size), shareCell(size, total), ...(times.of.length ? [typical(index)] : [])]) },
    { kind: "list", items: order.map(({ index }, rank): ReportText[] => {
      const { traits } = found[index], path = paths[index], told = traits.slice(0, TRAITS).map((trait, at) => traitWords(trait, at === 0)).join("; ");
      return [{ b: names[rank] }, `: ${told || "nothing stands out against the others"}.${path && path.count > 1 ? ` ${path.count === ids[index].length ? "All of them go" : `Most often (${count(path.count)}) they go`} ${pathWords(path.path.split(" → "))}.` : ""}`];
    }) },
  ] };
  const rows = function* () { for (const [rank, { index }] of order.entries()) for (const id of ids[index]) yield [id, names[rank]] as const; };
  return { section, tables: [
    { name: "Groups", columns: [{ header: "Group" }, { header: "Cases", kind: "count" }, { header: "Share", kind: "percent" }, ...(times.of.length ? [{ header: "Typical duration (hours)", kind: "hours" as const }] : []), { header: "What sets it apart" }, { header: "Most common path" }],
      rows: order.map(({ index, size }, rank) => [names[rank], size, size / total, ...(times.of.length ? [times.of[index] ? times.of[index]!.here / 3600 : null] : []), found[index].traits.map((trait, at) => traitWords(trait, at === 0)).join("; "), paths[index]?.path ?? ""]) },
    { name: "Cases by group", columns: [{ header: "Case" }, { header: "Group" }], rows: { [Symbol.iterator]: rows }, size: total },
  ] };
}
