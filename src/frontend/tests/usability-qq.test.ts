// Round QQ: why the slowest cases take so long, big files of newer events, names of split steps from every case, the order of the cases in slices.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices } from "../src/case-groups";
import { orderCases, orderCaseSlices } from "../src/case-order";
import { SlowWhere } from "../src/components/SlowestCases";
import { newerCases, newerOddities, newerTableCases, newerTables, newerTimesSlices, xesSteps, type NewerTable } from "../src/newer-events";
import { logCasesSlices } from "../src/over-time";
import { inSlices, wholly } from "../src/slices";
import { mostSlowWords, reasonWords, slowCaseSlices, slowCaseTable, slowSharedWords } from "../src/slow-where";
import { renamedLog, splitNamesOfLog } from "../src/split-names";
import type { MineraExport, Trace } from "../src/types";
import { SHEET_WORDS } from "../src/workbook-cover";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8);
const STEPS = ["Received", "Checked", "Estimate", "Paid", "Reopened"];
type Path = readonly (readonly [step: number, days: number, who?: string])[];
const trace = (id: string, path: Path, day = 0): Trace => {
  let at = START + day * DAY;
  return { case_id: id, events: path.map(([activity, days, who = "Ann"]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), resource: who })) };
};
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;
/** Of 200 cases 20 are slow: 12 waited for Kern's estimate, 6 were reopened, 2 took a little longer everywhere. */
const LOG = [
  ...Array.from({ length: 180 }, (_, at) => trace(`N${at}`, [[0, 0], [1, 1], [2, 2 + (at % 10) * .4, at % 5 ? "Ann" : "Kern"], [3, 1]], at)),
  ...Array.from({ length: 12 }, (_, at) => trace(`W${at}`, [[0, 0], [1, 1], [2, 20 + at, "Kern"], [3, 1]], at)),
  ...Array.from({ length: 6 }, (_, at) => trace(`R${at}`, [[0, 0], [1, 1], [2, 3], [3, 1], [4, 4], [1, 4], [2, 4 + at / 10], [3, 2]], at)),
  ...Array.from({ length: 2 }, (_, at) => trace(`L${at}`, [[0, 0], [1, 4], [2, 6], [3, 4 + at / 10]], at)),
];
const slowOf = (traces: readonly Trace[]) => {
  const cases = wholly(logCasesSlices(traces, STEPS)), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds));
  return { cases, seconds, found: wholly(slowCaseSlices(cases, seconds, calendarSeconds)) };
};

describe("why the slowest cases take so long", () => {
  const { cases, seconds, found } = slowOf(LOG), slow = found!;
  it("names the wait most of them lost their time in, and for whom", () => {
    expect(slow.slow).toHaveLength(20);
    const [first] = slow.reasons;
    expect(first).toMatchObject({ kind: "wait", step: 2, after: [1] });
    expect(first.cases).toHaveLength(12);
    expect(reasonWords(first, STEPS)).toBe("The wait for “Estimate”");
    expect(slowSharedWords(first, null)).toEqual([expect.stringMatching(/^waited for Kern: 100%, otherwise 2\d%$/)]);
  });
  it("names the step the others went through, and gives every slow case to one reason", () => {
    const through = slow.reasons.find(({ kind }) => kind === "through" || kind === "again")!;
    expect(through.cases.map((index) => cases.table.ids[index]).sort()).toEqual(["R0", "R1", "R2", "R3", "R4", "R5"]);
    expect(reasonWords(through, STEPS)).toBe("Going through “Reopened”, as 3% of all cases do");
    expect(slow.reasons.flatMap((reason) => reason.cases).sort((a, b) => a - b)).toEqual([...slow.slow].sort((a, b) => a - b));
  });
  it("ends the line about the longest wait where one reason holds for at least half", () => {
    expect(mostSlowWords(slow, STEPS, words, "Estimate")).toMatch(/^ In 60% of the slowest cases, which took longer than .* days, it is typically \d+ days\.$/);
    expect(mostSlowWords(slow, STEPS, words, "Paid")).toContain("lost most of that time waiting for “Estimate”");
    expect(mostSlowWords({ ...slow, reasons: slow.reasons.slice(1) }, STEPS, words, "Paid")).toBe("");
  });
  it("shows a row for each reason with its cases to keep", () => {
    const html = renderToStaticMarkup(createElement(SlowWhere, { found: slow, cases, names: STEPS, words, onFilterCases: () => {} }));
    expect(html).toContain("The slowest tenth (20 cases) took longer than");
    expect(html).toContain("after “Checked”");
    expect(html.match(/>Keep</g)).toHaveLength(slow.reasons.length);
  });
  it("gives a sheet with a row for each slow case, the slowest first", () => {
    const sheet = slowCaseTable(slow, cases.table, seconds, false), rows = [...sheet.rows as Iterable<unknown[]>];
    expect(rows).toHaveLength(20);
    expect(rows[0]).toEqual(["W11", 33 * 24, 4, "The wait for “Estimate”", "Checked", "Estimate", 31 * 24, expect.any(Number), "Kern"]);
    expect(new Set(rows.map((row) => row[3]))).toContain("Going through “Reopened”");
    expect(SHEET_WORDS[sheet.name]).toBeTruthy();
  });
  it("says nothing of few cases, or where the slowest hardly take longer", () => {
    expect(slowOf(LOG.slice(150)).found).toBeNull();
    expect(slowOf(LOG.slice(0, 180)).found).toBeNull();
  });
});

describe("the cases in their order", () => {
  const rows = [...LOG, { case_id: "EMPTY", events: [] } as Trace].map((entry, key) => ({ key, trace: entry }));
  it("is the same in slices, with ties in the log's order and cases without times last", async () => {
    const longest = orderCases(rows, "longest").map((row) => row.trace.case_id), shortest = orderCases(rows, "shortest").map((row) => row.trace.case_id);
    expect(longest.slice(0, 2)).toEqual(["W11", "W10"]);
    expect(longest.at(-1)).toBe("EMPTY");
    expect(shortest.slice(0, 3)).toEqual(["N0", "N10", "N20"]);
    expect(shortest.at(-1)).toBe("EMPTY");
    expect((await inSlices(orderCaseSlices(rows, "longest"))).map((row) => row.trace.case_id)).toEqual(longest);
    expect(orderCases(rows, "most-events").slice(0, 7).map((row) => row.trace.case_id)).toEqual(["R0", "R1", "R2", "R3", "R4", "R5", "N0"]);
    expect(orderCases(rows, "log")).toBe(rows);
  });
});

describe("a big file of newer events", () => {
  const COLUMNS = { caseColumn: "Case", activityColumn: "Step", timestampColumn: "Time" };
  const lines = Array.from({ length: 30_000 }, (_, at) => `C${at >> 2},"${["Received", "Checked", "Estimate, first", "Paid"][at & 3]}",2025-03-0${1 + (at & 3)} 08:00,"note ${at}\nin two lines"`);
  it("is read piece by piece with the same cases as at once", async () => {
    const found = await newerTableCases(new File([`Case,Step,Time,Note\n${lines.join("\n")}\n`], "new.csv"), COLUMNS) as NewerTable;
    expect(found.roles).toMatchObject(COLUMNS);
    expect(found.cases).toHaveLength(7_500);
    expect(found.cases[7_499]).toMatchObject({ id: "C7499", steps: ["Received", "Checked", "Estimate, first", "Paid"] });
    const rows = lines.slice(0, 40).map((line) => { const [id, , time] = line.split(","); return [id, /"([^"]*)"/.exec(line)![1], line.includes("Estimate") ? "2025-03-03 08:00" : time]; });
    expect(found.cases.slice(0, 10)).toEqual(newerCases({ name: "new.csv", names: ["Case", "Step", "Time"], rows }, COLUMNS));
  });
  it("puts a file with the newest row first in order", async () => {
    const found = await newerTableCases(new File([`Case,Step,Time\n${["A,Paid,2025-03-03 08:00", "A,Checked,2025-03-02 08:00", "A,Received,2025-03-01 08:00"].join("\n")}`], "new.csv"), COLUMNS) as NewerTable;
    expect(found.cases[0].steps).toEqual(["Received", "Checked", "Paid"]);
  });
  it("says so when there are no rows", async () => {
    expect(await newerTableCases(new File(["Case,Step,Time\n"], "new.csv"), COLUMNS)).toBe("has no rows");
  });
  it("tells which cases the open log has, on the page and in Excel", () => {
    const old = [trace("A", [[0, 0], [1, 1]]), ...Array.from({ length: 30 }, (_, at) => trace(`O${at}`, [[0, 0], [1, 1], [2, 2], [3, 1]], at))];
    const data = { activities: STEPS.map((name) => ({ name, start_count: name === "Received" ? 31 : 0 })), edges: [{ source: "Received", target: "Checked" }, { source: "Checked", target: "Estimate" }, { source: "Estimate", target: "Paid" }] } as unknown as MineraExport;
    const newer = [{ id: "A", steps: ["Paid"], at: [START + 5 * DAY] }, { id: "B", steps: ["Received", "Paid"], at: [START, START + 60 * DAY] }, { id: "C", steps: ["Received"], at: [START] }];
    const found = newerOddities(newer, data, old), times = wholly(newerTimesSlices(newer, data, old, calendarSeconds));
    expect(found.odd.map(({ id, known }) => [id, known])).toEqual([["A", true], ["B", false]]);
    expect(times.there.map(({ id, known }) => [id, known])).toEqual([["C", false]]);
    const sheets = newerTables(found, times.there, "old.csv");
    expect(sheets.map(({ name }) => name)).toEqual(["New about them", "Long at a step"]);
    for (const { name } of sheets) expect(SHEET_WORDS[name]).toBeTruthy();
  });
});

describe("steps told apart in a big log", () => {
  const event = (name: string) => `<event><string key="concept:name" value="${name}"/><date key="time:timestamp" value="2025-03-01T08:00:00Z"/></event>`;
  const log = (cases: string[][]) => new Blob([`<log><string key="concept:name" value="x"/>${cases.map((steps, at) => `<trace><string key="concept:name" value="C${at}"/>${steps.map(event).join("")}</trace>`).join("\n")}</log>`]);
  it("get their names from every case, not the first ones alone", async () => {
    const many = log([...Array.from({ length: 300 }, () => ["Received", "Check_0", "Paid"]), ["Received", "Paid", "Check_1"], ["Received", "Paid", "Check_1"]]);
    const { names, steps } = await splitNamesOfLog(many, ["Received", "Check", "Paid"], "_");
    expect([...names]).toEqual([["Check_0", "Check (after Received)"], ["Check_1", "Check (after Paid)"]]);
    expect(steps[0].places.map(({ events }) => events)).toEqual([300, 2]);
    expect(await (await renamedLog(many, names, "concept:name")).text()).not.toMatch(/Check_\d/);
  });
  it("leave a step alone whose own name ends like a number", async () => {
    expect((await splitNamesOfLog(log([["Check", "Check_1"]]), ["Check", "Check_1"], "_")).names.size).toBe(0);
    const steps: string[][] = [];
    for await (const own of xesSteps(new File([log([["A &amp; B", "C"]])], "a.xes"))) steps.push(own);
    expect(steps).toEqual([["A & B", "C"]]);
  });
});
