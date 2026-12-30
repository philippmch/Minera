// Round LM-C314: what stands out in an object-centric log as a document. "In short" could only be read on the page: not copied as a
// whole, printed or sent, while a regular log has a report. The document holds those lines, the kinds of objects with their figures,
// the picture of how they move, and where they wait.
import { computeOcdfgLayout } from "./ocdfg-layout";
import type { OcelInShort } from "./ocel-in-short";
import type { OcelOverview } from "./ocel-overview";
import { objectTypeColors } from "./object-type-colors";
import type { Report, ReportBlock, ReportSection, ReportText } from "./report";
import { objectFlowPicture, type ReportPicture } from "./report-pictures";
import { shareText } from "./share-words";
import { longDuration } from "./timing-overview";
import { numberFormat, type OcelDiscoveryResult } from "./types";

const number = (value: number) => numberFormat.format(value);
/** Waits listed at most, and activities of a graph up to which it can be read on a page. */
const MOST_WAITS = 12, MOST_STEPS = 40;

/** A log's name without its ending. */
export const ocelName = (file: File): string => file.name.replace(/\.gz$/i, "").replace(/\.(?:jsonocel|xmlocel|sqlite|json|xml|csv)$/i, "");

/** The graph of the log's main flows; null where it has more steps than a page can show, or another model is held. */
export function ocelFlowPicture(result: OcelDiscoveryResult): ReportPicture | null {
  if (result.variant !== "ocdfg") return null;
  const layout = computeOcdfgLayout(result, { mainFlows: true, annotations: true });
  return !layout.nodes.length || layout.nodes.length > MOST_STEPS || layout.truncatedActivities ? null : objectFlowPicture(layout, objectTypeColors(layout.edges.flatMap(({ objectTypes }) => objectTypes)));
}

/** The document: `found` as far as it was looked for. */
export function ocelReport({ name, overview, found, picture, written }: { name: string; overview: OcelOverview; found: OcelInShort; picture: ReportPicture | null; written: Date }): Report {
  const took = new Map(found.types.map((one) => [one.type, one.took])), lines = (all: readonly { text: readonly ReportText[] }[]): ReportBlock => ({ kind: "list", items: all.map(({ text }) => [...text]) });
  const short: ReportBlock[] = [
    ...found.between.length ? [{ kind: "subheading", text: "Where objects come together" } as const, lines(found.between)] : [],
    ...found.types.flatMap(({ type, objects, lines: own }) => [{ kind: "subheading", text: `${type} (${number(objects)})` } as const, lines(own)]),
  ];
  const most = (counts: readonly { name: string; count: number }[], of: number) => counts.length && of ? `${counts[0].name} (${shareText(counts[0].count, of)})` : "–";
  const kinds: ReportBlock = { kind: "table", columns: [{ header: "Kind of object" }, { header: "Objects", right: true }, { header: "Steps each", right: true }, { header: "Typically takes", right: true }, { header: "Mostly begins with" }, { header: "Mostly ends with" }],
    rows: overview.types.map(({ type, objects, eventsPerObject, starts, ends }) => [type, number(objects), number(Math.round(eventsPerObject * 10) / 10), took.has(type) ? longDuration(took.get(type)!) : "–", most(starts, objects), most(ends, objects)]) };
  const waits = overview.waits.filter(({ median }) => median > 0).slice(0, MOST_WAITS);
  const sections: ReportSection[] = [{ id: "steps", title: "Kinds of objects", blocks: [kinds] }];
  if (short.length) sections.unshift({ id: "summary", title: "In short", blocks: short });
  if (picture) sections.push({ id: "map", title: "How the objects move", blocks: [
    { kind: "text", small: true, text: ["The most frequent ways from step to step, with how many events and how often. A flow of one kind of object has its colour."] }, { kind: "picture", ...picture }] });
  if (waits.length) sections.push({ id: "waits", title: "Where objects wait", blocks: [{ kind: "table",
    columns: [{ header: "Kind of object" }, { header: "From" }, { header: "To" }, { header: "How often", right: true }, { header: "Typical wait", right: true }],
    rows: waits.map(({ type, source, target, count, median }) => [type, source, target, number(count), longDuration(median)]) }] });
  return {
    title: `${name}: object-centric report`,
    about: [[`Object-centric log with ${number(overview.events)} events and ${number(overview.objects)} objects of ${number(overview.types.length)} ${overview.types.length === 1 ? "kind" : "kinds"}`], [`Written on ${written.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`]],
    notes: "", sections,
  };
}
