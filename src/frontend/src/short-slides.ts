// Round LM-C353: the report as a presentation one can show. All of it takes 23 slides for a log of 900 claims, five of them
// called "How long cases take", and whoever had ten minutes wrote slides of their own: a finding each, its sentence on top
// and a chart of its figures. Those are made here, from what "In short" says: the key figures and how the process goes, its
// map, and then a slide a finding.

import { findingBars } from "./finding-bars";
import { inShort, inShortParts, inShortSoon, type Report, type ReportBlock, type ReportFindings, type ReportSection, type ReportText, type SummaryItem } from "./report";
import type { DurationWords } from "./report-charts";
import { findingPicture } from "./report-pictures";
import { plainText } from "./log-parts";
import { withUnits } from "./unit-words";

/** So many findings have a slide each; the others are a list on the last one. One more is not worth a list. */
const MOST = 6;
/** Rows of a table that stands for a chart, and the letters of a title that is still read at once. */
const ROWS = 8, TITLE = 175;

/** A sentence in two at a place of its plain text. */
function cutAt(text: readonly ReportText[], at: number): [ReportText[], ReportText[]] {
  const before: ReportText[] = [], after: ReportText[] = [];
  let place = 0;
  for (const run of text) {
    const words = typeof run === "string" ? run : run.b, own = (part: string): ReportText => typeof run === "string" ? part : { b: part }, cut = Math.min(words.length, Math.max(0, at - place));
    if (cut > 0) before.push(own(words.slice(0, cut)));
    if (cut < words.length) after.push(own(words.slice(cut)));
    place += words.length;
  }
  return [before, after];
}

/** What a further sentence begins with. Another word behind a short one with a full stop is a name: "R. Stein", "Dr. Falk". */
const NEXT = new Set("About Above All At Before Cases Done Half In It Most Nobody None Of Only Since So That The Then These They Those Typically With Without".split(" "));

/** A finding as a title, its first sentence, and what else it says; names in quotes may hold any signs. */
export function headlined(text: readonly ReportText[]): { title: string; rest: ReportText[] } {
  const words = plainText(text), open = words.replace(/“[^”]*”/gu, (name) => "“" + "x".repeat(name.length - 2) + "”"), end = [...open.matchAll(/(\S+)\.\s+(?=([\p{Lu}“\d]\p{L}*))/gu)].find(([, last, first]) => !/^\(?(?:\p{L}{1,4}|\S*\p{L}[.-]\S*)$/u.test(last) || NEXT.has(first));
  let at = end ? end.index + end[1].length + 1 : words.length, next = at;
  // What is set beside it by a semicolon goes below a title that is long without it.
  if (at > TITLE) { const part = open.lastIndexOf("; ", TITLE); if (part > 40) { at = part; next = part + 1; } }
  const rest = cutAt(text, next)[1], [first] = rest;
  if (first !== undefined) { const trimmed = (typeof first === "string" ? first : first.b).trimStart(), raised = trimmed.charAt(0).toLocaleUpperCase("en") + trimmed.slice(1); rest[0] = typeof first === "string" ? raised : { b: raised }; }
  return { title: withUnits(words.slice(0, at).replace(/[.;]\s*$/, "")), rest: rest.filter((run) => (typeof run === "string" ? run : run.b) !== "") };
}

/** The picture the report has for a sentence: the one that stands below it. */
function drawnBelow(sentence: string, sections: readonly ReportSection[]): ReportBlock | null {
  for (const { id, blocks } of sections) if (id !== "summary" && id !== "map") for (let at = 0; at + 1 < blocks.length; at++) {
    const block = blocks[at], next = blocks[at + 1];
    if (block.kind === "text" && next.kind === "picture" && plainText(block.text).startsWith(sentence)) return next;
  }
  return null;
}

/** Or what the report shows under the heading the finding has its figures at: a picture, or the first rows of a table. */
function shownAt(part: string | undefined, sections: readonly ReportSection[]): ReportBlock[] {
  for (const { blocks } of part ? sections : []) {
    const from = blocks.findIndex((block) => block.kind === "subheading" && block.text === part);
    if (from < 0) continue;
    for (const block of blocks.slice(from + 1)) {
      if (block.kind === "subheading") break;
      if (block.kind === "picture") return [block];
      if (block.kind === "table") return [{ ...block, rows: block.rows.slice(0, ROWS) }, ...(block.rows.length > ROWS ? [{ kind: "text" as const, small: true, text: [`The first ${ROWS} of ${block.rows.length}.`] }] : [])];
    }
  }
  return [];
}

/** A chart alone on a slide is read from the back of a room: its words are larger, where its names and figures leave room for them. */
function large(block: ReportBlock): ReportBlock {
  const chart = block.kind === "picture" && block.charts?.length === 1 ? block.charts[0] : null;
  return block.kind === "picture" && chart && chart.names.length <= 14 ? { ...block, charts: [{ ...chart, letters: chart.lying || chart.names.length <= 7 ? 1.45 : 1.2 }] } : block;
}

function findingSlide({ at, text, cases }: SummaryItem, sections: readonly ReportSection[], total: number, dayHours?: number): ReportSection {
  const { title, rest } = headlined(text), words = plainText(text), below = drawnBelow(headlinePart(words, title), sections), bars = below ? null : findingBars(words, dayHours);
  const blocks: ReportBlock[] = rest.length ? [{ kind: "text", text: rest }] : [];
  // The note stands above: a chart at the end of a slide takes the room that is left.
  if (cases) blocks.push({ kind: "text", small: true, text: [withUnits(`${cases.words.charAt(0).toLocaleUpperCase("en")}${cases.words.slice(1)}: ${cases.count.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}.`)] });
  blocks.push(...(below ? [below] : bars ? [{ kind: "picture" as const, ...findingPicture(bars, dayHours) }] : shownAt(at?.part, sections)).map(large));
  return { id: "summary", title, headline: true, blocks };
}
/** As much of a finding as the report's own sentence surely begins with. */
const headlinePart = (words: string, title: string) => words.slice(0, Math.max(40, Math.min(words.length, title.length - 20)));

/**
 * The slides of a report's findings. `items`: the lines of "In short"; `sections`: every section there is, for their
 * charts; the map and the reader's own tables come along where the report (`report.sections`) has them.
 */
export function shortReport(report: Report, { items, sections, total, title, dayHours }: { items: readonly SummaryItem[]; sections: readonly ReportSection[]; total: number; /** Where the reader gave none. */ title: string; dayHours?: number }): Report {
  const { usual, apart } = inShortParts(items), figures = sections.find(({ id }) => id === "summary")?.blocks.filter((block) => block.kind === "figures") ?? [], own = (part: ReportSection["id"]) => report.sections.filter(({ id }) => id === part);
  const each = apart.length > MOST + 1 ? apart.slice(0, MOST) : apart, others = apart.slice(each.length);
  return {
    ...report, title,
    sections: [
      { id: "summary", title: "At a glance", blocks: [...figures, ...(usual.length ? [{ kind: "list" as const, items: usual.map(({ text }) => text) }] : [])] },
      ...own("map"),
      ...each.map((item) => findingSlide(item, sections, total, dayHours)),
      ...(others.length ? [{ id: "summary" as const, title: "Also found", blocks: [{ kind: "list" as const, items: others.map(({ text }) => text) }] }] : []),
      ...own("tables"),
      // Round LM-C376: last what could be done about it.
      ...own("remedies"),
    ],
  };
}

/** The same of a log's findings. `soonOnly`: with too many steps for the others, only the lines known at once are told. */
export const shortReportOf = (findings: ReportFindings, report: Report, { soonOnly, ...more }: { sections: readonly ReportSection[]; title: string; soonOnly: boolean }): Report =>
  shortReport(report, { ...more, items: soonOnly ? inShortSoon(findings) : inShort(findings).shown, total: findings.data.trace_count, dayHours: (findings.duration as DurationWords).dayHours });
