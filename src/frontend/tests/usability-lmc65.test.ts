import { describe, expect, it } from "vitest";
import { archiveEntries, extractEntry } from "../src/zip-archive";
import { farDaysText, leadsOn, mainDifference, pathWords, repeatedSteps, reportAbout, reportMapNote, reportSections, shareCell, shareText, spanWords, variantsCovering, type Report } from "../src/report";
import { pageMap, reportFindingSlices, reportTables, type ReportRequest } from "../src/report-findings";
import { noteParagraphs, reportHtml } from "../src/report-html";
import { reportDocument, reportDocx } from "../src/report-docx";
import { bucketsPicture, mapPicture } from "../src/report-pictures";
import type { GraphLayout } from "../src/layout";
import { durationStandOuts, attributeBreakdowns } from "../src/attribute-breakdown";
import { dashedDate, milestoneColumns, milestonePlan, milestoneText, isFillerDate, withMilestoneSteps } from "../src/csv-milestones";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { farDates } from "../src/far-dates";
import { buildDottedChart } from "../src/dotted-chart";
import { nearTimeFrame } from "../src/components/FarDatesNote";
import { UTC_CLOCK } from "../src/log-clock";
import { caseEndings } from "../src/open-cases";
import { durationBuckets } from "../src/timing-overview";
import { workOverTime, workSplit } from "../src/work-over-time";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

// Round LM-C65: the main findings of a log as one document.

const NAMES = ["Receive <order>", "Check & pack", "Ship"];
const HOUR = 3_600_000, START = Date.UTC(2025, 2, 3, 8);
const stamp = (ms: number) => new Date(ms).toISOString();

/** 40 cases a day apart; every fourth, of the "Partner" channel, is checked twice and waits a week for shipping, the others two hours. */
const traces: Trace[] = Array.from({ length: 40 }, (_, i) => {
  const at = START + i * 24 * HOUR, slow = i % 4 === 0, event = (activity: number, time: number, resource: string) => ({ activity, timestamp: stamp(time), resource });
  return { case_id: `O-${i}`, attributes: { channel: slow ? "Partner" : "Web" },
    events: [event(0, at, "ana"), event(1, at + HOUR, "ben"), ...(slow ? [event(1, at + 2 * HOUR, "ben")] : []), event(2, at + (slow ? 170 : 3) * HOUR, "ana")] };
}) as unknown as Trace[];
const stats = (hours: number, count: number) => ({ count, min: hours * 3600, max: hours * 3600, mean: hours * 3600, median: hours * 3600, stdev: 0, total: hours * 3600 * count });
const data = {
  dataset: "orders.csv", trace_count: 40, event_count: 130,
  activities: [{ name: NAMES[0], count: 40, start_count: 40, end_count: 0, rework_cases: 0 }, { name: NAMES[1], count: 50, start_count: 0, end_count: 0, rework_cases: 10 }, { name: NAMES[2], count: 40, start_count: 0, end_count: 40, rework_cases: 0 }],
  edges: [{ source: 0, target: 1, count: 40 }, { source: 1, target: 2, count: 40 }, { source: 1, target: 1, count: 10 }],
  variants: [{ activities: [0, 1, 2], count: 30, duration: stats(3, 30) }, { activities: [0, 1, 1, 2], count: 10, duration: stats(170, 10) }],
  performance: { timed_traces: 40, case_duration: stats(3, 40), activities: [], edges: [{ source: 0, target: 1, stats: stats(1, 40) }, { source: 1, target: 2, stats: { ...stats(2, 40), total: 1740 * 3600 } }] },
  resources: { resources: [{ name: "ana", event_count: 80 }, { name: "ben", event_count: 50 }] }, traces,
} as unknown as MineraExport;
const layout: GraphLayout = {
  nodes: NAMES.map((name, id) => ({ id, name, lines: [name], count: 40, x: 0, y: id * 120, w: 140, h: 46 })), terminals: [{ id: -1, label: "START", x: 0, y: -80, w: 64, h: 24 }],
  edges: [{ key: "0>1", source: 0, target: 1, count: 40, back: false, path: "M 0 23 C 0 50, 0 70, 0 97", headPoints: "0,97 -3,90 3,90", label: { x: 7, y: 60 }, width: 5.5, opacity: 0.95 }],
  fit: { x: -130, y: -150, w: 260, h: 480 }, showLabels: true,
};
const request: ReportRequest = { data, traces, working: { on: false, text: "" }, map: mapPicture(layout), mapNote: null };
const findings = (more: Partial<ReportRequest> = {}) => wholly(reportFindingSlices({ ...request, ...more }));
const words = (value: unknown): string => typeof value === "string" ? value : Array.isArray(value) ? value.map(words).join("") : value && typeof value === "object" && "b" in value ? String(value.b) : "";
const listOf = (sections: ReturnType<typeof reportSections>, id: string) => sections.find((section) => section.id === id)!.blocks.flatMap((block) => block.kind === "list" ? block.items.map(words) : []);
const report = (more: Partial<Report> = {}): Report => ({ title: "Orders: Q1 & Q2", about: reportAbout(findings(), "orders.csv", new Date(2025, 5, 2, 12)), notes: "", sections: reportSections(findings()), ...more });
/** Every tag closed in order, every & and < escaped; the names of the elements, in order. */
function elements(xml: string): string[] {
  const names: string[] = [], open: string[] = [];
  for (const [piece, close, name, rest] of xml.replace(/^<\?xml[^>]*\?>|<!doctype html>|<style>[^<]*<\/style>/gi, "").matchAll(/<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"<]*")*\s*\/?)>|[^<]+|</g)) {
    if (name === undefined) { expect(piece).not.toMatch(/<|&(?!amp;|lt;|gt;|quot;)/); continue; }
    expect(rest).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
    if (close) expect(open.pop()).toBe(name);
    else { names.push(name); if (!rest.endsWith("/") && name !== "meta") open.push(name); }
  }
  expect(open).toEqual([]);
  return names;
}
const texts = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, "g"))].map((match) => match[1]);
const many = (list: readonly string[], name: string) => list.filter((item) => item === name).length;

describe("round LM-C65: what the report says", () => {
  it("sums the log up in sentences", () => {
    expect(listOf(reportSections(findings()), "summary")).toEqual([
      "40 cases with 130 events from 3 March 2025 to 15 April 2025, going through 3 different steps.",
      "Half the cases finish within 3 hours, nine in ten within 7.1 days; the longest took 7.1 days.",
      "75% of the cases take the most common path (Receive <order> → Check & pack → Ship); the others all take the same other path.",
      "25% of the cases do a step more than once, most often “Check & pack” (10 cases).",
      "Cases spend most time between “Check & pack” and “Ship”: typically 2 hours, 98% of all the time between steps.",
      "Cases with channel “Partner” take longer: typically 7.1 days, the others 3 hours. Most of that is the wait from “Check & pack” to “Ship”: 7 days, the others 2 hours.",
    ]);
  });

  it("says how many cases get to the end where most leave off (round LM-C87)", () => {
    const stopped = { ids: Array.from({ length: 25 }, (_, i) => `O-${i}`), steps: [{ activity: 1, name: "Check & pack", cases: 25, goOn: 0.9, within: 60 }], usual: ["Ship"], median: 60, finishedMedian: 120, allMedian: 60, othersMedian: 120, total: 40, finished: 15 };
    const summary = listOf(reportSections({ ...findings(), endings: { open: null, stopped } }), "summary");
    expect(summary).toContain("15 of 40 cases (38%) end with “Ship”; the others leave off earlier, most often at “Check & pack” (25).");
    expect(summary.join(" ")).not.toContain("long before the log ends");
  });

  it("keeps the sections in order and leaves out those with nothing to say", () => {
    expect(reportSections(findings()).map((section) => section.id)).toEqual(["summary", "map", "variants", "durations", "waits", "differences", "work", "steps", "resources"]);
    const bare = { ...data, resources: undefined, performance: undefined } as unknown as MineraExport;
    const untimed = traces.map((trace) => ({ ...trace, attributes: {}, events: trace.events.map(({ activity }) => ({ activity })) })) as unknown as Trace[];
    expect(reportSections(findings({ data: { ...bare, traces: untimed }, traces: untimed, map: null })).map((section) => section.id)).toEqual(["summary", "variants", "steps"]);
  });

  it("says when it covers a part of the log, and counts working hours when the views do", () => {
    const part = findings({ filters: ["only cases with channel “Web”"], allCases: 90 });
    expect(reportAbout(part, "orders.csv", new Date(2025, 5, 2, 12)).map(words)).toEqual([
      "orders.csv · 3 March 2025 to 15 April 2025 · written on 2 June 2025", "A part of the log: 40 of 90 cases, only cases with channel “Web”."]);
    const working = reportSections(findings({ working: { on: true, text: "Mon-Fri 09:00-17:00" } }));
    expect(JSON.stringify(working.find((section) => section.id === "durations"))).toContain("Durations count working hours only (Mon-Fri 09:00-17:00).");
    // The variants' durations are the calendar's: left out then.
    expect(JSON.stringify(working.find((section) => section.id === "variants"))).not.toContain("Typical duration");
  });

  it("hands over the figures behind its sections, every row", () => {
    const tables = reportTables(request, findings(), new Set(["map", "variants", "durations", "waits", "differences", "work", "steps", "resources"]));
    expect(tables.map((table) => [table.name, [...table.rows].length])).toEqual([["Activities", 3], ["Paths", 3], ["Variants", 2], ["Cases", 40], ["Time at each step", 2], ["Waits", 2], ["Longer or shorter cases", 1], ["Longer or shorter by step", 1], ["Longer or shorter waits", 1], ["Work per day", 44], ["Resources", 2]]);
    expect(reportTables(request, findings(), new Set(["summary"]))).toEqual([]);
  });

  it("words shares, long paths and what the map leaves off", () => {
    expect([shareText(1, 1000), shareText(999, 1000), shareText(1, 2), shareText(5, 5), shareText(0, 5), shareText(1, 0)]).toEqual(["under 1%", "over 99%", "50%", "100%", "0%", "0%"]);
    expect(pathWords(["A", "A", "A", "B"])).toBe("A (3×) → B");
    expect(pathWords([..."ABCDEFGHIJ"], 6)).toBe("A → B → C → … 5 more … → I → J");
    expect(variantsCovering(data, 0.75)).toBe(1);
    expect(repeatedSteps([{ steps: [0, 1, 0, 1, 1], cases: 3 }, { steps: [1, 1], cases: 2 }, { steps: [0], cases: 9 }], ["A", "B"])).toEqual({ cases: 5, step: "B", stepCases: 5 });
    expect(repeatedSteps([{ steps: [0, 1], cases: 3 }], ["A", "B"])).toBeNull();
    expect(reportMapNote({ shown: new Set(["a", "b"]), total: 9 }, { shown: 4, total: 4 })).toBe("Shown: the 2 of 9 arrows taken most.");
    expect(reportMapNote({ shown: new Set(["a"]), total: 1 }, { shown: 4, total: 4 })).toBeNull();
  });
});

describe("round LM-C65: the report's files", () => {
  it("writes a page that needs nothing else and escapes the log's names", () => {
    const html = reportHtml(report({ notes: "First line\nsecond <line>\n\nNext part" }));
    elements(html);
    expect(texts(html, "title")).toEqual(["Orders: Q1 &amp; Q2"]);
    expect(texts(html, "h2")).toEqual(["In short", "Process map", "Most common paths", "How long cases take", "Where the time goes", "What cases differ by", "Work over time", "Steps", "Who does the work"]);
    expect(html).toContain(`<p class="notes">First line\nsecond &lt;line&gt;</p><p class="notes">Next part</p>`);
    expect(html).toContain("Receive &lt;order&gt;");
    expect(html.replace(/xmlns="[^"]*"/g, "")).not.toMatch(/(src|href)=|url\(|https?:/);
    expect(noteParagraphs("  \n\n ")).toEqual([]);
  });

  it("draws the map and the durations as pictures of their own", () => {
    const map = mapPicture(layout).svg;
    elements(map);
    expect(map).toContain(`viewBox="-130 -150 260 480"`);
    expect(texts(map, "text")).toEqual(["Start", "Receive &lt;order&gt;", "40", "Check &amp; pack", "40", "Ship", "40", "40"]);
    expect(bucketsPicture([])).toBeNull();
    expect(many(elements(bucketsPicture([{ label: "0 – 1 h", from: 0, to: 3600, count: 4 }])!.svg), "rect")).toBe(1);
  });

  it("writes a Word document with headings, tables and its pictures", async () => {
    const { xml, pictures, charts } = reportDocument(report({ notes: "A note" })), found = elements(xml);
    expect(xml.match(/<w:pStyle w:val="Heading1"\/>/g)).toHaveLength(9);
    // Round LM-C245: the charts are Word's own, the map a picture.
    expect([pictures.length, charts.length]).toEqual([1, 3]);
    expect(many(found, "w:drawing")).toBe(4);
    for (const [table] of xml.matchAll(/<w:tbl>.*?<\/w:tbl>/gs)) {
      const columns = table.split("<w:gridCol ").length;
      for (const [line] of table.matchAll(/<w:tr>.*?<\/w:tr>/gs)) expect(line.split("<w:tc>").length).toBe(columns);
    }
    const file = new File([await reportDocx(report(), async () => new Uint8Array([137, 80, 78, 71]))], "report.docx");
    const entries = await archiveEntries(file);
    expect(entries.map((entry) => entry.path)).toEqual(["[Content_Types].xml", "_rels/.rels", "docProps/core.xml", "word/document.xml", "word/styles.xml", "word/numbering.xml", "word/footer1.xml", "word/_rels/document.xml.rels", ...[1, 2, 3].flatMap((at) => [`word/charts/reportChart${at}.xml`, `word/charts/_rels/reportChart${at}.xml.rels`, `word/embeddings/reportFigures${at}.xlsx`]), "word/media/picture1.png"]);
    for (const entry of entries.filter((item) => !/\.(png|xlsx)$/.test(item.path))) elements(await (await extractEntry(file, entry)).text());
  });
});

describe("round LM-C65: how the report reads", () => {
  it("names a log's time frame by its days, with times only where it lasts a day or two", () => {
    expect(spanWords(UTC_CLOCK, [START, START + 90 * 24 * HOUR], false)).toBe("from 3 March 2025 to 1 June 2025");
    expect(spanWords(UTC_CLOCK, [START, START + 5 * HOUR], false)).toBe("from 2025-03-03 08:00 UTC to 2025-03-03 13:00 UTC");
    expect(spanWords(UTC_CLOCK, [Date.UTC(2025, 2, 3), Date.UTC(2025, 2, 3)], true)).toBe("on 3 March 2025");
  });

  it("sums up with the difference that concerns the most time, and small shares short in tables", () => {
    const item = (label: string, cases: number, median: number) => ({ label, cases, median, othersMedian: 3600 }) as unknown as Parameters<typeof mainDifference>[0][number];
    expect(mainDifference([item("rare", 10, 90_000), item("common", 400, 20_000)])?.label).toBe("common");
    expect(mainDifference([])).toBeUndefined();
    expect([shareCell(1, 1000), shareCell(1, 4)]).toEqual(["<1%", "25%"]);
  });

  it("keeps a heading and its line with the picture or table they lead to", () => {
    const text = { kind: "text" as const, text: ["a"] };
    expect([leadsOn([text, { kind: "list", items: [] }], 0), leadsOn([text, text], 0), leadsOn([text], 0)]).toEqual([true, false, false]);
    const html = reportHtml(report());
    expect(html).toMatch(/<section><div class="together"><h2>Process map<\/h2><p class="small lead">/);
    expect(html).toMatch(/<div class="together"><h3>Cases in progress<\/h3><div class="picture">/);
  });

  it("draws the map with as many steps as a page can show", () => {
    const steps = 12, wide = { ...data, activities: Array.from({ length: steps }, (_, i) => ({ name: `Step ${i}`, count: 100 - i, start_count: i ? 0 : 1, end_count: i === steps - 1 ? 1 : 0 })),
      edges: Array.from({ length: steps - 1 }, (_, i) => ({ source: i, target: i + 1, count: 50 - i })) } as unknown as MineraExport;
    const shown = (shape: MineraExport, hidden?: ReadonlySet<number>) => shape.activities.length - (hidden?.size ?? 0);
    const build = (perStep: number) => (shape: MineraExport, hidden?: ReadonlySet<number>) => ({ ...layout, fit: { x: 0, y: 0, w: perStep * shown(shape, hidden), h: 400 } });
    expect(pageMap(wide, build(50)).note).toBeNull();
    const cut = pageMap(wide, build(150));
    expect(cut.layout.fit.w).toBe(900);
    expect(cut.note).toMatch(/^Shown: the 6 of 12 steps/);
    // Never fewer than five steps, however wide they are.
    expect(pageMap(wide, build(5000)).layout.fit.w).toBe(25_000);
  });

  it("names a value once when nearly the same cases hold it on several steps", () => {
    const cases = Array.from({ length: 80 }, (_, i) => {
      const at = START + i * 24 * HOUR, high = i % 4 === 0, event = (activity: number, time: number) => ({ activity, timestamp: stamp(time), attributes: { urgency: high ? "high" : i % 2 ? "low" : "normal" } });
      return { case_id: `T-${i}`, attributes: {}, events: [event(0, at), ...(i === 0 ? [] : [event(1, at + HOUR)]), event(2, at + (high ? 90 + i % 7 : 9 + i % 5) * HOUR)] };
    }) as unknown as Trace[];
    const found = durationStandOuts(cases, attributeBreakdowns(cases), NAMES).filter((item) => item.key === "urgency" && item.value === "high");
    expect(found).toHaveLength(1);
  });

  it("has no table of common paths where no two cases take the same", () => {
    const single = { ...data, variants: data.variants.map((variant) => ({ ...variant, count: 1 })) };
    expect(reportSections(findings({ data: single })).map((section) => section.id)).not.toContain("variants");
  });
});

describe("round LM-C65: dates far from all the others", () => {
  /** 100 cases of three steps; every fifth ends on 9999-12-31, one began on 1900-01-01. */
  const far: Trace[] = Array.from({ length: 100 }, (_, i) => {
    const at = START + i * 12 * HOUR, event = (activity: number, timestamp: string) => ({ activity, timestamp, resource: "ana" });
    return { case_id: `C-${i}`, attributes: {}, events: [event(0, i === 7 ? "1900-01-01T00:00:00Z" : stamp(at)), event(1, stamp(at + 5 * HOUR)), event(2, i % 5 === 0 ? "9999-12-31T00:00:00Z" : stamp(at + 30 * HOUR))] };
  }) as unknown as Trace[];
  const last = START + 99 * 12 * HOUR + 30 * HOUR;

  it("are found, whatever their share, when they are fillers, and few when they are years like any other", () => {
    const found = farDates(far)!;
    expect(found).toMatchObject({ within: [START, last], events: 21 });
    expect(found.cases).toHaveLength(21);
    expect(farDaysText(found)).toBe("31 December 9999 (20 events), 1 January 1900 (1)");
    expect(nearTimeFrame(found, UTC_CLOCK)).toEqual({ from: "2025-03-03T08:00", to: "2025-04-23T02:00" });
    const dated = (year: number, every: number) => farDates(traces.concat(traces.map((trace) => ({ ...trace, case_id: `${trace.case_id}b` }))).map((trace, i) => i % every ? trace : { ...trace, events: [{ ...trace.events[0], timestamp: `${year}-03-04T10:00:00Z` }, ...trace.events.slice(1)] }));
    expect(dated(2005, 79)).toMatchObject({ events: 2 });
    // An older batch of cases is a part of the log; a log of 1970 (relative times) or of another century is one of its own.
    expect(dated(2005, 4)).toBeNull();
    expect(farDates(traces)).toBeNull();
    const moved = (years: number) => traces.map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, timestamp: event.timestamp!.replace(/^2025/, String(2025 + years)) })) }));
    expect(farDates([...moved(150), ...moved(170).slice(0, 5)])).toBeNull();
  });

  it("neither stretch the charts nor end the log", () => {
    const { within } = farDates(far)!;
    expect(workOverTime(far, undefined, UTC_CLOCK)!.period).toBe("month");
    const work = workOverTime(far, undefined, UTC_CLOCK, within)!;
    expect([work.period, work.buckets.length, work.cases, work.buckets.reduce((sum, bucket) => sum + bucket.events, 0)]).toEqual(["day", 52, 100, 279]);
    expect(workSplit(far, work, { kind: "resource" }, NAMES, UTC_CLOCK, undefined, within).totals).toEqual([{ events: 279, cases: 100 }]);
    const chart = buildDottedChart(far, "start", within);
    expect([chart.minTime, chart.maxTime, chart.events.length]).toEqual([START, last, 279]);
    // The log ends with its last near date: the cases without their last step stopped at "Check & pack" before it, none was running since 1900.
    const { open, stopped } = caseEndings(far, NAMES);
    expect(open).toBeNull();
    expect(stopped!.ids).toEqual(far.filter((_, i) => i % 5 === 0).map((trace) => trace.case_id));
    expect(caseEndings(far, NAMES, [Date.UTC(1900, 0, 1), Date.UTC(9999, 11, 31)])).toEqual({ open, stopped });
  });

  it("are said in the report", () => {
    const found = findings({ traces: far, data: { ...data, traces: far, trace_count: 100, event_count: 300 } });
    expect(listOf(reportSections(found), "summary").slice(0, 2)).toEqual([
      "100 cases with 300 events from 3 March 2025 to 23 April 2025, going through 3 different steps.",
      "21 events are dated far from all the others: 31 December 9999 (20 events), 1 January 1900 (1). Their 21 cases read much too long."]);
  });

  it("leave the durations' bands readable", () => {
    const durations = [...Array.from({ length: 90 }, (_, i) => ({ caseId: `a${i}`, seconds: 3600 * (30 + i), events: 3 })), ...Array.from({ length: 10 }, (_, i) => ({ caseId: `b${i}`, seconds: 4e9, events: 3 }))];
    expect(durationBuckets(durations).filter((bucket) => bucket.count).map((bucket) => [bucket.label, bucket.count])).toEqual([["1 day – 1 week", 90], ["over 1 year", 10]]);
  });

  it("make no step in a table of one row per case", () => {
    expect(["1900-01-01", "31.12.9999", "0000-00-00", "1970-01-01 00:00:00", "0001-01-01T00:00:00", "2099-12-31", "00000000", "99991231"].map((text) => isFillerDate(text))).toEqual(Array(8).fill(true));
    expect(["2025-01-01", "1970-02-01", "2099-01-05", "21.09.2025", "20240704", "4500000123"].map((text) => isFillerDate(text))).toEqual(Array(6).fill(false));
    const names = ["Contract", "Region", "Signed on", "Approved on", "Closed on"];
    const rows = Array.from({ length: 12 }, (_, i) => [`C${String(i).padStart(4, "0")}`, "NESW"[i % 4], `2025-01-${10 + i}`, i % 3 ? `2025-02-${10 + i}` : "1900-01-01", i % 2 ? "9999-12-31" : `2025-03-${10 + i}`]);
    const columns = milestoneColumns(names, rows)!;
    expect(columns).toMatchObject({ caseColumn: "Contract", fillers: true, dates: [{ filled: 12 }, { filled: 8 }, { filled: 6 }] });
    const steps = ["Signed on", "Approved on", "Closed on"];
    expect(milestoneText(columns, steps)).toContain("A date that stands for none yet (such as 1900-01-01 or 9999-12-31) makes no step.");
    const text = withMilestoneSteps([names, ...rows.slice(0, 2)].map((row) => row.join(",")).join("\n"), ",", milestonePlan(names, columns, steps));
    expect(text.trim().split("\n")).toEqual(["Contract,Region,Activity,Timestamp", "C0000,N,Signed,2025-01-10", "C0000,N,Closed,2025-03-10", "C0001,E,Signed,2025-01-11", "C0001,E,Approved,2025-02-11"]);
  });

  it("reads SAP's dates in eight digits as steps, written with dashes", () => {
    const names = ["Einkaufsbeleg", "Werk", "Belegdatum", "Lieferdatum", "Nettowert"];
    const rows = Array.from({ length: 10 }, (_, i) => [`450000000${i}`, i % 2 ? "1000" : "2000", `202407${10 + i}`, i % 2 ? "00000000" : `202408${10 + i}`, `${i}99,00`]);
    const columns = milestoneColumns(names, rows)!;
    expect(columns).toMatchObject({ caseColumn: "Einkaufsbeleg", fillers: true, dates: [{ name: "Belegdatum", step: true }, { name: "Lieferdatum", step: true, filled: 5 }] });
    const text = withMilestoneSteps([names, ...rows.slice(0, 2)].map((row) => row.join(";")).join("\n"), ";", milestonePlan(names, columns, ["Belegdatum", "Lieferdatum"]));
    expect(text.trim().split("\n").slice(1)).toEqual(["4500000000;2000;099,00;Belegdatum;2024-07-10", "4500000000;2000;099,00;Lieferdatum;2024-08-10", "4500000001;1000;199,00;Belegdatum;2024-07-11"]);
    // Order numbers of eight digits are none.
    expect([dashedDate("20240704"), dashedDate("20241304"), dashedDate("45000001")]).toEqual(["2024-07-04", null, null]);
  });

  it("reads SAP's field names: the document as the case, its date and time of day joined", () => {
    const names = ["VBELN", "VORGANG", "ERDAT", "ERZET", "ERNAM", "NETWR"];
    const rows = Array.from({ length: 12 }, (_, i) => [String(80000000 + Math.floor(i / 3)), ["Auftrag angelegt", "Lieferung", "Faktura"][i % 3], `202402${10 + i}`, i % 2 ? "081348" : "161502", "KRAUS", "300,00"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "VBELN", activityColumn: "VORGANG", resourceColumn: "ERNAM" });
    expect(splitDateTimeColumns(names, rows)).toEqual({ date: "ERDAT", time: "ERZET", name: "ERDAT ERZET" });
  });
});
