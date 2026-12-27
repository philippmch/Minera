import { describe, expect, it } from "vitest";
import { casesOfLogSlices } from "../src/flat-cases";
import { columnPhases, followPhases, namePhases, phaseSheets, phaseStaySlices, readPhases, stepsOutside, tablesWithPhases, usualOrder, type Phase } from "../src/phases";
import { setupPhrases } from "../src/log-setups";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const names = ["Receive", "Register", "Check", "Remind", "Pay"], HOUR = 3600;
const phases: readonly Phase[] = [{ name: "Intake", steps: ["Receive", "Register"] }, { name: "Check", steps: ["Check"] }, { name: "Payment", steps: ["Pay"] }];
/** Cases as "step at hour", all beginning at one midnight. */
const log = (...cases: [string, number, string?][][]): Trace[] => cases.map((events, at) => ({
  case_id: `C${at}`, attributes: {},
  events: events.map(([step, hour, department]) => ({ activity: names.indexOf(step), timestamp: new Date(Date.UTC(2026, 0, 5) + hour * HOUR * 1000).toISOString(), ...(department === undefined ? {} : { attributes: { Department: department } }) })),
})) as unknown as Trace[];
const measure = (from: number, to: number) => (to - from) / 1000;
const staysOf = (traces: Trace[], running = new Uint8Array(traces.length), end = Date.UTC(2026, 0, 5) + 100 * HOUR * 1000) =>
  wholly(phaseStaySlices(wholly(casesOfLogSlices(traces, names)), running, end, phases, measure));

describe("the phases of a process", () => {
  it("add up to the time of each case, a step of no phase staying in the one it comes in", () => {
    const traces = log([["Receive", 0], ["Register", 2], ["Check", 5], ["Remind", 9], ["Pay", 15]], [["Receive", 0], ["Check", 10], ["Register", 12], ["Check", 20], ["Pay", 21], ["Pay", 24]]);
    const { rows, values, last, before, none } = staysOf(traces);
    expect(values.map((own) => [...own].map((seconds) => seconds / HOUR))).toEqual([[5, 18], [10, 3], [0, 3]]);
    expect(rows.map(({ name, cases, again, from }) => [name, cases, [...again], from])).toEqual([["Intake", 2, [1], "Check"], ["Check", 2, [1], "Intake"], ["Payment", 2, [], null]]);
    expect(rows.map(({ median, mean, max }) => [median / HOUR, mean / HOUR, max / HOUR])).toEqual([[11.5, 11.5, 18], [6.5, 6.5, 10], [1.5, 1.5, 3]]);
    expect(rows.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1);
    expect([...last]).toEqual([2, 2]);
    expect([before, none]).toEqual([0, 0]);
    expect(stepsOutside(names, phases)).toEqual(["Remind"]);
  });

  it("say where the unfinished cases stand and for how long, without their time in the typical one", () => {
    const traces = log([["Receive", 0], ["Check", 4], ["Pay", 8]], [["Receive", 0], ["Check", 40]], [["Receive", 0], ["Check", 90], ["Remind", 95]], [["Remind", 0], ["Remind", 3]], [["Remind", 0], ["Check", 6], ["Pay", 7]]);
    const { rows, values, before, none } = staysOf(traces, Uint8Array.from([0, 1, 1, 0, 0]));
    expect([...rows[1].standing]).toEqual([1, 2]);
    expect(rows[1].since / HOUR).toBe(35);
    expect([rows[1].cases, rows[1].over]).toEqual([4, 2]);
    expect(values[1][1]).toBeNaN();
    expect([before / HOUR, none]).toEqual([6, 1]);
    const [summary, each] = phaseSheets(staysOf(traces), traces.map(({ case_id }) => case_id), phases, false);
    expect([...summary.rows][1].slice(0, 3)).toEqual(["Check", "Check", 4]);
    expect([...each.rows]).toHaveLength(5);
    expect([...each.rows][3]).toEqual(["C3", null, null, null, null]);
  });

  it("are offered from a column that names one for each step, and from what the steps' names begin with", () => {
    const traces = log([["Receive", 0, "Front"], ["Register", 1, "Front"], ["Check", 2, "Back"], ["Pay", 3, "Back"]], [["Receive", 0, "Front"], ["Check", 2, "Back"], ["Register", 3, "Front"], ["Pay", 4, "Back"]]);
    const order = usualOrder(wholly(casesOfLogSlices(traces, names)));
    expect(order).toEqual(["Receive", "Register", "Check", "Pay"]);
    const [offer] = columnPhases(traces, ["Department"], order, names);
    expect(offer.key).toBe("Department");
    expect(offer.phases.map(({ name, steps }) => [name, [...steps].sort()])).toEqual([["Front", ["Receive", "Register"]], ["Back", ["Check", "Pay"]]]);
    // A step two departments do is in neither.
    traces[1].events[1].attributes!.Department = "Front";
    expect(columnPhases(traces, ["Department"], order, names)).toEqual([]);
    expect(namePhases(["A_SUBMITTED", "A_ACCEPTED", "O_CREATED", "O_SENT"]).map(({ name }) => name)).toEqual(["A", "O"]);
    expect(namePhases(["Receive", "Check", "Register", "Pay"])).toEqual([]);
  });

  it("keep to renamed and merged steps, and their tables to renamed phases", () => {
    expect(followPhases(phases, (name) => [name])).toBe(phases);
    expect(followPhases(phases, (name) => name === "Receive" || name === "Register" ? ["Take in"] : [name])[0]).toEqual({ name: "Intake", steps: ["Take in"] });
    const tables = [{ rows: "started:month", columns: null, show: "phase:Check", more: [{ show: "cases" }] }] as unknown as Parameters<typeof tablesWithPhases>[0];
    expect(tablesWithPhases(tables, new Map([["Check", "Review"]]))[0].show).toBe("phase:Review");
    expect(tablesWithPhases(tables, new Map([["Intake", "Start"]]))).toBe(tables);
    expect(setupPhrases({ targets: [], phases, compare: null })).toEqual(["the phases “Intake”, “Check”, “Payment”"]);
  });

  it("are read back without what cannot be one", () => {
    expect(readPhases([{ name: " Intake ", steps: ["a", "a", "b", 3] }, { name: "Intake", steps: ["c"] }, { name: "Late", steps: ["a"] }, { name: "Check", steps: ["b", "c"] }, null, { name: "x" }])).toEqual([{ name: "Intake", steps: ["a", "b"] }, { name: "Check", steps: ["c"] }]);
    expect(readPhases("no")).toEqual([]);
  });
});
