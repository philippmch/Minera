// Round LM-C111: Compare tells the wait of steps that run side by side and where cases go on from a step; exports no round had tried.
import { describe, expect, it } from "vitest";
import { suggestCsvColumns } from "../src/app-logic";
import { caseAmountSlices } from "../src/case-amounts";
import { compareSlices, comparisonSentences, comparisonTables, timeWords, type Comparison } from "../src/compare";
import { changeLogColumns } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { guessedVisits } from "../src/csv-visits";
import { casesOfLogSlices } from "../src/flat-cases";
import { groupOverview, overviewSentences, timeOf } from "../src/group-overview";
import { nextStepSlices, toldNext } from "../src/next-steps";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

const DAY = 1440;
const trace = (id: string, steps: readonly (readonly [number, number])[]): Trace =>
  ({ case_id: id, attributes: {}, events: [...steps].sort((a, b) => a[1] - b[1]).map(([activity, minute]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString(), attributes: {} })) }) as unknown as Trace;
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const group = (short: string, others: string) => [{ short, words: `the cases from the ${short}` }, { short: others, words: "the other cases" }] as const;
const said = (compared: Comparison) => comparisonSentences(compared, group("north", "Others"), { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(words);

describe("steps side by side on Compare", () => {
  // Three reviews, assigned one after the other and done in any order; the structural one takes 12 days longer in the north.
  const names = ["Received", "Zoning review assigned", "Fire review assigned", "Structural review assigned", "Zoning review completed", "Fire review completed", "Structural review completed", "Decision"];
  const north = (index: number) => index % 4 === 0;
  const traces = Array.from({ length: 480 }, (_, index) => {
    const start = index * DAY, spread = (by: number) => (index * by) % 97 / 97 * 6 * DAY;
    const done = [5 * DAY + spread(31), 5 * DAY + spread(57), (north(index) ? 18 : 6) * DAY + spread(13)].map((took, at) => start + (at + 1) * 60 + took);
    return trace(`P${index}`, [[0, start], [1, start + 60], [2, start + 120], [3, start + 180], ...done.map((at, review) => [4 + review, at] as const), [7, Math.max(...done) + DAY]]);
  });
  const { table } = wholly(logCasesSlices(traces, names)), sides = Uint8Array.from(traces, (_, index) => north(index) ? 1 : 2);
  const wait = "between “Structural review assigned” and “Structural review completed”";
  it("name the step each waits for, not whichever ended before it", () => {
    const compared = wholly(compareSlices(table, sides, calendarSeconds))!;
    expect(compared.overlapping).toBe(true);
    expect(timeWords(compared.times[0], names)).toBe(wait);
    expect(said(compared).find((line) => line.startsWith("On average"))).toMatch(new RegExp(`: \\S+ days more ${wait}\\.$`));
    expect(comparisonTables(compared, group("north", "Others")).find(({ name }) => name === "Where the time goes")!.rows[Symbol.iterator]().next().value!.slice(0, 2)).toEqual([names[3], names[6]]);
  });
  it("are told of every group side by side, while its bars still add up to the duration", () => {
    const site = (name: string, own: boolean) => ({ id: name, name: { short: name, words: name }, holds: (index: number) => north(index) === own });
    const overview = groupOverview(table, [site("North", true), site("South", false)], calendarSeconds)!;
    expect(overviewSentences(overview, longDuration).map(words)[0]).toContain(`days more ${wait}`);
    expect(overview.waits.map((time) => timeWords(time, names))).toContain(wait);
    expect(timeOf(overview, overview.times.length)).toBe(overview.waits[0]);
    for (const row of overview.rows) expect(row.perCase.reduce((sum, value) => sum + value, 0)).toBeCloseTo(row.mean, 3);
  });
  it("leave a log whose steps follow each other as it was", () => {
    const orders = Array.from({ length: 80 }, (_, index) => trace(`O${index}`, [[0, index * DAY], [1, index * DAY + 60 + index], [2, index * DAY + 300 + 20 * (index % 2)]]));
    const compared = wholly(compareSlices(wholly(logCasesSlices(orders, ["Ordered", "Paid", "Shipped"])).table, Uint8Array.from(orders, (_, index) => 1 + index % 2), calendarSeconds))!;
    expect(compared.overlapping).toBe(false);
    expect(compared.times).toHaveLength(2);
    expect(compared.times.reduce((sum, { perCase }) => sum + perCase[0], 0)).toBeCloseTo(compared.groups[0].mean, 3);
  });
  it("are no ways on from each other", () => {
    expect(wholly(nextStepSlices(table, sides)).filter(({ from }) => from >= 4 && from < 7)).toEqual([]);
  });
});

describe("where cases go on from a step", () => {
  // Agencies' applicants come to an offer less often, and turn down half of them, the others one in ten.
  const names = ["Applied", "Rejected", "Offer sent", "Offer accepted", "Offer declined", "Contract signed"];
  const traces = Array.from({ length: 900 }, (_, index) => {
    const at = index * 100, agency = index % 3 === 0, offered = Math.floor(index / 3) % 4 === 0, declined = Math.floor(index / 12) % (agency ? 2 : 10) === 0;
    return trace(`A${index}`, [[0, at], ...(!offered ? [[1, at + DAY]] : [[2, at + DAY], ...(declined ? [[4, at + 2 * DAY]] : [[3, at + 2 * DAY], [5, at + 3 * DAY]])]) as [number, number][]]);
  });
  const { table } = wholly(logCasesSlices(traces, names)), sides = Uint8Array.from(traces, (_, index) => index % 3 === 0 ? 1 : 2);
  it("is told of those that come to it", () => {
    const compared = wholly(compareSlices(table, sides, calendarSeconds))!, [first] = compared.next;
    expect([names[first.from], first.of]).toEqual(["Offer sent", [75, 150]]);
    expect(said(compared).filter((line) => line.includes("come to"))).toEqual(["51% of those that come to “Offer sent” go on to “Offer declined”, 11% of the other cases."]);
    const sheet = comparisonTables(compared, group("north", "Others")).find(({ name }) => name === "What comes next")!;
    expect([...sheet.rows].find((row) => row[1] === "Offer declined")!.slice(2, 4)).toEqual([75, 38]);
  });
  it("is no news of the step the cases were picked by", () => {
    const { next } = wholly(compareSlices(table, sides, calendarSeconds))!;
    expect(toldNext(next, names.indexOf("Offer sent"), 3)).toEqual([]);
  });
  it("says nothing of groups dealt out alike", () => {
    expect(wholly(nextStepSlices(table, Uint8Array.from(traces, (_, index) => 1 + Math.floor(index / 450)))).filter(({ notable }) => notable)).toEqual([]);
  });
});

describe("exports of tools no round had tried", () => {
  const time = (index: number) => new Date(Date.UTC(2025, 8, 1, 8) + index * 420_000).toISOString().slice(0, 19) + "Z";
  it("AWX's job events go by the job, not the host it ran on", () => {
    const tasks = ["Gathering Facts", "Install packages", "Copy config", "Restart service", "Smoke test"];
    const rows = Array.from({ length: 200 }, (_, index) => [String(22000 + Math.floor(index / 5)), String(index % 5 + 1), "deploy-web.yml", tasks[index % 5], `web0${Math.floor(index / 5) * 7 % 6}`, "ok", time(index), time(index + 0.5)]);
    expect(guessCsvRoles(["job", "counter", "playbook", "task", "host_name", "event_status", "start", "end"], rows)).toMatchObject({ caseColumn: "job", activityColumn: "task", timestampColumn: "end" });
  });
  it("a task's closed date is when it was done", () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`a${index}f`, `Purchase Request:${4100 + Math.floor(index / 3)}`, ["Submit request", "Manager approval", "Issue PO"][index % 3], ["Ana Costa", "Ben Hill"][index % 2], time(index), time(index + 20), time(index + 300)]);
    expect(guessCsvRoles(["Task ID", "Instance name", "Task subject", "Closed by", "Received date", "Closed date", "Due date"], rows)).toMatchObject({ caseColumn: "Instance name", activityColumn: "Task subject", timestampColumn: "Closed date" });
  });
  it("Redmine's journals and Smartsheet's activity log are histories of a field", () => {
    const states = ["New", "In Progress", "Resolved"];
    const journal = Array.from({ length: 60 }, (_, index) => [`${3300 + Math.floor(index / 3)}`, "Status", states[index % 3 - 1] ?? "", states[index % 3], time(index)]);
    expect(changeLogColumns(["Issue #", "Property", "Old value", "Value", "Created on"], journal)).toMatchObject({ field: "Property", value: "Value", old: "Old value", preferred: "Status" });
    const sheet = journal.map(([id, , , value, at]) => ["Update Cells", `Row ${id}`, "Status", value, at]);
    expect(changeLogColumns(["Action", "Row", "Column", "New Value", "Date/Time"], sheet)).toMatchObject({ field: "Column", value: "New Value", preferred: "Status" });
  });
  it("IBM's task list is no table of one row per case with its dates across", () => {
    const names = ["Task ID", "Instance name", "Task subject", "Closed by", "Received date", "Closed date"];
    const rows = Array.from({ length: 120 }, (_, index) => [`a${index}f`, `Purchase Request:${4100 + Math.floor(index / 3)}`, ["Submit request", "Manager approval", "Issue PO"][index % 3], ["Ana Costa", "Ben Hill"][index % 2], time(index), time(index + 20)]);
    expect(milestoneColumns(names, rows)).toBeNull();
    // The same dates without a task are the steps of each request.
    expect(milestoneColumns(["Request ID", "Subject", "Received date", "Closed date"], rows.map((row, index) => [`R${index}`, `Laptop for desk ${index}`, row[4], row[5]]))?.caseColumn).toBe("Request ID");
  });
  it("a phone system's calls go by the call, not by the line they came in on", () => {
    const rows = Array.from({ length: 120 }, (_, index) => [String(2400000 + index), "inbound", index % 7 < 4 ? "Support" : "Sales", ["Finn Moe", "Ben Hill", "Ana Costa"][index % 3], time(index), time(index + 0.1), time(index + 0.5)]);
    expect(milestoneColumns(["call id", "direction", "number name", "agent", "started at", "answered at", "ended at"], rows)?.caseColumn).toBe("call id");
  });
  it("a pipeline's name is no case where its runs have ids", () => {
    expect(suggestCsvColumns(["id", "case:name", "name", "startTime"]).caseColumn).not.toBe("case:name");
    expect(suggestCsvColumns(["case:name", "step", "time"]).caseColumn).toBe("case:name");
  });
  it("sign-ins go by the user, not by the address they came from", async () => {
    const names = ["date", "type_description", "client_name", "user_id", "ip"];
    const rows = Array.from({ length: 180 }, (_, index) => [time(index), ["Success Login", "Success Exchange", "Success Logout"][index % 3], "Shop App", `auth0|${(7919 * (1 + Math.floor(index / 3))).toString(16)}e0b7`, `10.0.${Math.floor(index / 3)}.7`]);
    const file = new File([[names, ...rows].map((row) => row.join(",")).join("\n")], "auth0.csv");
    const visits = await guessedVisits(file, ",", names, rows, { caseColumn: "ip", activityColumn: "type_description", timestampColumn: "date", resourceColumn: "user_id" }, { time: "date" }, guessCsvRoles);
    expect(visits).toMatchObject({ pause: undefined, roles: { caseColumn: "user_id", activityColumn: "type_description", resourceColumn: undefined } });
  });
});

describe("a filter for one value", () => {
  it("does not tell of the other values of its column", () => {
    const cases = Array.from({ length: 300 }, (_, index) => ({ ...trace(`R${index}`, [[0, index * 60], [1, index * 60 + 30 + index % 7]]), attributes: { Bench: `Bench ${1 + index % 3}`, Device: index % 3 === 0 && index % 2 ? "Tablet" : "Phone" } })) as unknown as Trace[];
    const table = wholly(casesOfLogSlices(cases, ["Received", "Returned"]));
    const lines = said(wholly(compareSlices(table, Uint8Array.from(cases, (_, index) => index % 3 === 0 ? 1 : 2), calendarSeconds))!);
    expect(lines.filter((line) => line.includes("Bench"))).toEqual([]);
    expect(lines.some((line) => line.includes("Device “Tablet”"))).toBe(true);
  });
});

describe("what applicants earn", () => {
  const amounts = (column: string) => wholly(caseAmountSlices(Array.from({ length: 40 }, (_, index) => ({ ...trace(`A${index}`, [[0, index * DAY], [1, index * DAY + 60]]), attributes: { [column]: String(41_000 + 750 * index) } })) as unknown as Trace[], ["Applied", "Hired"])).columns.map(({ label }) => label);
  it("is not added up, what is paid out is", () => {
    expect(amounts("Salary")).toEqual([]);
    expect(amounts("Net salary")).toEqual(["Net salary"]);
  });
});
