// Round LM-C92: steps told by their whole life read as one, and tables split into rows and cells faster.
import { describe, expect, it } from "vitest";

import { casesOfLogSlices } from "../src/flat-cases";
import { csvHeaderNames, csvRecords, lastRecordEnd } from "../src/app-logic";
import { attributeBreakdowns, dateColumnKind } from "../src/attribute-breakdown";
import { fileWithJsonCells, jsonCellsText } from "../src/csv-json-cells";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { fileWithRunNumbers, runNumbersText } from "../src/csv-run-numbers";
import { stepsNamedTwice, stepsReadTogether } from "../src/csv-step-marks";
import { HOLD_COLUMN, SEEN_UNTIL, stepTiming } from "../src/step-durations";
import { wholly } from "../src/slices";
import { fileWithLivedSteps, livedSteps, stepMoment, tellsWholeLives, wholeLifecycle, xesWithLivedSteps, type Moment } from "../src/step-lifecycle";
import { stepStays, stepStayTable } from "../src/step-stays";
import type { Trace } from "../src/types";

const file = (name: string, text: string) => new File([text], name);
const HOUR = 3_600_000;
/** "W start 8": the step W starts at 8. */
const moments = (...events: string[]): Moment[] => events.map((event) => { const [step, word, at] = event.split(" "); return { step, moment: stepMoment(word)!, at: Number(at) * HOUR, time: at }; });

describe("round LM-C92: the steps of a case from their whole life", () => {
  it("makes one step of its schedule, start, pauses and end", () => {
    expect(livedSteps(moments("W schedule 1", "W start 3", "W suspend 4", "W resume 9", "W suspend 10", "W complete 12"))).toEqual([{ row: 5, start: "3", waiting: "1", held: 7 * HOUR, paused: true, outcome: "completed" }]);
  });

  it("keeps steps that overlap, never end or never begin, each as one", () => {
    const steps = livedSteps(moments("A schedule 1", "A withdraw 2", "B start 3", "B start 4", "B complete 5", "C schedule 6", "D complete 7", "B ate_abort 8", "E start 9", "E suspend 10"));
    expect(steps.map(({ row, start, outcome }) => [row, start, outcome])).toEqual([[1, undefined, "withdrawn"], [4, "3", "completed"], [5, undefined, "not begun"], [6, undefined, "completed"], [7, "4", "aborted"], [8, undefined, "not finished"]]);
  });

  it("does not guess the start of a step first seen at its pause", () => {
    expect(livedSteps(moments("W suspend 2", "W resume 5", "W complete 6"))).toEqual([{ row: 2, start: undefined, waiting: undefined, held: 3 * HOUR, paused: true, outcome: "completed" }]);
  });

  it("tells whole lives from statuses, and from starts and ends alone", () => {
    expect(wholeLifecycle(["SCHEDULE", "START", "COMPLETE"])).toBe(true);
    expect(wholeLifecycle(["start", "complete"])).toBe(false);
    expect(wholeLifecycle(["start", "complete", "In Progress"])).toBe(false);
    const lived = Array.from({ length: 8 }, (_, id) => ["schedule", "start", "complete"].map((value) => ({ id: String(id), step: "W", value }))).flat();
    expect(tellsWholeLives(lived)).toBe(true);
    // Starts that no end follows: something else is recorded.
    expect(tellsWholeLives(lived.map((event, at) => event.value === "complete" && at > 2 ? { ...event, step: "Other" } : event))).toBe(false);
  });
});

describe("round LM-C92: logs with whole lifecycles", () => {
  const rows = ["o1,Check,schedule,2025-03-03 08:00:00,Ann", "o1,Check,start,2025-03-03 09:00:00,Ann", "o1,Check,suspend,2025-03-03 10:00:00,Ann", "o1,Check,resume,2025-03-03 13:00:00,Bo", "o1,Check,complete,2025-03-03 14:00:00,Bo", "o1,\"Close, file\",complete,2025-03-03 15:00:00,Bo", "o2,Check,schedule,2025-03-03 08:00:00,Ann", "o2,Check,withdraw,2025-03-03 08:30:00,Ann"];
  const columns = { id: "case", step: "activity", time: "time", lifecycle: "lifecycle" };

  it("reads a table's as one row a step, with a way back", async () => {
    const picked = file("log.csv", `case,activity,lifecycle,time,who\n${rows.join("\n")}\n`), read = (await fileWithLivedSteps(picked, ",", columns, picked))!;
    expect((await read.text()).trim().split("\n")).toEqual([
      "case,activity,time,who,start_timestamp,waiting since,on hold (hours),step outcome",
      "o1,Check,2025-03-03 14:00:00,Bo,2025-03-03 09:00:00,2025-03-03 08:00:00,3,completed",
      "o1,\"Close, file\",2025-03-03 15:00:00,Bo,,,,completed",
      "o2,Check,2025-03-03 08:30:00,Ann,,2025-03-03 08:00:00,,withdrawn",
    ]);
    expect(stepsReadTogether(read)?.apart).toBe(picked);
    expect(stepsReadTogether(read)?.text).toContain("how long it was on hold");
  });

  it("leaves a table alone where a row says something else", async () => {
    const other = file("log.csv", `case,activity,lifecycle,time,who\n${rows.join("\n")}\no2,Check,In Progress,2025-03-04 08:00:00,Ann\n`);
    expect(await fileWithLivedSteps(other, ",", columns, other)).toBeNull();
  });

  const event = (step: string, word: string, at: string) => `<event><string key="concept:name" value="${step}"/><string key="lifecycle:transition" value="${word}"></string><date key="time:timestamp" value="2025-03-03T${at}:00+01:00"/></event>`;
  const log = (own: (id: number) => string[]) => file("log.xes", `<log><global scope="event"><string key="lifecycle:transition" value="UNKNOWN"/></global>\n${Array.from({ length: 6 }, (_, id) => `<trace><string key="concept:name" value="${id}"/>${own(id).join("")}</trace>`).join("\n")}\n</log>`);

  it("reads an XES log's as it opens, whatever stands before its traces", async () => {
    const picked = log(() => [event("Check", "SCHEDULE", "08:00"), event("Check", "START", "09:00"), event("Check", "COMPLETE", "10:00"), event("Close", "COMPLETE", "11:00")]), text = await (await xesWithLivedSteps(picked, picked))!.text();
    expect(text.match(/<event>/g)).toHaveLength(12);
    expect(text.match(/lifecycle:transition/g)).toHaveLength(1);
    expect(text).toContain('<event><string key="concept:name" value="Check"/><date key="time:timestamp" value="2025-03-03T10:00:00+01:00"/><date key="start_timestamp" value="2025-03-03T09:00:00+01:00"/><date key="waiting since" value="2025-03-03T08:00:00+01:00"/></event>');
    expect(text.trim().endsWith("</log>")).toBe(true);
  });

  it("opens an XES log of ends alone, or of statuses, as it is", async () => {
    const ends = log(() => [event("Check", "complete", "09:00")]), statuses = log(() => [event("Check", "start", "08:00"), event("Check", "Assigned to IT", "08:30"), event("Check", "complete", "09:00")]);
    expect(await xesWithLivedSteps(ends, ends)).toBeNull();
    expect(await xesWithLivedSteps(statuses, statuses)).toBeNull();
  });
});

describe("round LM-C92: time on hold", () => {
  const traces = Array.from({ length: 30 }, (_, at) => ({ case_id: `c${at}`, attributes: {}, events: [
    { activity: 0, timestamp: "2025-03-03T08:00:00Z", attributes: {} },
    { activity: 1, timestamp: `2025-03-03T${String(12 + at % 5).padStart(2, "0")}:00:00Z`, attributes: { start_timestamp: "2025-03-03T08:00:00Z", [HOLD_COLUMN]: "3" } },
  ] })) as unknown as Trace[];
  const activities = [{ name: "Open" }, { name: "Check" }] as never;

  it("is told of each step, and not in working hours", () => {
    const timing = stepTiming({ activities }, traces, { kind: "column", key: "start_timestamp", dayFirst: false });
    expect(timing.durations).toMatchObject([{ activity: "Check", count: 30, total: 30 * 6 * 3600, held: 30 * 3 * 3600 }]);
    expect(timing.heldShare).toBeCloseTo(0.5);
    const working = stepTiming({ activities }, traces, { kind: "column", key: "start_timestamp", dayFirst: false }, 8, (from, to) => (to - from) / 2000);
    expect(working.durations[0].held).toBeUndefined();
  });

  it("is no reason why cases take long", () => {
    expect(attributeBreakdowns(traces).find((entry) => entry.key === HOLD_COLUMN)?.restates).toBe("duration");
  });
});

describe("round LM-C92: the last state of a daily list", () => {
  it("is counted apart, with how long cases had been in it", () => {
    const trace = (until: string | null) => ({ case_id: "c", attributes: {}, events: [{ activity: 0, timestamp: "2025-03-03T00:00:00Z", attributes: {} }, { activity: 1, timestamp: "2025-03-05T00:00:00Z", attributes: {} }, { activity: 0, timestamp: "2025-03-06T00:00:00Z", attributes: until ? { [SEEN_UNTIL]: until } : {} }] });
    const [open] = stepStays(["Open", "Asked"], [trace("2025-03-10"), trace("2025-03-08"), trace(null)] as never);
    expect(open).toMatchObject({ activity: "Open", count: 3, last: 3, median: 2 * 86_400, soFar: 3 * 86_400 });
    expect([...stepStayTable([open], false).rows][0].at(-1)).toBe(72);
  });

  it("is no date the cases were due by", () => {
    const traces = (key: string) => Array.from({ length: 20 }, (_, at) => ({ case_id: `c${at}`, attributes: {}, events: [
      { activity: 1, timestamp: "2025-03-05T00:00:00Z", attributes: { [key]: `2025-03-${String(8 + at).padStart(2, "0")}` } },
    ] })) as unknown as Trace[];
    const read = (key: string) => {
      const log = traces(key), entry = attributeBreakdowns(log).find((column) => column.key === key)!;
      return [wholly(casesOfLogSlices(log, ["Open", "Asked"])).dates!.size, dateColumnKind(log, entry), entry.restates];
    };
    expect(read("due until")).toEqual([1, "deadline", undefined]);
    expect(read(SEEN_UNTIL)).toEqual([0, null, "step"]);
  });
});

describe("round LM-C92: a table's rows and cells", () => {
  it("are split as before", () => {
    const text = "a,b\r\n\"x \"\"1\"\"\ny\",12\" screen\r\n  \n;\"open";
    expect(csvRecords(text, false, 10)).toEqual(["a,b", "\"x \"\"1\"\"\ny\",12\" screen", ";\"open"]);
    expect(csvRecords(text, true, 10)).toHaveLength(2);
    expect(csvRecords(text, false, 1)).toEqual(["a,b"]);
    expect(text.slice(lastRecordEnd(text))).toBe(";\"open");
    expect(csvHeaderNames("\"x \"\"1\"\"\ny\",12\" screen,,\"a\"b,\"open", ",")).toEqual(["x \"1\"\ny", "12\" screen", "", "ab", "open"]);
  });

  it("read the fields of records that come only far down", async () => {
    const row = (at: number) => `${at},"${JSON.stringify(at === 60_000 ? { order: `O${at}`, late: "yes" } : { order: `O${at}`, city: { name: "Bonn", note: "x".repeat(40) } }).replace(/"/g, "\"\"")}"`;
    const text = `id,payload\n${Array.from({ length: 60_001 }, (_, at) => row(at)).join("\n")}\n`, read = (await fileWithJsonCells(file("events.csv", text), text.slice(0, 1 << 16), true))!, lines = (await read.text()).trim().split("\n");
    expect(text.length).toBeGreaterThan(1 << 22);
    expect(lines).toHaveLength(60_002);
    expect([lines[0], lines[1].slice(0, 12), lines.at(-1)]).toEqual(["id,order,city.name,city.note,late", "0,O0,Bonn,xx", "60000,O60000,,,yes"]);
    expect(jsonCellsText(read)).toContain("“late”");
  });
});

describe("round LM-C92: columns guessed", () => {
  const header = (names: string[], rows: string[][]) => file("runs.csv", [names, ...rows].map((row) => row.join(",")).join("\n") + "\n");
  const runs = (jobs: string[], id: (n: number) => string) => jobs.flatMap((job) => Array.from({ length: 30 }, (_, n) => ["extract", "load", "publish"].map((task, at) => [task, job, id(n), `2025-03-${String(1 + n % 28).padStart(2, "0")} 02:0${at}:00`]))).flat();

  it("takes a job and its run's number together for the case where jobs share the numbers", async () => {
    const names = ["task_id", "dag_id", "run_id", "end_date"], table = header(names, runs(["sales", "crm"], (n) => `scheduled ${n}`)), text = await table.text();
    const read = (await fileWithRunNumbers(table, text, false))!, lines = (await read.text()).trim().split("\n").map((line) => line.split(","));
    expect(lines[0].at(-1)).toBe("dag_id + run_id");
    expect(new Set(lines.slice(1).map((row) => row.at(-1))).size).toBe(60);
    expect(guessCsvRoles(lines[0], lines.slice(1, 200))).toMatchObject({ caseColumn: "dag_id + run_id", activityColumn: "task_id" });
    expect(runNumbersText(read)).toContain("“dag_id + run_id”");
  });

  it("leaves runs alone whose number is their own, or that have one job", async () => {
    const names = ["task_id", "dag_id", "run_id", "end_date"];
    for (const table of [header(names, runs(["sales"], String)), header(names, runs(["sales", "crm"], (n) => String(9_000_000_000 + n)))]) expect(await fileWithRunNumbers(table, await table.text(), false)).toBeNull();
    // The jobs of a run are its steps.
    const jobs = header(["run", "job", "finished_at"], runs(["build", "test"], String).map(([, job, run, at]) => [run, job, at]));
    expect(await fileWithRunNumbers(jobs, await jobs.text(), false)).toBeNull();
  });

  it("takes the door for the step, not whether it opened", () => {
    const names = ["Date", "Time", "Card Number", "Cardholder", "Door", "Event"], doors = ["Main Entrance IN", "Office", "Canteen", "Main Entrance OUT"];
    const rows = Array.from({ length: 80 }, (_, at) => ["03/03/2025", `${String(8 + (at >> 3)).padStart(2, "0")}:${String((at & 7) * 7).padStart(2, "0")}:00`, String(40_000 + at % 10), `Ann ${at % 10}`, doors[(at >> 1) % 4], at % 30 ? "Access Granted" : "Access Denied"]);
    expect(guessedCsvRoles(names, rows)).toMatchObject({ caseColumn: "Card Number", activityColumn: "Door" });
    // With no place beside it, it is all there is.
    expect(guessedCsvRoles(names.filter((name) => name !== "Door"), rows.map((row) => row.filter((_, at) => at !== 4)))).toMatchObject({ activityColumn: "Event" });
  });

  it("never takes the sentences that tell the steps for the case", () => {
    const rows = Array.from({ length: 60 }, (_, at) => [`2025-03-03 08:${String(at).padStart(2, "0")}:00`, `Student ${at % 12}`, ["Course viewed", "Quiz started"][at % 2], `The user with id '${at % 12}' did ${at % 8}.`]);
    const names = ["Time", "User full name", "Event name", "Description"];
    expect(guessCsvRoles(names, rows).caseColumn).toBe("Description");
    expect(guessCsvRoles(names, rows, "Description").caseColumn).toBe("User full name");
  });

  it("reads a list of runs by the dates of each, not by its branch", () => {
    const names = ["id", "name", "head_branch", "event", "status", "created_at", "run_started_at", "updated_at"];
    const rows = Array.from({ length: 30 }, (_, at) => [String(9_000_000 + at), "CI", ["main", "dev"][at % 2], ["push", "schedule"][at % 2], "completed", ...[0, 1, 9].map((minute) => `2025-03-03T${String(at % 24).padStart(2, "0")}:0${minute}:00Z`)]);
    expect(milestoneColumns(names, rows)?.caseColumn).toBe("id");
    // An event log with an id of its own on each row and its case beside it.
    expect(milestoneColumns(["event_id", "case_id", ...names.slice(3)], rows.map((row, at) => [row[0], `C${at % 6}`, ...row.slice(3)]))).toBeNull();
  });

  it("offers no step named “time”", () => {
    const traces = Array.from({ length: 5 }, () => ({ events: [{ activity: 0 }, { activity: 1 }] }));
    expect(stepsNamedTwice(["Start time", "End time"], traces)).toBeNull();
    expect(stepsNamedTwice(["Check start", "Check end"], traces)?.has("Check")).toBe(true);
  });
});
