// Round QM: "since" holds for cases still running, "In short" keeps how the process goes apart from what stands out, filtered cases beside the whole log's usual way, the groups in the report, tables to begin with.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { brokenOverTimeSlices, brokenSince, sinceShares, type BrokenPeriod } from "../src/broken-rules";
import { MET, MISSED, OPEN, RUNNING } from "../src/case-target";
import { DEFAULT_PROFILE } from "../src/clustering-workspace";
import { Parts } from "../src/components/InShort";
import { sectionsOf } from "../src/components/PageSections";
import { startTables, type Dimension } from "../src/cross-table";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupsSlices } from "../src/groups-report";
import { keepGroups, keptGroups, type KeptGroups } from "../src/kept-groups";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShortParts, REPORT_SECTIONS, type SummaryItem } from "../src/report";
import { wholly } from "../src/slices";
import type { MineraExport, ProcessTreeNode, Trace } from "../src/types";
import { unusualSoFar } from "../src/unusual-times";
import { besideWaySlices, tablePathSlices } from "../src/usual-lines";
import { SHEET_WORDS } from "../src/workbook-cover";

const DAY = 86_400_000, START = Date.UTC(2025, 0, 6, 8);
const periods = (...of: [cases: number, broken: number, open?: number][]): BrokenPeriod[] => of.map(([cases, broken, open], at) => ({ name: `Month ${at + 1}`, from: "", cases, broken, ...(open ? { open } : {}) }));

describe("since when there are more or fewer of them", () => {
  it("is not told where the cases still running may yet make up for it", () => {
    // The last two months' slow cases are not over yet.
    const over = periods([400, 48], [400, 47], [400, 49], [400, 48], [300, 8], [200, 5]);
    expect(brokenSince(over)).toBe(4);
    expect(brokenSince(over.map((period, at) => at > 3 ? { ...period, open: 60 } : period))).toBeNull();
  });
  it("is told as far as it is certain where some still run", () => {
    const more = periods([400, 20], [400, 20], [350, 120, 50], [300, 110, 100]), fewer = periods([400, 120], [400, 120], [390, 4, 10], [380, 3, 20]);
    expect(brokenSince(more)).toBe(2);
    expect(sinceShares({ periods: more, since: 2 })).toEqual({ more: true, before: "5%", after: "at least 29%" });
    expect(sinceShares({ periods: fewer, since: brokenSince(fewer) })).toEqual({ more: false, before: "30%", after: "at most 4.6%" });
    expect(sinceShares({ periods: periods([400, 20], [400, 120]), since: 1 })).toEqual({ more: true, before: "5%", after: "30%" });
    expect(sinceShares({ periods: more, since: null })).toBeNull();
  });
  it("counts the cases still running of each period apart", () => {
    const traces = Array.from({ length: 120 }, (_, index): Trace => ({ case_id: `${index}`, events: [{ activity: 0, timestamp: new Date(START + index * 2 * DAY).toISOString() }] })), table = wholly(casesOfLogSlices(traces, ["A"]));
    const met = new Int8Array(120).fill(MET), running = new Uint8Array(120);
    met[3] = MISSED; met[118] = MISSED; running.fill(RUNNING, 110);
    const so = unusualSoFar({ met } as never, running);
    // One that is off already is; one that is not yet may be.
    expect([so.met[118], so.met[119], so.met[0]]).toEqual([MISSED, OPEN, MET]);
    const over = wholly(brokenOverTimeSlices(so, table, UTC_CLOCK))!;
    expect(over.periods.reduce((sum, { cases, open = 0 }) => [sum[0] + cases, sum[1] + open], [0, 0])).toEqual([111, 9]);
  });
});

describe("in short, in two parts", () => {
  const line = (kind: string | undefined, text: string, strong?: boolean): SummaryItem => ({ at: { view: "timing", ...(kind ? { kind } : {}), ...(strong ? { strong } : {}) } as SummaryItem["at"], text: [text] });
  const usual = [line("path", "73% take the most common path."), line("wait", "Most time goes by between A and B."), line("end", "89% end with C.")], apart = Array.from({ length: 9 }, (_, at) => line("news", `Finding ${at + 1}.`));
  const page = (items: SummaryItem[], looking = false) => renderToStaticMarkup(createElement(Parts, { items, looking, hold: () => undefined, busy: false }));
  it("keeps how the process goes apart from what stands out in it", () => {
    const strong = line("end", "92% of the old tools' claims are rejected.", true);
    expect(inShortParts([usual[0], apart[0], usual[1], strong, usual[2]])).toEqual({ usual, apart: [apart[0], strong] });
  });
  it("has the first six of what stands out open", () => {
    const html = page([...usual, ...apart]);
    expect(html).toContain("What stands out"); expect(html).toContain("How it usually goes"); expect(html).toContain("Show 3 more");
    expect(html.match(/class="in-short-folded"/g)).toHaveLength(3);
    // One more is not worth a click.
    expect(page([...usual, ...apart.slice(0, 7)])).not.toContain("in-short-folded");
  });
  it("is one list where there is only one of the two", () => {
    for (const items of [usual, apart.slice(0, 3)]) expect(page(items)).not.toContain("What stands out");
    expect(page(usual, true)).toContain("Looking for what stands out");
  });
  it("is one place on the page, not three", () => {
    const asked: string[] = [];
    sectionsOf({ querySelectorAll: (selector: string) => { asked.push(selector); return []; } } as never);
    expect(asked[0]).toContain(":not(.in-short-part)");
    expect(page([...usual, ...apart]).match(/<h3 class="in-short-part"/g)).toHaveLength(2);
  });
});

describe("filtered cases beside the whole log's usual way", () => {
  const tree = { operator: "sequence", children: [0, 1].map((activity) => ({ operator: "activity", activity })) } as unknown as ProcessTreeNode;
  /** 400 cases of A, B; of those of the South every second one goes on to C, of the others one in forty. */
  const all = Array.from({ length: 400 }, (_, index): Trace => {
    const south = index % 4 === 0, more = south ? index % 8 === 0 : index % 40 === 1;
    return { case_id: `C${index}`, attributes: { Region: south ? "South" : "North" }, events: [0, 1, ...(more ? [2] : [])].map((activity, at) => ({ activity, timestamp: new Date(START + index * DAY + at * DAY / 4).toISOString() })) } as unknown as Trace;
  });
  const whole = wholly(casesOfLogSlices(all, ["A", "B", "C"])), paths = wholly(tablePathSlices(whole)), of = (shown: readonly Trace[], running = new Uint8Array(all.length)) => wholly(besideWaySlices(tree, paths, whole, running, shown));
  it("finds the paths of the cases", () => expect(paths.map(({ activities, count }) => [activities, count])).toEqual([[[0, 1], 340], [[0, 1, 2], 60]]));
  it("says how many leave it, by the paths of the whole log", () => {
    const south = all.filter((_, index) => index % 4 === 0), line = of(south)!;
    expect(plainText(line.text)).toBe("50% of the cases shown do not go the usual way of the whole log, 3.3% of the cases the filters leave out.");
    expect(line.cases!.count).toBe(50);
    expect(line.cases!.request(south).row.picked!.ids).toEqual(south.filter(({ events }) => events.length > 2).map(({ case_id }) => case_id));
  });
  it("says nothing where they do as the others, or were picked by it", () => {
    expect(of(all.slice(0, 200))).toBeNull();
    expect(of(all.filter(({ events }) => events.length > 2))).toBeNull();
    expect(of(all.filter(({ events }) => events.length === 2))).toBeNull();
  });
});

describe("the groups of similar cases in the report", () => {
  const traces = Array.from({ length: 100 }, (_, index): Trace => ({ case_id: `C${index}`, events: (index < 70 ? [0, 2] : [0, 1, 2]).map((activity, at) => ({ activity, timestamp: new Date(START + index * DAY + at * (index < 70 ? 1 : 5) * DAY).toISOString() })) }));
  const data = { source_id: "s", trace_count: 100, event_count: 230, activities: [{ name: "Order" }, { name: "Wait" }, { name: "Close" }] } as unknown as MineraExport;
  const kept = (extra: Partial<KeptGroups["form"]> = {}, fallback = false): KeptGroups => ({ fallback, form: { ...DEFAULT_PROFILE, ...extra }, analysis: { source_id: "s", cases: traces.map(({ case_id, events }, index) => ({ index, case_id, event_count: events.length })), groups: [], result: {
    family: "PROFILE_CLUSTERING", feature_names: ["event:concept:name@Order", "event:concept:name@Wait", "event:concept:name@Close"], clusters: [Array.from({ length: 30 }, (_, index) => 70 + index), Array.from({ length: 70 }, (_, index) => index)], centroids: [[1, 1, 1], [1, 0, 1]], diagnostics: {} } } as unknown as KeptGroups["analysis"] });
  const section = (groups: KeptGroups) => wholly(groupsSlices(groups, { data, traces, working: { on: false, text: "" } as never }))!;
  it("are named by what sets them apart, the largest first", () => {
    const { section: { id, title, blocks }, tables } = section(kept());
    expect([id, title]).toEqual(["groups", "Groups of similar cases"]);
    expect(blocks.map(({ kind }) => kind)).toEqual(["text", "table", "list"]);
    expect((blocks[1] as { rows: unknown[][] }).rows).toEqual([["Without “Wait”", "70", "70%", "1 day"], ["With “Wait”", "30", "30%", "10 days"]]);
    expect((blocks[2] as unknown as { items: never[] }).items.map(plainText)).toEqual([
      "Without “Wait”: “Wait” (0% of them, 100% of the others). All of them go Order → Close.", "With “Wait”: “Wait” (100% of them, 0% of the others). All of them go Order → Wait → Close."]);
    const cases = [...tables[1].rows];
    expect(cases).toHaveLength(100); expect(cases[99]).toEqual(["C99", "With “Wait”"]);
    for (const { name } of tables) expect(SHEET_WORDS[name as keyof typeof SHEET_WORDS]).toBeTruthy();
  });
  it("say what the cases were compared by", () => {
    const intro = (groups: KeptGroups) => plainText((section(groups).section.blocks[0] as unknown as { text: never }).text);
    expect(intro(kept())).toContain("similar values in their columns");
    expect(intro(kept({ eventStrings: "concept:name" }))).not.toContain("columns");
    expect(intro(kept({}, true))).not.toContain("columns");
  });
  it("have a place in the report, and are kept for these cases only", () => {
    const ids: string[] = REPORT_SECTIONS.map(({ id }) => id);
    expect(ids.indexOf("groups")).toBe(ids.indexOf("differences") + 1);
    const groups = kept();
    keepGroups(data, groups);
    expect(keptGroups(data)!.analysis).toBe(groups.analysis);
    expect(keptGroups({ ...data })).toBeNull();
    data.source_id = "other"; expect(keptGroups(data)).toBeNull(); data.source_id = "s";
  });
});

describe("tables to begin with", () => {
  const dimension = (id: string, name: string, groups = 4) => ({ id, name, label: name, head: id.startsWith("case:") ? "Columns" : "Time", groups: Array.from({ length: groups }, (_, at) => ({ name: { short: `${at}` } })) }) as unknown as Dimension;
  it("ask only for what the log has", () => {
    expect(startTables([], { people: false, steps: 5 })).toEqual([]);
    expect(startTables([], { people: true, steps: 5 }).map(({ label, spec }) => [label, spec])).toEqual([["Who does which step", { count: "steps", rows: "step:who", columns: "step:name", show: "steps" }]]);
    const asked = startTables([dimension("started:month", "month started"), dimension("end", "how they end")], { people: false, steps: 5 }).map(({ label }) => label);
    expect(asked).toContain("How many cases and how long, by month started"); expect(asked).toContain("How they end, by month started");
    expect(asked).not.toContain("Who does which step");
  });
});
