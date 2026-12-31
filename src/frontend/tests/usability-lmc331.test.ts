// Round LM-C331: what eight exports not looked at before showed: a warehouse's tasks, a computing cluster's and AWS Batch's jobs, a phone system's
// segments, a garage's labour lines, quizzes, expense reports and a hospital's waiting list.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { amountsOfLogSlices } from "../src/case-amounts";
import { partOfStep } from "../src/csv-column-guess";
import { dateOrderText, datesOrder, fileWithDatesRead } from "../src/csv-date-order";
import { fileWithoutJobParts } from "../src/csv-job-parts";
import { milestoneColumns } from "../src/csv-milestones";
import { cameInNamed, fileWithWaitsAhead } from "../src/csv-queued-for";
import { stepsReadTogether } from "../src/csv-step-marks";
import { runFeeds } from "../src/json-runs";
import { numberStandOutSlices } from "../src/numbers-by-value";
import { stepDurationReasons } from "../src/path-reasons";
import { wholly } from "../src/slices";
import { findStartSource } from "../src/step-durations";
import { costsStepLength } from "../src/step-lengths";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const two = (value: number) => String(value).padStart(2, "0");
/** "06/01/2025 08:30": the day first. */
const british = (time: number) => { const at = new Date(time); return `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${at.getUTCFullYear()} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`; };
const read = async (file: File) => { const [head, ...rows] = csvRecords(await file.text(), false, Infinity).map((record) => csvHeaderNames(record, ",")); return { head, rows }; };
const table = (head: readonly string[], rows: readonly (readonly string[])[]) => new File([`${[head, ...rows].map((row) => row.join(",")).join("\n")}\n`], "table.csv");

describe("round LM-C331: when the work came in, before a case's first step", () => {
  const HEAD = ["Order No", "Task Type", "Created", "Started", "Completed", "Operator", "Zone"], WAY = ["Pick", "Pack", "Load"];
  /** Three tasks an order; the first lies `wait` minutes, each other one comes in as the one before it is done. */
  const orders = (wait: number, write = iso, count = 40) => Array.from({ length: count }, (_, order) => { let came = MONDAY + order * HOUR; return WAY.map((task, at) => {
    const begun = came + (at ? 2 : wait) * MINUTE, done = begun + 7 * MINUTE, row = [`SO${order}`, task, write(came), write(begun), write(done), ["Ana", "Ben"][(order + at) % 2], "A"];
    came = done; return row;
  }); }).flat();
  const ahead = (rows: string[][], head = HEAD) => { const file = table(head, rows); return fileWithWaitsAhead(file, ",", { id: head[0], step: head[1], time: "Completed", who: "Operator", start: "Started" }, rows.slice(0, 200), file); };

  it("is a step of its own, that nobody did", async () => {
    const file = await ahead(orders(74)), { head, rows } = await read(file!);
    expect(head).toEqual(HEAD);
    expect(rows).toHaveLength(160);
    expect(rows.slice(0, 2)).toEqual([["SO0", "Created", "2025-01-06 00:00:00", "2025-01-06 00:00:00", "2025-01-06 00:00:00", "", "A"], ["SO0", "Pick", "2025-01-06 00:00:00", "2025-01-06 01:14:00", "2025-01-06 01:21:00", "Ana", "A"]]);
    expect(stepsReadTogether(file!)).toMatchObject({ back: "Read the rows as they are", text: "“Created” says when each case came in, before its first step was begun. That is read as a step of its own, so that the wait for the first one counts." });
  });
  it("stands after it where the newest row is ahead", async () => {
    const { rows } = await read((await ahead(orders(74).reverse()))!);
    expect(rows.slice(-2).map(([order, task]) => [order, task])).toEqual([["SO0", "Pick"], ["SO0", "Created"]]);
  });
  it("is put before the earliest of the case's rows, whichever stands first", async () => {
    const swapped = orders(74).flatMap((row, at, all) => at % 3 === 0 ? [all[at + 1], row] : at % 3 === 1 ? [] : [row]), { rows } = await read((await ahead(swapped))!);
    expect(rows.slice(0, 3).map(([, task]) => task)).toEqual(["Pack", "Created", "Pick"]);
  });
  it("is not added where nobody waited, where most cases have one row, or where a step says so", async () => {
    expect(await ahead(orders(0))).toBeNull();
    expect(await ahead(orders(74).filter((_, at) => at % 3 === 0))).toBeNull();
    expect(await ahead(orders(74).map((row, at) => at === 1 ? [row[0], "created", ...row.slice(2)] : row))).toBeNull();
  });
  it("nor where the date is after the start, is mostly missing, or is years before", async () => {
    const changed = (cell: (row: string[], at: number) => string) => orders(74).map((row, at) => [row[0], row[1], cell(row, at), ...row.slice(3)]);
    expect(await ahead(changed((row) => row[4]))).toBeNull();
    expect(await ahead(changed((row, at) => at % 3 ? "" : row[2]))).toBeNull();
    expect(await ahead(changed(() => "2019-05-02 10:00:00"))).toBeNull();
    expect(await ahead(orders(74), HEAD.map((name) => name === "Created" ? "Printed" : name))).toBeNull();
  });
  it("is known by its name", () => {
    for (const name of ["Created", "Submit", "submitted_at", "Task Created", "Booked In", "Received Date", "Angelegt am", "Queued Time", "Order Date"]) expect([name, cameInNamed(name)]).toEqual([name, true]);
    for (const name of ["Started", "Due Date", "Created By", "Modified", "Closed", "Birth Date", "Operator", "Planned Arrival", "Ready By"]) expect([name, cameInNamed(name)]).toEqual([name, false]);
  });
});

describe("round LM-C331: the parts of a cluster's jobs", () => {
  const HEAD = ["JobID", "State"], jobs = (parts: readonly string[]) => Array.from({ length: 20 }, (_, job) => [[`${2200 + job}`, "COMPLETED"], ...parts.map((part) => [`${2200 + job}.${part}`, "COMPLETED"])]).flat();
  const without = (rows: string[][]) => { const file = table(HEAD, rows); return fileWithoutJobParts(file, ",", "JobID", rows, file); };
  it("are no jobs", async () => {
    const file = await without(jobs(["batch", "extern"]));
    expect((await read(file!)).rows).toEqual(jobs([]));
    expect(stepsReadTogether(file!)?.text).toBe("40 parts of jobs (“.batch” and “.extern”) are left out: each ran within the job of its number, which has rows of its own.");
  });
  it("stay where their job has no row, and so do numbers with a point", async () => {
    expect(await without(jobs(["batch"]).filter(([id]) => id.includes(".")))).toBeNull();
    expect(await without(jobs(["batch"]).filter(([id], at) => id.includes(".") || at % 4 === 0))).toBeNull();
    expect(await without(jobs(["1", "2"]))).toBeNull();
  });
});

describe("round LM-C331: rows that are tasks or parts of a call", () => {
  const time = (at: number) => iso(MONDAY + at * 5 * MINUTE);
  it("a warehouse's tasks are the steps of the order", () => {
    const names = ["Task ID", "Order No", "Task Type", "Created", "Started", "Completed"], rows = (types: readonly string[]) => Array.from({ length: 40 * types.length }, (_, at) => [`T${at}`, `SO${at % 40}`, types[Math.floor(at / 40)], time(at), time(at + 1), time(at + 2)]);
    expect(milestoneColumns(names, rows(["Pick", "Pack", "Load"]))).toBeNull();
    expect(milestoneColumns(names, rows(["User", "System"]))).not.toBeNull();
  });
  it("the queue and the agent both “interact” with a caller", () => {
    const head = ["conversationId", "purpose", "segmentType"], rows = Array.from({ length: 30 }, (_, at) => [["ivr", "ivr"], ["acd", "interact"], ["agent", "interact"]].map(([purpose, type]) => [`c${at}`, purpose, type])).flat();
    expect(partOfStep(head, rows, "segmentType", undefined)).toBe("purpose");
    expect(partOfStep(["conversationId", "purpose", "action"], rows, "action", undefined)).toBeNull();
  });
});

describe("round LM-C331: the jobs of AWS Batch", () => {
  const job = (id: string, more: object) => ({ jobId: id, jobName: "render", jobQueue: "arn:aws:batch:eu-west-1:123456789012:job-queue/spot-low", jobDefinition: "arn:aws:batch:eu-west-1:123456789012:job-definition/render-frames:7", status: "SUCCEEDED", createdAt: MONDAY, attempts: [], ...more });
  const jobs = [
    job("one", { attempts: [{ startedAt: MONDAY + 50 * MINUTE, stoppedAt: MONDAY + 60 * MINUTE, statusReason: "Host EC2 (instance i-0ab12) terminated.", container: {} }, { startedAt: MONDAY + 90 * MINUTE, stoppedAt: MONDAY + 120 * MINUTE, statusReason: "Essential container in task exited", container: { exitCode: 0 } }] }),
    job("two", { status: "RUNNING", createdAt: MONDAY + MINUTE, startedAt: MONDAY + 9 * MINUTE }),
    job("three", { status: "RUNNABLE", createdAt: MONDAY + 2 * MINUTE }),
  ];
  const feedOf = (value: unknown) => runFeeds.map((feed) => feed(value as never)).find(Boolean) ?? null;
  it("wait in the queue and run, once for each attempt", () => {
    const { records, text } = feedOf({ jobs })!;
    const minutes = (value: unknown) => (Date.parse(String(value)) - MONDAY) / MINUTE;
    expect(records.map((one) => [one.case_id, one.activity, minutes(one.start_timestamp), minutes(one.timestamp)])).toEqual([["one", "Wait in the queue", 0, 50], ["one", "Run", 50, 60], ["one", "Wait in the queue", 60, 90], ["one", "Run", 90, 120], ["two", "Wait in the queue", 1, 9]]);
    expect(records[1]).toMatchObject({ queue: "spot-low", definition: "render-frames", reason: "Host EC2 terminated." });
    expect(records[3]).toMatchObject({ "exit code": "0" });
    expect(text).toContain("a case is a job (2 of them)");
    expect(text).toContain("1 job that never ran is left out");
  });
  it("other lists of jobs are left to the others", () => expect(feedOf({ jobs: [{ jobId: "1", createdAt: MONDAY, name: "build" }] })).toBeNull());
});

describe("round LM-C331: the hours booked on a step, and what they cost", () => {
  /** A garage's jobs: two steps, each with when it was begun, the hours and what these cost. */
  const garage = (labour: (hours: number, luck: number) => number) => { const next = dice(11); return Array.from({ length: 300 }, (_, id) => { let at = MONDAY + id * HOUR; return { case_id: `J${id}`, attributes: {}, events: [0, 1].map((step) => {
    const start = at, minutes = Math.round(20 + 200 * next()), end = at = start + minutes * MINUTE;
    return { activity: step, resource: null, timestamp: new Date(end).toISOString(), attributes: { Started: new Date(start).toISOString(), Hours: (minutes / 60).toFixed(2), "Labour (£)": labour(minutes / 60, next()).toFixed(2) } };
  }) }; }) as unknown as Trace[]; };
  const billed = garage((hours) => 65 * hours), fixed = garage((_, luck) => 40 + 300 * luck), COST = "Labour (£)";
  it("say how long it took", () => {
    expect([costsStepLength(billed, COST), costsStepLength(fixed, COST)]).toEqual([true, false]);
    const restates = Object.fromEntries(attributeBreakdowns(billed).map(({ key, restates: what }) => [key, what]));
    expect(restates).toMatchObject({ Hours: "work", [COST]: "work" });
    expect(attributeBreakdowns(fixed).find(({ key }) => key === COST)?.restates).toBeUndefined();
  });
  it("but what the hours of a case come to is still compared", () => {
    const next = dice(5), log = Array.from({ length: 300 }, (_, id) => { let at = MONDAY + id * HOUR; const make = id % 3 ? "Van" : "Truck"; return { case_id: `J${id}`, attributes: {}, events: [0, 1].map((step) => {
      const start = at, minutes = Math.round((make === "Truck" ? 60 : 30) * (0.8 + 2 * next())), end = at = start + minutes * MINUTE;
      return { activity: step, resource: null, timestamp: new Date(end).toISOString(), attributes: { Started: new Date(start).toISOString(), Hours: (minutes / 60).toFixed(2), Vehicle: make } };
    }) }; }) as unknown as Trace[];
    expect(wholly(numberStandOutSlices(log, attributeBreakdowns(log), ["Diagnose", "Repair"])).map((item) => JSON.stringify(item)).filter((text) => text.includes("Hours") && text.includes("Truck"))).toHaveLength(1);
  });
  it("adds up over a case, also where it begins with a step that costs nothing", () => {
    const howOf = (label: string, opens: string) => wholly(amountsOfLogSlices(billed.map((trace) => ({ ...trace, events: [{ ...trace.events[0], activity: 3, attributes: opens ? { [label]: opens } : {} }, ...trace.events, { ...trace.events[0], activity: 2 }].map((event) => ({ ...event, attributes: Object.fromEntries(Object.entries(event.attributes ?? {}).map(([key, value]) => [key === COST ? label : key, value])) })) })) as unknown as Trace[], ["Diagnose", "Repair", "Wash", "Booked In"])).columns.find((column) => column.label === label)?.likely;
    expect([howOf(COST, ""), howOf("Parts Amount", "")]).toEqual(["added", "added"]);
    const alike = (label: string) => wholly(amountsOfLogSlices(billed.map((trace, id) => ({ ...trace, events: trace.events.map((event, at) => ({ ...event, attributes: { [label]: String(60 + (id + at) % 3) } })) })) as unknown as Trace[], ["Diagnose", "Repair"])).columns[0]?.likely;
    expect([alike(COST), alike("Parts Amount")]).toEqual(["added", "last"]);
  });
  it("and are no reason for a long step", () => {
    const source = findStartSource(billed)!, next = dice(3), rates = garage((hours) => hours * (next() < 0.5 ? 60 : 70));
    for (const log of [billed, rates]) expect(stepDurationReasons(log, ["Diagnose", "Repair"], 1, source).map((reason) => (reason as { name?: string }).name ?? reason.kind)).not.toContain(COST);
  });
});

describe("round LM-C331: dates whose first rows do not say which number is the day", () => {
  const busy = (days: number, first = Date.UTC(2025, 10, 3)) => Array.from({ length: days * 60 }, (_, at) => { const start = first + Math.floor(at / 60) * DAY + (8 * 60 + at % 60 * 5) * MINUTE; return [`J${at >> 1}`, at % 2 ? "Repair" : "Check in", british(start), british(start + 12 * MINUTE)]; });
  const HEAD = ["Job", "Step", "Started", "Finished"], traces = (rows: readonly string[][]) => rows.map(([id, step, start, end], at) => ({ case_id: `${id}-${at}`, attributes: {}, events: [{ activity: step, resource: null, timestamp: `${end.slice(6, 10)}-${end.slice(3, 5)}-${end.slice(0, 2)}T${end.slice(11)}:00Z`, attributes: { Started: start } }] })) as unknown as Trace[];
  it("are written so that all of the app reads them right, without a word", async () => {
    const file = table(HEAD, busy(28)), written = await fileWithDatesRead(file, ",", { id: "Job", time: "Finished" }), { rows } = await read(written);
    expect(await datesOrder(file, ",", { id: "Job", time: "Finished" })).toBeNull();
    expect(written).not.toBe(file);
    expect(dateOrderText(written)).toBe("");
    expect(rows[0].slice(2).map((cell) => cell.slice(0, 10))).toEqual(["2025-11-03", "2025-11-03"]);
    expect(rows).toHaveLength(28 * 60);
  });
  it("and stay as they are where the first rows say it", async () => {
    const file = table(HEAD, busy(5, Date.UTC(2025, 10, 20)));
    expect(await fileWithDatesRead(file, ",", { id: "Job", time: "Finished" })).toBe(file);
  });
  it("of a step's start the later ones are asked", () => {
    expect(findStartSource(traces(busy(130)))).toEqual({ kind: "column", key: "Started", dayFirst: true });
  });
  it("also of steps of months, where the wrong reading is the shorter one", () => {
    // Begun on 5 January ("05/01/2025"), done on 3 May: the first of May would be two days before.
    const long = (more: readonly string[]) => [...Array.from({ length: 6000 }, () => "05/01/2025"), ...more].map((start, at) => ({ case_id: `J${at}`, attributes: {}, events: [{ activity: "Build", resource: null, timestamp: "2025-05-03T00:00:00Z", attributes: { Started: at % 2 ? start : start.replace("05", "04") } }] })) as unknown as Trace[];
    expect(findStartSource(long(["25/01/2025", "25/01/2025"]))).toMatchObject({ dayFirst: true });
  });
  it("or, where none says it, the shorter way to the end", () => {
    // "03/11/2025" as the eleventh of March is before its end too, by eight months.
    expect(findStartSource(traces(busy(8)))).toEqual({ kind: "column", key: "Started", dayFirst: true });
    const american = traces(busy(8)).map((trace) => { const { events: [event] } = trace, start = String(event.attributes!.Started); return { ...trace, events: [{ ...event, attributes: { Started: `${start.slice(3, 5)}/${start.slice(0, 2)}${start.slice(5)}` } }] }; }) as unknown as Trace[];
    expect(findStartSource(american)).toEqual({ kind: "column", key: "Started", dayFirst: false });
  });
});
