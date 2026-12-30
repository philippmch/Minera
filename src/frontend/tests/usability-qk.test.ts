// Round QK: Behavior opens on the cases with unusual times, a thicket of a model on its main paths, and the report can hold the cases that leave the usual way.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MET, MISSED } from "../src/case-target";
import { modelFlow } from "../src/components/FlowDiagram";
import { ReportView } from "../src/components/ReportView";
import { timesAverage, UnusualTimes } from "../src/components/UnusualTimes";
import { keepCheck, keptCheck, pathsModelName } from "../src/kept-checks";
import { dataClock } from "../src/log-clock";
import { modelPaths, openingPaths } from "../src/model-paths";
import type { ReportSection } from "../src/report";
import { wholly } from "../src/slices";
import type { AlignmentMove, Alignments, MineraExport, ProcessTreeNode, Trace } from "../src/types";
import { unusualAsRule, unusualCases, unusualRows, unusualStepSlices, unusualTables, unusualTimeSlices, unusualWords, type UnusualTime } from "../src/unusual-times";
import { checkUsualWay, usualWayChecked, usualWayDiagram, usualWaySlices, usualWayTitle, withUsualWay } from "../src/usual-way";
import { sheetWords } from "../src/workbook-cover";
import answer from "./fixtures/usability-qi-common-paths.json";

const HEAD = "case,from,to,time_seconds,typical_seconds,standard_deviation_seconds,standard_deviations_away\n";
const time = (caseId: string, from: string, to: string, seconds: number, average: number, away = 4): UnusualTime => ({ caseId, from, to, seconds, average, away });

describe("unusual times", () => {
  it("are read from the server's list, whatever the names hold", () => {
    expect(wholly(unusualTimeSlices(`${HEAD}7,Pack,Ship,900,100,10,80\n"a ""b"", c","Pack\nit",Ship,5,100.5,10,9.5`))).toEqual([time("7", "Pack", "Ship", 900, 100, 80), time('a "b", c', "Pack\nit", "Ship", 5, 100.5, 9.5)]);
    expect(wholly(unusualTimeSlices(HEAD))).toEqual([]);
    expect(unusualRows({ pairs: [{ unusual: { longer: 2, shorter: 1 } }, {}, { unusual: { longer: 4, shorter: 0 } }] } as never)).toBe(7);
  });
  it("are told between the steps where the time went, not for every pair around them", () => {
    const steps = wholly(unusualStepSlices([time("1", "A", "C", 1_100, 200), time("1", "A", "D", 1_200, 300), time("1", "B", "C", 1_000, 100), time("1", "B", "D", 1_100, 200)]));
    expect(steps.map(({ from, to }) => [from, to])).toEqual([["B", "C"]]);
    // Two waits that are each half of nothing: the pair around them is what is off.
    expect(wholly(unusualStepSlices([time("1", "A", "C", 1_100, 200), time("1", "A", "B", 300, 100)])).map(({ to }) => to).sort()).toEqual(["B", "C"]);
    // Steps done at one time: one of them stands for both.
    expect(wholly(unusualStepSlices([time("1", "A", "C", 1_000, 200), time("1", "B", "C", 1_000, 100)]))).toHaveLength(1);
  });
  const steps = wholly(unusualStepSlices([time("1", "Pack", "Ship", 1_000, 100, 5), time("2", "Pack", "Ship", 2_000, 100, 9), time("3", "Ship", "Pay", 10, 500, 4)]));
  it("have their cases, those furthest off first", () => {
    expect(steps.map(({ longer, shorter, times }) => [longer, shorter, times.map(({ caseId }) => caseId)])).toEqual([[2, 0, ["2", "1"]], [0, 1, ["3"]]]);
    expect([...unusualCases(steps)].sort()).toEqual(["1", "2", "3"]);
    expect(steps.map(unusualWords)).toEqual(["cases that take far longer from “Pack” to “Ship”", "cases that take far shorter from “Ship” to “Pay”"]);
    const rule = unusualAsRule(new Set(["2"]), [{ case_id: "1" }, { case_id: "2" }]);
    expect([[...rule.met], rule.broken, rule.kept]).toEqual([[MET, MISSED], [1], { met: 1, missed: 1 }]);
    expect([timesAverage(1_700, 100), timesAverage(150, 100), timesAverage(50, 100), timesAverage(5, 0)]).toEqual(["17 times the average", "1.5 times the average", "50% of the average", ""]);
  });
  it("go into a workbook, with a line on its cover", () => {
    const tables = unusualTables(steps);
    expect([...tables[0].rows][0]).toEqual(["Pack", "Ship", 2, 0, 100 / 3600, 2_000 / 3600, "2"]);
    expect([...tables[1].rows]).toHaveLength(3);
    for (const table of tables) expect(sheetWords(table)).toBeTruthy();
  });
  it("lead the page with how many cases it is", () => {
    const given = { found: { cases: 300, flagged: 3 }, whole: false, pending: false, zeta: 3, onZeta: () => {}, listing: false, onDownload: () => {} };
    const html = renderToStaticMarkup(createElement(UnusualTimes, { ...given, steps }));
    expect(html).toContain("<h2>1% of the cases take far longer or shorter between two steps than usual</h2>");
    expect(html).toContain("Pack → Ship");
    expect(html).not.toContain("Show the cases");
    expect(renderToStaticMarkup(createElement(UnusualTimes, { ...given, steps: [], found: { cases: 300, flagged: 0 } }))).toContain("No case has an unusual time between two steps");
  });
});

const NAMES = ["Received", "Checked", "Paid"], TREE = { operator: "sequence", children: [0, 1, 2].map((activity) => ({ operator: "activity", activity })) } as ProcessTreeNode;
const PATHS: [number[], number][] = [[[0, 1, 2], 90], [[0, 2], 6], [[0, 1, 1, 2], 4]];
const traces: Trace[] = PATHS.flatMap(([steps, count], path) => Array.from({ length: count }, (_, at) => ({ case_id: `c${path}-${at}`, events: steps.map((activity, step) => ({ activity, timestamp: `2024-0${1 + at % 9}-0${1 + step}T08:00:00Z` })) }))) as unknown as Trace[];
const log = () => ({ dataset: "claims.csv", trace_count: 100, event_count: 298, activities: NAMES.map((name) => ({ name, count: 100, start_count: name === "Received" ? 100 : 0, end_count: name === "Paid" ? 100 : 0 })), edges: [[0, 1, 94], [1, 2, 94], [0, 2, 6]].map(([source, target, count]) => ({ source, target, count })), variants: PATHS.map(([activities, count]) => ({ activities, count })), traces, source_id: "7" }) as unknown as MineraExport;
const moves = (words: string): AlignmentMove[] => words.split(" ").map((word) => ({ type: word[0] === "+" ? "log" : word[0] === "-" ? "model" : "sync", activity: Number(word.replace(/[+-]/, "")) })) as unknown as AlignmentMove[];
const alignments = { computed: true, trace_count: 100, variants: [["0 1 2", 90], ["0 -1 2", 6], ["0 1 +1 2", 4]].map(([words, count]) => ({ activities: moves(String(words)).filter(({ type }) => type !== "model").map(({ activity }) => activity), moves: moves(String(words)), count, fitness: 1, cost: 0 })) } as unknown as Alignments;
const words = ({ blocks }: ReportSection) => blocks.flatMap((block) => block.kind === "text" ? [block.text] : block.kind === "list" ? block.items : []).map((parts) => [parts].flat().map((part) => typeof part === "string" ? part : (part as { b: string }).b).join(""));

describe("Process models", () => {
  const offered = modelPaths(log());
  it("open on the main paths where every path makes a thicket, unless another was chosen", () => {
    expect(offered.map(({ label }) => label)).toEqual(["Every path", "Main paths"]);
    expect([openingPaths(offered, 3, null), openingPaths(offered, 33, null)?.label, openingPaths(offered, 33, "Every path"), openingPaths(offered, 3, "Main paths")?.label, openingPaths([], 33, null)]).toEqual([null, "Main paths", null, "Main paths", null]);
  });
});

describe("the report's cases that go another way", () => {
  afterEach(() => vi.unstubAllGlobals());
  const way = async (data: MineraExport) => {
    vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => new Response(JSON.stringify({ ...answer, input_context: { ...answer.input_context, original_input_bytes: ((init.body as FormData).get("input") as File).size } }))));
    const onCheckModel = vi.fn(async () => ({ activities: data.activities }) as never), onRequestAlignment = vi.fn(async () => alignments);
    return { found: await checkUsualWay(data, { onCheckModel, onRequestAlignment }, new AbortController().signal), onCheckModel, onRequestAlignment };
  };
  it("are checked against the main paths once, and Conformance has the check too", async () => {
    const data = log();
    expect([usualWayTitle(data), usualWayChecked(data)]).toEqual(["Cases that go another way", false]);
    const first = await way(data);
    expect(first.onCheckModel).toHaveBeenCalledOnce();
    expect(first.found).toMatchObject({ model: null, paths: 1, share: "90%", check: { cases: 100, through: 90 } });
    expect(keptCheck(data)).toMatchObject({ minerId: "imported", methodId: "alignments", importedName: "Main paths" });
    expect(usualWayChecked(data)).toBe(true);
    expect((await way(data)).onCheckModel).not.toHaveBeenCalled();
  });
  it("leave a check of a mined model on Conformance where it is", async () => {
    const data = log();
    keepCheck(data, { step: "result", minerId: "alpha", methodId: "replay", imported: null, importedName: null, importedFile: null, importedGeneration: 0 });
    expect(usualWayChecked(data)).toBe(false);
    await way(data);
    expect(keptCheck(data)).toMatchObject({ minerId: "alpha", methodId: "replay", importedName: "Main paths", importedGeneration: 1 });
  });
  it("are held against a model of one's own where one was loaded", async () => {
    const data = log();
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities: data.activities } as never, importedName: pathsModelName("should be.bpmn"), importedFile: "should be.bpmn", importedGeneration: 1 });
    expect([usualWayTitle(data), usualWayChecked(data)]).toEqual(["Cases against the model", true]);
    const { found, onCheckModel } = await way(data);
    expect(onCheckModel).not.toHaveBeenCalled();
    const { section } = wholly(usualWaySlices(found, { traces, names: NAMES, logEnd: null, clock: dataClock(data, traces), diagram: null }));
    expect(section.title).toBe("Cases against the model");
    expect(words(section).slice(0, 2)).toEqual(["Every case was held against “should be.bpmn”, the model loaded on Conformance.", "90% of the cases do what the model says, 90 of 100. The other 10 do something else at one step or more:"]);
  });
  it("are told with the diagram, what they do and the cases for a workbook", async () => {
    const data = log(), { found } = await way(data), picture = usualWayDiagram(modelFlow(TREE, data)!.layout)!;
    const { section, tables } = wholly(usualWaySlices(found, { traces, names: NAMES, logEnd: null, clock: dataClock(data, traces), diagram: { picture, through: 90 } }));
    expect(words(section).slice(0, 5)).toEqual([
      "90% of the cases take the same path. It is the usual way:",
      "The diagram counts the 90 cases that go this way from start to end.",
      "90% of the cases go the usual way, 90 of 100. The other 10 do something else at one step or more:",
      "They leave out a step: 6 cases, 6% of all, “Checked”.",
      "They do a step more often than usual: 4 cases, 4% of all, “Checked”.",
    ]);
    expect(picture.svg).toContain(">Checked</text>");
    expect(picture.alt).toBe("Diagram of the process with 3 steps: Received, Checked, Paid");
    expect(tables.map(({ name }) => name)).toEqual(["Against the model", "Cases that differ"]);
    for (const table of tables) expect(sheetWords(table)).toBeTruthy();
    expect(withUsualWay([{ id: "variants" }, { id: "durations" }] as ReportSection[], section).map(({ id }) => id)).toEqual(["variants", "usual", "durations"]);
    expect(withUsualWay([{ id: "variants" }] as ReportSection[], null)).toHaveLength(1);
  });
  it("say so where the search did not end", async () => {
    const data = log();
    keepCheck(data, { step: "result", minerId: "imported", methodId: "alignments", imported: { activities: data.activities } as never, importedName: null, importedFile: "a.pnml", importedGeneration: 1 });
    await expect(checkUsualWay(data, { onCheckModel: vi.fn(), onRequestAlignment: async () => ({ computed: false, exhausted: true }) as never }, new AbortController().signal)).rejects.toThrow("Conformance can search for longer");
  });
  it("are offered beside the other sections, only with the log on the server", () => {
    const given = { data: log(), layout: null, viewNote: null, fonts: true, filters: [], allCases: null }, checks = { onCheckModel: vi.fn(), onRequestAlignment: vi.fn() };
    expect(renderToStaticMarkup(createElement(ReportView, { ...given, checks }))).toMatch(/<input type="checkbox"\/> Cases that go another way/);
    expect(renderToStaticMarkup(createElement(ReportView, given))).not.toContain("Cases that go another way");
  });
});
