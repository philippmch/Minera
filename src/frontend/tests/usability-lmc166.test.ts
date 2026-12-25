// Round LM-C166: a log people drop out of: more of them leaving early is not told as cases getting quicker.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, breakdownTable, rowReachSlices } from "../src/attribute-breakdown";
import { countTarget, runningCaseSlices, targetResultSlices, type CaseTarget } from "../src/case-target";
import { withoutPairs, type CombinedCause } from "../src/combined-causes";
import { StoppedCasesNote } from "../src/components/OpenCasesNote";
import { casesOfLogSlices } from "../src/flat-cases";
import { overviewSentences, targetSentence } from "../src/group-overview";
import { leaverSlices } from "../src/how-far";
import { changesInBrief, logChangeSlices } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { reachByValueSlices } from "../src/log-findings";
import { caseEndings, leaversNote, reachedEnd } from "../src/open-cases";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { bucketsPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import { calendarSeconds, caseDurations, durationBuckets, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, DAY = 1440 * MINUTE, START = Date.UTC(2026, 0, 5);
const NAMES = ["Quote started", "Details entered", "Price shown", "Cover chosen", "Policy issued"];
function chances(seed: number) { return () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Quotes over seven months: `more` of each hundred that see the price leave there from May on, and choosing takes `slower` times as long. */
function quotes({ more = 0, slower = 1, stops = [.12, .1, .14, .06] as readonly number[], cases = 2500 } = {}): Trace[] {
  const next = chances(11);
  return Array.from({ length: cases }, (_, index) => {
    const begun = next() * 210, late = begun > 116, form = next() < 0.5 ? "Long" : "Short", events: object[] = [];
    let at = START + begun * DAY;
    for (let step = 0; step < NAMES.length; step++) {
      events.push({ activity: step, timestamp: new Date(at).toISOString(), attributes: {} });
      if (step === NAMES.length - 1 || next() < stops[step] + (late && step === 2 ? more : 0) + (form === "Long" && step === 0 ? 0.15 : 0)) break;
      at += -Math.log(1 - next()) * [5, 12, 1440, 600][step] * MINUTE * (late && step === 2 ? slower : 1);
    }
    return { case_id: `Q${index}`, attributes: { form }, events };
  }) as unknown as Trace[];
}
const FINISHING = [.004, .004, .004, .004];
function changed(traces: readonly Trace[]) {
  const read = wholly(logCasesSlices(traces, NAMES)), overview = wholly(periodOverviewSlices(read, UTC_CLOCK, calendarSeconds));
  const changes = wholly(logChangeSlices(traces, read, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, overview));
  return { brief: changesInBrief(overview, changes, NAMES, longDuration).map(({ text }) => plainText(text)), months: overview ? overviewSentences(overview, longDuration).map(plainText) : [] };
}

describe("round LM-C166: what changed in a log people drop out of", () => {
  it("is that more of them leave, not that cases got quicker", () => {
    const { brief, months } = changed(quotes({ more: 0.25 }));
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/^Since May 2026 \d\d% of the cases go no further than “Price shown”, \d\d% before\. \d\d% get to “Policy issued”, \d\d% before\.$/);
    expect(months.join(" ")).toMatch(/Since May 2026 \d\d% of those that come to “Price shown” leave off there, \d\d% before\. \d\d% of the cases get to “Policy issued”, \d\d% before\./);
    expect([...brief, ...months].join(" ")).not.toMatch(/ less|longer|shorter/);
  });
  it("is that those who get to the end take longer, where they do", () => {
    const { brief } = changed(quotes({ slower: 2 }));
    expect(brief).toHaveLength(1);
    expect(brief[0]).toMatch(/^Since May 2026 cases that get to the end take .* longer: .* They spend .* more between “Price shown” and “Cover chosen”\.$/);
  });
  it("is both where both hold", () => {
    const { brief } = changed(quotes({ more: 0.25, slower: 2 }));
    expect(brief.some((line) => line.includes("that get to the end take"))).toBe(true);
    expect(brief.some((line) => line.includes("go no further than “Price shown”"))).toBe(true);
  });
  it("is told as ever in a log whose cases nearly all get to the end", () => {
    const { brief } = changed(quotes({ slower: 2, stops: FINISHING }).map((trace) => ({ ...trace, attributes: {} })).filter(({ events }) => events.length > 1));
    expect(brief[0]).toMatch(/^Since May 2026 cases take .* longer/);
  });
});

describe("round LM-C166: how long the cases of such a log take", () => {
  const traces = quotes({ more: 0.25 }), endings = caseEndings(traces, NAMES), durations = caseDurations(traces), buckets = durationBuckets(durations);
  const done = traces.filter(({ events }) => events.length === NAMES.length);

  it("is said of those that get to the end, the others marked in the bars", () => {
    const reached = reachedEnd(durations, buckets, endings)!;
    expect(reached.name).toBe("Policy issued");
    expect(reached.summary.count).toBe(done.length);
    expect(reached.buckets.reduce((sum, { left }) => sum + left!, 0)).toBe(reached.left);
    expect(leaversNote(reached, 60, longDuration)).toContain("the darker part of the bars; with them half of all cases are over within 1 minute.");
    // A bar for each band, and one more for each with cases that left.
    const picture = bucketsPicture(reached.buckets)!;
    expect(picture.svg.match(/<rect/g)!.length - bucketsPicture(buckets)!.svg.match(/<rect/g)!.length).toBe(reached.buckets.filter(({ left }) => left).length);
  });
  it("is said of all where cases do not leave off all along the way", () => {
    const usual = quotes({ stops: FINISHING }).map((trace) => ({ ...trace, attributes: {} }));
    const table = wholly(casesOfLogSlices(usual.filter(({ events }) => events.length > 1), NAMES));
    expect(wholly(leaverSlices(table, wholly(runningCaseSlices(table))))).toBeNull();
    expect(reachedEnd(durations, buckets, { open: null, stopped: null })).toBeNull();
  });
  it("holds only those that get to the end to a target", () => {
    const table = wholly(casesOfLogSlices(traces, NAMES)), running = wholly(runningCaseSlices(table)), target = { id: "t", seconds: 2 * 86_400, allWords: "48 hours", span: null, by: null, words: "48 hours" } satisfies CaseTarget;
    const [result] = wholly(targetResultSlices(table, [target], calendarSeconds, running)), kept = countTarget(result), late = durations.filter(({ caseId, seconds }) => seconds > 2 * 86_400 && done.some(({ case_id }) => case_id === caseId)).length;
    expect(kept.met).toBe(done.length - late);
    expect(kept.ended).toBe(true);
    expect(plainText(targetSentence(kept, target)!)).toMatch(/^\d\d% of the cases that get to the end finish within the target of 48 hours/);
  });
  it("stands beside how many with each value get there", () => {
    const breakdowns = attributeBreakdowns(traces), entry = breakdowns.find(({ key }) => key === "form")!;
    const reach = wholly(reachByValueSlices({ traces, breakdowns, activities: NAMES }, entry))!, long = entry.values.find(({ value }) => value === "Long")!;
    const own = done.filter(({ attributes }) => attributes!.form === "Long");
    expect(reach.end).toBe("Policy issued");
    expect(reach.rows.get(long)).toMatchObject({ got: own.length });
    expect(reach.rows.get(long)!.median).toBeGreaterThan(long.median!);
    const sheet = breakdownTable(entry, traces.length, null, undefined, null, reach), at = sheet.columns.findIndex(({ header }) => header === "Get to Policy issued");
    expect(sheet.columns.slice(at).map(({ header }) => header)).toEqual(["Get to Policy issued", "Share that gets to Policy issued", "Median case duration of those (hours)", "Mean case duration of those (hours)"]);
    expect([...sheet.rows].find(([value]) => value === "Long")![at]).toBe(own.length);
  });
  it("leaves out those that may still get there", () => {
    const breakdowns = attributeBreakdowns(traces), entry = breakdowns.find(({ key }) => key === "form")!, all = new Set(traces.map(({ case_id }) => case_id));
    for (const row of wholly(rowReachSlices(traces, entry, new Set(), all)).values()) expect(row).toEqual({ cases: 0, got: 0, median: null, mean: null });
  });
  it("can be taken along as a sheet from the note", () => {
    const html = renderToStaticMarkup(createElement(StoppedCasesNote, { stopped: endings.stopped! }));
    expect(html).toContain("Download how far the cases get as an Excel workbook");
  });
});

describe("round LM-C166: one finding is told once", () => {
  const pair = { causes: [{ kind: "value", key: "form", words: "“Long”" }, { kind: "value", key: "device", words: "“Phone”" }], ids: new Int32Array(), comes: { step: 2, cases: 100, held: 58, others: 900, othersHeld: 740 } } as unknown as CombinedCause;
  const value = (key: string, step: number, within?: string) => ({ key, step, ...(within ? { within: { label: within } } : {}) });
  it("not again of either of the two things that only together lead there", () => {
    const other = [value("form", 1, "device “Phone”"), value("form", 2), value("product", 2, "device “Phone”")];
    expect(withoutPairs([value("form", 2, "device “Phone”"), value("device", 2, "form “Long”"), ...other], [pair])).toEqual(other);
    expect(withoutPairs([value("form", 2, "device “Phone”")], [])).toHaveLength(1);
  });
});

describe("round LM-C166: a second long wait", () => {
  const STEPS = ["Requested", "Approved", "Parts ordered", "Parts received", "Closed"];
  const orders = (vendorSlow: number) => { const next = chances(5); return Array.from({ length: 900 }, (_, index) => {
    const routine = index % 3 === 0, vendor = ["MSC", "Fastenal", "Grainger", "Uline"][Math.floor(next() * 4)];
    let at = START + index * 0.25 * DAY;
    const events = [0, routine ? 2 : 0.2, 0.3, vendor === "MSC" ? vendorSlow : 3, 1.5].map((days, activity) => ({ activity, timestamp: new Date(at += days * (0.6 + 0.8 * next()) * DAY).toISOString(), attributes: {} }));
    return { case_id: `W${index}`, attributes: { Priority: routine ? "Routine" : "Urgent", Vendor: vendor }, events };
  }) as unknown as Trace[]; };
  const findings = (traces: Trace[]) => {
    const data = { dataset: "work.csv", trace_count: traces.length, event_count: traces.length * STEPS.length, activities: STEPS.map((name, at) => ({ name, count: traces.length, start_count: at ? 0 : traces.length, end_count: at === STEPS.length - 1 ? traces.length : 0, rework_cases: 0 })),
      edges: [], performance: { edges: [] }, variants: [{ activities: STEPS.map((_, at) => at), count: traces.length }], resources: { resources: [] }, traces } as unknown as MineraExport;
    const request: ReportRequest = { data, traces, working: { on: false, text: "" }, map: null, mapNote: null };
    return wholly(reportFindingSlices(request));
  };
  it("is told beside the first, where it is another column's and another step's", () => {
    const lines = inShort(findings(orders(5))).shown.map(({ text }) => plainText(text)).filter((line) => /typically wait|is the wait/.test(line));
    expect(lines.some((line) => /Priority “Routine” .* from “Requested” to “Approved”/.test(line))).toBe(true);
    expect(lines.some((line) => /Vendor “MSC” .* from “Parts ordered” to “Parts received”/.test(line))).toBe(true);
  });
  it("is not made up", () => {
    expect(inShort(findings(orders(3))).shown.map(({ text }) => plainText(text)).join(" ")).not.toContain("Vendor");
  });
  it("leaves the report whole", () => {
    expect(reportSections(findings(orders(6))).map(({ id }) => id)).toContain("summary");
  });
});
