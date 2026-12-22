import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysisBlob, analysisFileName, analysisLog, readAnalysisFile, readAnalysisSetup, type Analysis } from "../src/analysis-file";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { caseTargetsOf, resetCaseTargets, setCaseTargets } from "../src/case-target";
import { guessCsvRoles, peopleValues } from "../src/csv-column-guess";
import { filterParts, type AppliedOptions } from "../src/filter-parts";
import { sameSteps, togetherSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { filtersWithRenames, followedName, formFiltersFollowing } from "../src/rename-carry";
import { keepReportWords, reportWords, resetReportWords } from "../src/report-words";
import { likeliestFirst, sameStepQuestions } from "../src/same-steps";
import { zipBlob } from "../src/sheet-export";
import { wholly } from "../src/slices";
import { archiveLogFiles } from "../src/zip-archive";

// Round LM-C73: filters that follow a rename, the same step across all logs, people in tables without column names.

const STEPS = ["Open", "Reminder 1", "Reminder 2", "Closed"];
const MERGE: [string, string][] = [["Reminder 1", "Reminder"], ["Reminder 2", "Reminder"]];

describe("filters set beside a rename", () => {
  it("follow a step to its new name, and a merged one back to its steps", () => {
    expect(followedName("Open", undefined, [["Open", "Start"]], STEPS)).toEqual(["Start"]);
    expect(followedName("Reminder 2", undefined, MERGE, STEPS)).toEqual(["Reminder"]);
    expect(followedName("Reminder", MERGE, undefined, STEPS)).toEqual(["Reminder 1", "Reminder 2"]);
    // Merged into a step of the log's own: that one too.
    expect(followedName("Reminder 1", [["Reminder 2", "Reminder 1"]], undefined, STEPS)).toEqual(["Reminder 1", "Reminder 2"]);
    expect(followedName("Reminder", MERGE, [["Reminder 1", "First"], ["Reminder 2", "Reminder"]], STEPS)).toEqual(["First", "Reminder"]);
  });

  it("are kept when the merge they use is taken off", () => {
    const applied: AppliedOptions = { renameActivities: MERGE, attributeKey: "concept:name", attributeMode: "traces", keepAttributeValues: ["Reminder"], removeDirectlyFollows: ["Reminder -> Closed"] };
    const part = filterParts(applied, { activities: STEPS }).find(({ text }) => text.includes("merged as"))!;
    expect(part.also).toBeUndefined();
    expect(part.without).toEqual({ attributeKey: "concept:name", attributeMode: "traces", keepAttributeValues: ["Reminder 1", "Reminder 2"], removeDirectlyFollows: ["Reminder 1 -> Closed", "Reminder 2 -> Closed"] });
  });

  it("say what goes with the merge where one step is needed", () => {
    const applied: AppliedOptions = { renameActivities: MERGE, stepSpan: { from: "Open", to: "Reminder", min: 60 }, reworkActivity: "Closed", reworkMin: 2, admittedVariantLists: [["Open", "Reminder"]], admittedVariantsPositive: false };
    const part = filterParts(applied, { activities: STEPS }).find(({ text }) => text.includes("merged as"))!;
    expect(part.without).toEqual({ reworkActivity: "Closed", reworkMin: 2 });
    expect(part.also).toMatch(/“Open” to “Reminder” takes at least/);
    expect(part.also).toMatch(/variant/);
    // One step under another name follows wherever it is.
    const renamed = filterParts({ ...applied, renameActivities: [["Reminder 1", "Reminder"]] }, { activities: ["Open", "Reminder 1", "Closed"] }).find(({ text }) => text.includes("named"))!;
    expect(renamed.also).toBeUndefined();
    expect(renamed.without).toMatchObject({ stepSpan: { from: "Open", to: "Reminder 1", min: 60 }, admittedVariantLists: [["Open", "Reminder 1"]] });
  });

  it("follow resources, other columns' values, conditions and typed patterns too", () => {
    const { filters, lost } = filtersWithRenames({ attributeKey: "org:resource", attributeMode: "traces", keepAttributeValues: ["huber"], removeHandovers: [["huber", "Kaya"]], tracePatterns: ["Open,...,Closed"],
      attributeConditions: [{ key: "Region", activity: "Open", keep: ["nord"] }] }, { renameResources: [["huber", "Huber"]], renameActivities: [["Open", "Start"]], renameValues: [["Region", "nord", "Nord"]] }, { activities: STEPS, resources: ["huber", "Kaya"] });
    expect(lost).toEqual([]);
    expect(filters).toMatchObject({ keepAttributeValues: ["Huber"], removeHandovers: [["Huber", "Kaya"]], tracePatterns: ["Start,...,Closed"], attributeConditions: [{ key: "Region", activity: "Start", keep: ["Nord"] }] });
  });

  it("follow in the form only where the name was picked before the rename", () => {
    const names = { activities: STEPS, resources: [] };
    // "Open" was picked, then renamed; "Reminder" was picked after the merge.
    const form = { startActivities: ["Open"], removeActivities: ["Reminder"], renameActivities: [["Open", "Start"], ...MERGE] as [string, string][] };
    expect(formFiltersFollowing(form, {}, names)).toEqual({ ...form, startActivities: ["Start"] });
    // The merge's row removed in the form, "Reminder" still picked.
    expect(formFiltersFollowing({ removeActivities: ["Reminder"] }, { renameActivities: MERGE }, names)).toEqual({ removeActivities: ["Reminder 1", "Reminder 2"] });
    expect(formFiltersFollowing(form, form, names)).toBe(form);
    // What cannot follow stays as the form shows it.
    expect(formFiltersFollowing({ reworkActivity: "Reminder", reworkMin: 2 }, { renameActivities: MERGE }, names)).toEqual({ reworkActivity: "Reminder", reworkMin: 2 });
  });
});

const log = (names: string[]): { table: FlatCases; clock: typeof UTC_CLOCK } => ({ clock: UTC_CLOCK, table: {
  names, ids: ["1", "2"], offsets: Int32Array.of(0, names.length, 2 * names.length), steps: Int32Array.from([...names.keys(), ...names.keys()]),
  ends: Float64Array.from({ length: 2 * names.length }, (_, at) => at * 1000), starts: null, columns: [], dates: new Map() } as unknown as FlatCases });

describe("the same step across all logs", () => {
  const years = [log(["Open", "Pack"]), log(["Open", "Pack goods"]), log(["Open", "Packing", "Audit"])];
  it("is one under three names", () => {
    const same: [string, string][] = [["Pack", "Pack goods"], ["Pack goods", "Packing"]];
    expect(sameSteps("Packing", same)).toEqual(["Pack goods", "Pack"]);
    expect(wholly(togetherSlices(years)).only).toEqual([["Pack"], ["Pack goods"], ["Packing", "Audit"]]);
    const all = wholly(togetherSlices(years, same));
    expect(all.only).toEqual([[], [], ["Audit"]]);
    expect(all.lacks).toEqual([["Audit"], ["Audit"], []]);
  });

  it("is asked once, the likeliest names first", () => {
    const { only, lacks } = wholly(togetherSlices(years)), asked = sameStepQuestions(only.map((steps, at) => ({ name: String(2023 + at), only: steps, lacks: lacks[at] })));
    expect(asked.map(({ step, log: year }) => [year, step])).toEqual([["2024", "Pack goods"], ["2025", "Packing"], ["2025", "Audit"]]);
    expect(asked[0].others[0]).toBe("Pack");
    expect(likeliestFirst("Send the invoice", ["Close", "Invoice sent", "Sending"])[0]).toBe("Invoice sent");
    // Only the first log says it otherwise: asked there.
    const first = wholly(togetherSlices([log(["Open", "Pack"]), log(["Open", "Pack goods"]), log(["Open", "Pack goods"])]));
    expect(sameStepQuestions(first.only.map((steps, at) => ({ name: String(at), only: steps, lacks: first.lacks[at] })))).toEqual([{ step: "Pack", log: "0", others: ["Pack goods"] }]);
  });
});

describe("people in a table without column names", () => {
  it("are told by their values", () => {
    expect(peopleValues(["Anna Schulz", "Kaya, Mehmet", "Jan van der Berg", "Eva Müller-Lang"])).toBe(true);
    expect(peopleValues(["anna.schulz@firma.de", "m.kaya@firma.de"])).toBe(true);
    expect(peopleValues(["Check Invoice", "Check Order", "Send Invoice", "Send Order"])).toBe(false);
    expect(peopleValues(["North", "South"])).toBe(false);
    const people = ["Anna Schulz", "Mehmet Kaya", "Eva Lang"], text = Array.from({ length: 24 }, (_, i) => `${1000 + Math.floor(i / 3)},${["Register order", "Check credit", "Pay"][i % 3]},2025-02-03 08:${String(10 + i).padStart(2, "0")}:00,${["North", "South"][Math.floor(i / 3) % 2]},${people[(i + Math.floor(i / 3)) % 3]}`).join("\n");
    const rows = csvRecords(text, false, 100).map((row) => csvHeaderNames(row, ","));
    expect(guessCsvRoles(["Column 1", "Column 2", "Column 3", "Column 4", "Column 5"], rows)).toEqual({ caseColumn: "Column 1", activityColumn: "Column 2", timestampColumn: "Column 3", resourceColumn: "Column 5" });
  });
});

const TARGETS = [{ amount: "2", unit: "days" }] as const;
const analysis = (over: Partial<Analysis> = {}): Analysis => ({
  file: new File(["case,step,time\n1,Open,2025-01-01\n"], "orders 2025.csv"), xesOptions: undefined, miningOptions: { caseColumn: "case", activityColumn: "step", timestampColumn: "time" },
  filters: { startActivities: ["Open"] }, route: "#/view/timing", dataset: "orders 2025.csv", targets: TARGETS, workingHours: { on: true, text: "Mon-Fri 08:00-16:00" },
  compare: { by: "duration", a: "over", b: "within", since: null }, report: { title: null, notes: "Late in July." }, ...over });

describe("an analysis as one file", () => {
  it("opens as it was saved, its log the file as it was", async () => {
    const saved = analysis(), archive = new File([await analysisBlob(saved)], analysisFileName("orders 2025")), read = (await readAnalysisFile(archive))!;
    expect(archive.name).toBe("orders 2025 - analysis.zip");
    expect(read).toMatchObject({ miningOptions: saved.miningOptions, filters: saved.filters, route: saved.route, dataset: saved.dataset, targets: TARGETS, workingHours: saved.workingHours, compare: saved.compare, report: saved.report });
    expect(read.file.name).toBe("orders 2025.csv");
    expect(await read.file.text()).toBe(await saved.file.text());
    expect(analysisLog(read, "x", 5)).toEqual({ id: "x", savedAt: 5, file: read.file, filters: saved.filters, route: saved.route, miningOptions: saved.miningOptions });
    // Without Minera's setup the same archive is any zip with a log in it.
    expect((await archiveLogFiles(archive)).map((file) => file.name)).toEqual(["orders 2025.csv"]);
    expect(await readAnalysisFile(new File([await zipBlob([{ name: "a.csv", data: ["x"] }])], "a.zip"))).toBeNull();
  });

  it("leaves out what is not in the file, and says what cannot be read", async () => {
    const other = (await readAnalysisFile(new File([await analysisBlob(analysis({ compare: { by: "log", a: null, b: "other", since: null }, filters: null, targets: [] }))], "a.zip")))!;
    expect([other.compare, other.filters, other.targets]).toEqual([null, null, []]);
    expect(readAnalysisSetup("{")).toEqual({ error: expect.stringMatching(/cannot be read/) });
    expect(readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 2, log: "a.csv" }))).toEqual({ error: expect.stringMatching(/newer version/) });
    expect(readAnalysisSetup(JSON.stringify({ minera: "analysis", version: 1, log: "a.csv", filters: [1], route: "https://x", targets: "no", compare: { by: 3 } }))).toMatchObject({ filters: null, route: null, targets: [], compare: null, dataset: "a.csv" });
    await expect(readAnalysisFile(new File([await zipBlob([{ name: "minera-analysis.json", data: [JSON.stringify({ minera: "analysis", version: 1, log: "a.csv" })] }])], "a.zip"))).rejects.toThrow(/“a.csv” is not in it/);
  });
});

describe("what is kept by the log's name", () => {
  const stored = new Map<string, string>();
  beforeEach(() => { stored.clear(); resetCaseTargets(); resetReportWords(); vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } }); });
  afterEach(() => { vi.unstubAllGlobals(); resetCaseTargets(); resetReportWords(); });

  it("holds the targets of the logs before too", () => {
    setCaseTargets("a.csv", TARGETS); setCaseTargets("b.csv", [{ amount: "5", unit: "hours" }]);
    resetCaseTargets();
    expect([caseTargetsOf("a.csv"), caseTargetsOf("b.csv"), caseTargetsOf("c.csv")]).toEqual([TARGETS, [{ amount: "5", unit: "hours" }], []]);
    setCaseTargets("a.csv", [{ amount: "3", unit: "days" }]);
    expect([caseTargetsOf("a.csv"), caseTargetsOf("b.csv")]).toEqual([[{ amount: "3", unit: "days" }], [{ amount: "5", unit: "hours" }]]);
  });

  it("holds a report's title and notes over a reload", () => {
    keepReportWords("a", { title: "Q1", notes: "Two late weeks." }); keepReportWords("b", { title: null, notes: "" });
    resetReportWords();
    expect([reportWords("a"), reportWords("b")]).toEqual([{ title: "Q1", notes: "Two late weeks." }, null]);
    for (let i = 0; i < 25; i++) keepReportWords(`log ${i}`, { title: null, notes: "x" });
    expect([reportWords("a"), reportWords("log 4"), reportWords("log 5")?.notes]).toEqual([null, null, "x"]);
  });
});
