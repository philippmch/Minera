// Round LM-C318: how a case ended, told on its last row only; several steps late alike in one line; a wrong order and what follows from it in one line.
import { describe, expect, it } from "vitest";
import { fileWithLastOutcomes } from "../src/csv-last-outcomes";
import { keepEveryEvent, stepsReadTogether } from "../src/csv-step-marks";
import { plainText } from "../src/log-parts";
import { onPlanSentence, toldOnce, type OnPlan } from "../src/on-plan";
import { readiedTable } from "../src/readied-table";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const BEGIN = Date.parse("2025-03-03T08:00:00Z"), when = (hours: number) => new Date(BEGIN + hours * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const NAMES = ["Application", "Office", "Stage", "Entered", "Exited", "Moved by", "Days", "Outcome"], COLUMNS = { id: "Application", step: "Stage", time: "Exited", start: "Entered", who: "Moved by" };
const STAGES = ["Review", "Phone screen", "Interview", "Offer"];
/** Applications of one to four stages; `end` says what stands on the last row, `on` on each before it. */
const applications = (end: (id: number, stages: number) => string, on: (id: number, stage: number) => string = () => "", count = 80) => Array.from({ length: count }, (_, id) => Array.from({ length: 1 + id % 4 }, (_, stage) =>
  [`A-${id}`, id % 3 ? "Dublin" : "Berlin", STAGES[stage], when(id * 5 + stage * 24), when(id * 5 + stage * 24 + 20), ["Ann", "Ben"][(id + stage) % 2], String(id % 7 + stage), stage === id % 4 ? end(id, stage) : on(id, stage)])).flat();
const fileOf = (rows: readonly (readonly string[])[], names: readonly string[] = NAMES) => new File([`${[names, ...rows].map((row) => row.join(",")).join("\n")}\n`], "stages.csv");
const HIRED = (_id: number, stage: number) => stage === 3 ? "Hired" : "Rejected";
const read = async (rows: string[][], names: readonly string[] = NAMES, sample = rows.slice(0, 200)) => { const file = fileOf(rows, names), made = await fileWithLastOutcomes(file, ",", COLUMNS, sample, file); return made && (await made.text()).trim().split("\n").slice(1).map((line) => line.split(",")); };

describe("round LM-C318: how a case ended, on its last row", () => {
  it("is its last step, at the time of that row, with what is the case's own", async () => {
    const rows = applications(HIRED), file = fileOf(rows), made = (await fileWithLastOutcomes(file, ",", COLUMNS, rows, file))!, lines = (await made.text()).trim().split("\n");
    expect(lines).toHaveLength(1 + rows.length + 80);
    expect(lines.slice(1, 5)).toEqual([rows[0].join(","), `A-0,Berlin,Rejected,${rows[0][4]},${rows[0][4]},,,`, rows[1].join(","), rows[2].join(",")]);
    expect(stepsReadTogether(made)).toMatchObject({ apart: file, back: "Read the rows as they are", text: "“Outcome” says on the last row of a case how it ended: “Rejected” (60) and “Hired” (20). That is read as the last step of 80 cases, at the time of the row it stands on." });
    // A log saved with them opens as it is.
    const again = (await made.text()).trim().split("\n").slice(1).map((line) => line.split(","));
    expect(await read(again)).toBeNull();
  });
  it("is found wherever in the file the rows are, the latest first too", async () => {
    const rows = applications(HIRED), byTime = [...rows].sort((a, b) => a[4] < b[4] ? -1 : 1), last = (made: string[][] | null) => made!.filter((row) => ["Hired", "Rejected"].includes(row[2])).map(([id, , step, , at]) => `${id} ${step} ${at}`).sort();
    expect(last(await read(byTime))).toEqual(last(await read(rows)));
    const down = (await read([...byTime].reverse()))!, at = down.findIndex((row) => row[2] === "Hired");
    expect(down[at + 1].slice(0, 3)).toEqual([down[at][0], down[at][1], "Offer"]);
  });
  it("leaves out those still under way", async () => {
    const made = (await read(applications((id, stage) => id > 70 ? "Active" : HIRED(id, stage))))!;
    expect(made.filter((row) => ["Hired", "Rejected"].includes(row[2]))).toHaveLength(71);
    expect(made.some((row) => row[2] === "Active")).toBe(false);
  });
  it("is not made of a result each step has, of a value every row has, or of notes", async () => {
    expect(await read(applications(HIRED, () => "Passed"))).toBeNull();
    expect(await read(applications(HIRED, (id, stage) => (id + stage) % 5 ? "" : "Rejected"))).toBeNull();
    expect(await read(applications((id) => `Rejected as ${id}`))).toBeNull();
    expect(await read(applications((id) => id % 2 ? "Hired" : "see mail"))).toBeNull();
    expect(await read(applications(() => "Active"))).toBeNull();
    // Of what a column named otherwise holds nothing is known.
    expect(await read(applications(HIRED), [...NAMES.slice(0, 7), "Remark"])).toBeNull();
  });
  it("is not said again where the last step says it", async () => {
    const said = applications(HIRED).map((row) => row[7] ? [...row.slice(0, 2), row[7] === "Hired" ? "Contract signed" : "Application turned down", ...row.slice(3)] : row);
    expect(await read(said)).toBeNull();
    expect(await read(applications(HIRED).map((row, at) => at === 1 ? [...row.slice(0, 2), "rejected", ...row.slice(3)] : row))).toBeNull();
  });
  it("needs enough cases, with rows that say nothing before", async () => {
    expect(await read(applications(HIRED, undefined, 8))).toBeNull();
    expect(await read(applications(HIRED).filter((row) => row[7]))).toBeNull();
  });
  it("is read as a log opens, and not once every row is asked for", async () => {
    const open = async (file: File) => { const text = await file.text(); return readiedTable({ file, picked: file, options: { caseColumn: "Application", activityColumn: "Stage", timestampColumn: "Exited", resourceColumn: "Moved by" }, miningOptions: { caseColumn: "Application" }, header: NAMES.join(","), sample: text, delimiter: ",", joinSteps: true }); };
    const file = fileOf(applications(HIRED)), table = (await open(file))!;
    expect(table.asPicked).toBe(file);
    expect(stepsReadTogether(table.picked)).toMatchObject({ apart: file, roles: { caseColumn: "Application" } });
    expect(await table.file.text()).toContain(",Hired,");
    expect((await open(keepEveryEvent(file)))!.asPicked).toBeNull();
  });
});

describe("round LM-C318: steps late alike", () => {
  const item = (step: number, late: number, more: Partial<OnPlan> = {}) => ({ label: "Due date", step, begun: false, days: true, own: true, leeway: 0, typical: -86_400, lateBy: 86_400, early: 0, cases: 100, late: Int32Array.from({ length: late }, (_, at) => at), often: null, ...more }) as OnPlan;
  const steps = ["Pay claim", "Assign appraiser", "Review claim", "Call"], lines = (...items: OnPlan[]) => toldOnce(items).filter(({ quiet }) => !quiet).map((one) => plainText(onPlanSentence(one, steps)));
  it("are one line where nobody does them late more often", () => {
    expect(lines(item(0, 10), item(1, 9), item(2, 8))).toEqual(["“Pay claim” is done after its “Due date” in 10% of the cases, typically by 1 day. So are “Assign appraiser” and “Review claim”, about as often."]);
  });
  it("stay apart where one is late far more often, or with somebody", () => {
    const often = { label: "Group", value: "South", late: 5, of: 20, lateOthers: 5, others: 80 } as unknown as OnPlan["often"];
    expect(lines(item(0, 30), item(1, 9))).toHaveLength(2);
    expect(lines(item(0, 10, { often }), item(1, 9))).toHaveLength(2);
    expect(lines(item(0, 10), item(1, 9, { label: "Promised" }))).toHaveLength(2);
    expect(lines(item(0, 10), item(1, 9, { lateBy: 5 * 86_400 }))).toHaveLength(2);
  });
});

/** What "In short" says of a log. */
const shortLines = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (test: (trace: Trace) => boolean) => traces.filter(test).length;
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: traces.flatMap(({ events }) => events).length, traces, resources: { resources: [] }, performance: { timed_traces: traces.length, edges: [] }, edges: [],
    activities: names.map((name, step) => ({ name, count: count(({ events }) => events.some(({ activity }) => activity === step)), start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  return inShort(wholly(reportFindingSlices({ data, traces, logSpan: null, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text));
};

describe("round LM-C318: two steps the other way round, and what follows from it", () => {
  const STEPS = ["Order", "Goods", "Invoice", "Remove block", "Pay"];
  /** Orders: those of North have the invoice before the goods in two of five; `blocked` of which cases the block is removed. */
  const orders = (blocked: (turned: boolean, id: number) => boolean) => Array.from({ length: 500 }, (_, id): Trace => {
    const north = id % 4 === 0, turned = north ? id % 5 < 2 : id % 25 === 1, path = [0, ...(turned ? [2, 1] : [1, 2]), ...(blocked(turned, id) ? [3] : []), 4];
    return { case_id: `C${id}`, attributes: { Supplier: north ? "North" : ["East", "West"][id % 2] }, events: path.map((activity, at) => ({ activity, resource: null, timestamp: new Date(BEGIN + (id * 6 + at * (20 + id % 7)) * 3_600_000).toISOString(), attributes: {} })) } as unknown as Trace;
  });
  const first = (traces: Trace[]) => shortLines(traces, STEPS).filter((line) => line.includes("Supplier “North”"));
  it("are one line where the same cases come to a further step", () => {
    const lines = first(orders((turned) => turned));
    expect(lines.filter((line) => line.includes("Remove block"))).toEqual([expect.stringMatching(/^40% of the cases with Supplier “North” do “Invoice” before “Goods” and go through “Remove block”, \d% of the others\.$/)]);
  });
  it("are told without it where only some of those cases come to it", () => {
    const lines = first(orders((turned, id) => turned && id % 3 > 0));
    expect(lines.some((line) => /^40% .* do “Invoice” before “Goods”, /.test(line))).toBe(true);
    expect(lines.some((line) => line.includes("and go through"))).toBe(false);
  });
  it("are told apart where others come to it as well", () => {
    const lines = first(orders((turned, id) => turned || id % 4 === 0 && id % 5 === 3));
    expect(lines.some((line) => line.includes("before “Goods” and go through"))).toBe(false);
    expect(lines.some((line) => /^60% .* go through “Remove block”/.test(line))).toBe(true);
  });
});

describe("round LM-C318: repairs done in time, by contractor", () => {
  const STEPS = ["Raised", "Attended", "Date Completed", "Recall Date"], CONTRACTORS = ["Tradewell", "Morgan", "In-house"];
  /** 240 repairs, due after five days; every third is Tradewell's, half of whose come late; every tenth of the others is called back a month later. */
  const repairs = (who: (id: number, step: number) => string, { own = () => ({}), recalled = (id) => id % 10 === 3 }: { own?: (id: number) => Record<string, string>; recalled?: (id: number) => boolean } = {}): Trace[] => Array.from({ length: 240 }, (_, id) => {
    const late = id % 3 ? id % 20 === 1 : id % 6 === 0, begin = BEGIN + id * 7_200_000, at = [0, 1, late ? 8 : 3, 33];
    return { case_id: `R${id}`, attributes: { "Target Date": new Date(begin + 5 * DAY).toISOString(), Trade: ["Roofing", "Plumbing", "Joinery"][(id >> 2) % 3], ...own(id) },
      events: STEPS.slice(0, recalled(id) ? 4 : 3).map((_step, step) => ({ activity: step, timestamp: new Date(begin + at[step] * DAY).toISOString(), resource: who(id, step), attributes: {} })) } as unknown as Trace;
  });
  const DAY = 86_400_000, contractor = (id: number) => CONTRACTORS[id % 3], due = (traces: Trace[], names = STEPS) => shortLines(traces, names).find((line) => line.includes("Target Date"));
  it("counts a repair as done in time though it is called back later", () => {
    expect(due(repairs(contractor))).toMatch(/^80% of the cases get to “Date Completed” by their Target Date; 48 are late, /);
    expect(due(repairs(contractor), ["Raised", "Attended", "Completed On", "Recall Date"])).toContain("get to “Completed On” by their Target Date");
    // Without any called back the end of the case is the same, and is what is named.
    expect(due(repairs(contractor, { recalled: () => false }))).toMatch(/^80% of the cases finish by their Target Date; 48 are late, /);
  });
  it("holds the date to the end where the step says nothing of being done, or most cases go on after it", () => {
    expect(due(repairs(contractor), ["Raised", "Attended", "Inspected", "Recall Date"])).toMatch(/ finish by their Target Date/);
    expect(due(repairs(contractor), ["Raised", "Attended", "Not completed", "Recall Date"])).toMatch(/ finish by their Target Date/);
    expect(due(repairs(contractor, { recalled: (id) => id % 10 < 3 })) ?? "").not.toContain("Date Completed");
  });
  it("names the contractor whose repairs come late, who did all of them", () => {
    expect(due(repairs(contractor))).toMatch(/With Case owner “Tradewell” 50% are late, with the others 5%\./);
  });
  it("does not where a repair passes from one to another, or a column names them already", () => {
    expect(due(repairs((id, step) => CONTRACTORS[(id + step) % 3]))).not.toContain("Case owner");
    // Nor where one in ten does, though the others' would stand out.
    expect(due(repairs((id, step) => CONTRACTORS[(id + (id % 10 === 7 ? step : 0)) % 3]))).not.toContain("Case owner");
    const twice = due(repairs(contractor, { own: (id) => ({ Company: ["TW", "MO", "IH"][id % 3] }) }));
    expect(twice).toContain("With Company “TW” 50% are late");
  });
});
