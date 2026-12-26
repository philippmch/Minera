// Round LM-C218: answers of online forms, status lists, numbers that start over, and a hold that stands on one time a step was done.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, tellingColumns, waitStandOuts } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { caseColumnSlices } from "../src/case-columns";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { filledInBy, formAnswers } from "../src/csv-each-row";
import { dateStepColumns, stepNames } from "../src/csv-milestones";
import { stepDurationColumns } from "../src/csv-step-duration";
import { fileWithVisits, guessedVisits, numbersStartOver, readComings } from "../src/csv-visits";
import { marksSlices } from "../src/marked-steps";
import { namesCases, withoutBeginning } from "../src/restarted-numbers";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const at = (hours: number) => new Date(START + hours * HOUR).toISOString().slice(0, 19).replace("T", " ");
const table = (size: number, row: (index: number) => (string | number)[]) => Array.from({ length: size }, (_, index) => row(index).map(String));
const csv = (names: readonly string[], rows: readonly string[][]) => new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "table.csv");
const steps = (names: readonly string[], rows: readonly string[][]) => dateStepColumns(names, rows)?.dates.filter(({ step }) => step).map(({ name }) => name);
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;

describe("the answers of an online form", () => {
  const names = ["Timestamp", "Email Address", "Type of leave", "First day of leave", "Last day of leave", "Manager", "Approved?", "Approved on", "Entered in payroll"];
  const rows = table(80, (index) => [at(index * 7), `user${index % 23}@example.com`, ["Annual", "Unpaid"][index % 2], at(index * 7 + 900).slice(0, 10), at(index * 7 + 1100).slice(0, 10), ["S. Beck", "K. Osei"][index % 2], "Yes", at(index * 7 + 20 + index % 9), index % 5 ? at(index * 7 + 70).slice(0, 10) : ""]);
  it("are a case each, and the days asked for are no steps", () => {
    expect(formAnswers(names, rows)).toBe(true);
    expect(dateStepColumns(names, rows)).toMatchObject({ likely: true, eachRow: true });
    expect(steps(names, rows)).toEqual(["Timestamp", "Approved on", "Entered in payroll"]);
  });
  it("begin with being sent in, by who filled them in", () => {
    expect(stepNames(["Timestamp", "Approved on", "Entered in payroll"])).toEqual(["Submitted", "Approved", "Entered in payroll"]);
    expect(stepNames(["Timestamp"])).toEqual(["Timestamp"]);
    expect(filledInBy(names, rows)).toBe("Email Address");
    expect(filledInBy(["Timestamp", "Your name", "Which room?"], table(30, (index) => [at(index), ["Mia", "Tom", "Ada"][index % 3], "Gym"]))).toBe("Your name");
    expect(filledInBy(["Order", "Email Address", "Paid on"], rows.map((row) => row.slice(0, 3)))).toBeUndefined();
  });
  it("may say what was decided", () => {
    const decided = names.map((name) => name === "Approved?" ? "Decision" : name), some = rows.map((row, index) => row.map((value, place) => place === 6 ? ["Approved", "Declined"][index % 2] : value));
    expect(dateStepColumns(decided, some)).toMatchObject({ likely: true, eachRow: true });
  });
});

describe("numbers that start over", () => {
  /** A kitchen's orders, numbered from 1 to `most` and then from 1 again. */
  const kitchen = (most: number, orders = 400) => Array.from({ length: orders }, (_, order) => ["Order placed", "Started", "Ready", "Served"].map((step, place) => [String(1 + order % most), step, at(order * 0.25 + place * 0.2), ["Mia", "Tom", "Ada"][(order + place) % 3]])).flat().sort((a, b) => a[2] < b[2] ? -1 : 1);
  const names = ["Ticket #", "Status", "Timestamp", "Employee"], roles = { caseColumn: "Ticket #", activityColumn: "Status", timestampColumn: "Timestamp", resourceColumn: "Employee" };
  const guess = (rows: string[][]) => guessedVisits(csv(names, rows), ",", names, rows.slice(0, 200), roles, { time: "Timestamp" }, guessedCsvRoles);
  it("make a new case each time one comes back, and keep who did the steps", async () => {
    const rows = kitchen(99), found = await guess(rows);
    expect(found).toMatchObject({ of: "Ticket #", again: true, roles });
    // The picker clears its own roles before it takes these.
    expect(found!.roles).not.toBe(roles);
    const made = await fileWithVisits(csv(names, rows), ",", { time: "Timestamp", of: "Ticket #" }, found!.pause!);
    const lines = (await made.file.text()).trim().split("\n").slice(1), head = (await made.file.text()).split("\n")[0].split(","), ids = new Set(lines.map((line) => line.split(",")[head.indexOf(made.column)]));
    expect(ids.size).toBe(400);
  });
  it("are left alone where each number is one case, however long it waits", async () => {
    expect((await guess(kitchen(400)))?.again).toBeUndefined();
    const roll = dice(7), rows = Array.from({ length: 300 }, (_, order) => { let time = order * 3; return ["Reported", "Seen", "Repaired", "Closed"].map((step) => [String(order + 1), step, at(time += 1 + 400 * roll() ** 3), "Mia"]); }).flat().sort((a, b) => a[2] < b[2] ? -1 : 1);
    expect(numbersStartOver(await readComings(csv(names, rows), ",", { time: "Timestamp", of: "Ticket #" }, "Status"))).toBeNull();
  });
  it("are no kind of case", () => {
    const traces = Array.from({ length: 60 }, (_, index) => ({ case_id: `${1 + index % 20} 2026-03-0${1 + Math.floor(index / 20)} 09:00`, attributes: {}, events: [0, 1].map((activity) => ({ activity, timestamp: new Date(START + (index + activity) * HOUR).toISOString(), attributes: { "Ticket #": String(1 + index % 20), Channel: ["App", "Counter"][index % 2] } })) })) as unknown as Trace[];
    expect(withoutBeginning(traces[0].case_id)).toBe("1");
    expect(namesCases(traces, "Ticket #")).toBe(true);
    expect(namesCases(traces, "Channel")).toBe(false);
    expect(tellingColumns(attributeBreakdowns(traces)).map(({ key }) => key)).toEqual(["Channel"]);
    expect([...wholly(caseColumnSlices(traces)).values()].map(({ label }) => label)).toEqual(["Channel"]);
    // Cases called by a number of their own, which some logs hold as one.
    const numbered = traces.map((trace, index) => ({ ...trace, case_id: 7000 + index, events: trace.events.map((event) => ({ ...event, attributes: { Order: String(7000 + index) } })) })) as unknown as Trace[];
    expect(namesCases(numbered, "Order")).toBe(false);
    // A machine's name is one.
    const machines = traces.map((trace, index) => ({ ...trace, case_id: `Press ${"AB"[index % 2]} 2026-03-01 09:00`, events: trace.events.map((event) => ({ ...event, attributes: { Machine: `Press ${"AB"[index % 2]}` } })) })) as unknown as Trace[];
    expect(namesCases(machines, "Machine")).toBe(false);
  });
  it("in a list with the dates of each number's way leave a case on each row", () => {
    const queue = ["Ticket", "Service", "Issued", "Called", "Finished"], rows = table(120, (index) => [`A${String(1 + index % 30).padStart(3, "0")}`, ["Loan", "Cash"][index * 7 % 3 % 2], at(index % 30 / 4 + 24 * Math.floor(index / 30)), at(index % 30 / 4 + 24 * Math.floor(index / 30) + 0.2), at(index % 30 / 4 + 24 * Math.floor(index / 30) + 0.4)]);
    expect(dateStepColumns(queue, rows)).toMatchObject({ likely: true, eachRow: true });
  });
});

describe("a hold that stands on one time a step was done", () => {
  const names = ["Clean", "Etch", "Test"], WAIT = 60;
  /** Lots etched three times; one in four is held for days before one of them, with a code on it. */
  const lots = () => { const roll = dice(218); return Array.from({ length: 1200 }, (_, index) => {
    const held = roll() < 0.25 ? Math.floor(3 * roll()) : -1, events: unknown[] = [];
    let time = START + index * HOUR;
    for (let round = 0; round < 3; round++) for (const activity of [0, 1]) events.push({ activity, timestamp: new Date(time += (activity === 1 && held === round ? WAIT : 4 + 3 * roll()) * HOUR).toISOString(), attributes: activity === 1 && held === round ? { HoldCode: "PARTICLE" } : {} });
    events.push({ activity: 2, timestamp: new Date(time += 5 * HOUR).toISOString(), attributes: {} });
    return { case_id: `L${index}`, attributes: {}, events } as unknown as Trace;
  }); };
  const traces = lots(), columns = attributeBreakdowns(traces);
  it("is known as one of a step, not of the lot", () => {
    expect(wholly(marksSlices(traces, columns)).get("HoldCode")).toEqual({ oneTime: true, usualSteps: true });
  });
  it("is told as why that step waited and why the lot took longer", () => {
    const wait = waitStandOuts(traces, columns, names).find(({ key }) => key === "HoldCode");
    expect(wait).toBeDefined();
    expect(wait!.median / 3600).toBeCloseTo(WAIT, 0);
    expect(durationStandOuts(traces, columns, names).some(({ key, value }) => key === "HoldCode" && value === "PARTICLE")).toBe(true);
  });
});

describe("a list of calls", () => {
  const names = ["Call ID", "Agent", "Time", "Outcome", "Talk time (sec)"];
  /** Two agents who take one call after another; the time is when each began, or ended. */
  const calls = (side: "start" | "end") => { const roll = dice(5), free = [0, 0]; return table(120, (index) => { const who = index % 2, took = 0.05 + 0.2 * roll(), from = free[who]; free[who] = from + took + 0.01; return [`C-${index}`, ["Dora", "Ken"][who], at(side === "start" ? from : from + took), "Answered", Math.round(took * 3600)]; }); };
  it("has its talk time after the time or before it, as each agent's calls do not overlap", () => {
    for (const side of ["start", "end"] as const) expect(stepDurationColumns(names, calls(side), "Time", "Call ID")[0]).toMatchObject({ name: "Talk time (sec)", side });
  });
});

describe("a step's place in its case", () => {
  it("adds up to nothing", () => {
    for (const name of ["OpSeq", "Seq", "Seq No"]) expect(amountKind(name)).toBeNull();
    expect(amountKind("Total cost")).not.toBeNull();
  });
});
