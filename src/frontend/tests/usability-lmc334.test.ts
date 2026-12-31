// Round LM-C334: what twelve exports not looked at before showed: a security desk's audit trail, a cluster's task runs, a business system's activities, a
// runbook's steps, requests for personal data, and the task histories of Camunda, Flowable and Activiti.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { hoursColumn } from "../src/booked-hours";
import { codeNameColumn } from "../src/csv-column-guess";
import { fileWithWaitsAhead } from "../src/csv-queued-for";
import { stepPairs } from "../src/csv-step-pairs";
import { jsonFeed } from "../src/json-feeds";
import { LeanCases } from "../src/lean-cases";
import { isNoStart } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { findStartSource, parseStartTime, sampleEndColumn, sampleStartColumn } from "../src/step-durations";
import { saysStepLength, stepLengthUnit } from "../src/step-lengths";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR, MONDAY = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString().slice(0, 23).replace("T", " ");

interface Step { step: number; at: number; who?: string; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[]) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, who, own }) => ({ activity: step, resource: who ?? null, timestamp: new Date(at).toISOString(), attributes: { ...own } })) }) as unknown as Trace;

/** What "In short" says of a log. */
function shortLines(names: readonly string[], traces: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } };
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
}
const table = (names: readonly string[], cells: readonly (readonly string[])[]) => new File([[names, ...cells].map((row) => row.join(",")).join("\n") + "\n"], "table.csv", { type: "text/csv" });

describe("round LM-C334: TheHive's audit trail", () => {
  const change = (at: number, objectType: string, objectId: string, details: object, action = "update", more = {}) => ({ _createdAt: MONDAY + at * MINUTE, _createdBy: "ann@soc.example", action, objectType, objectId, rootId: "~1", details, ...more });
  const trail = [
    change(0, "case", "~1", { number: 1800, title: "Reported mail", severity: 2, status: "New" }, "create"), change(1, "case_task", "~11", { title: "Triage", status: "Waiting" }, "create"), change(5, "case", "~1", { status: "InProgress" }),
    change(10, "case_task", "~11", { status: "InProgress" }), change(40, "case_task", "~11", { status: "Completed" }), change(45, "case_artifact", "~21", { data: "mail.example" }, "create"), change(90, "case", "~1", { status: "Resolved" }),
  ];
  it("has the case's states and its tasks by name as steps", () => {
    const feed = jsonFeed(trail)!;
    expect(feed.records.map(({ case_id, activity }) => [case_id, activity])).toEqual(["Case created", "In progress", "Triage", "Observable added", "Resolved"].map((step) => ["~1", step]));
    expect(feed.records[2]).toMatchObject({ start_timestamp: new Date(MONDAY + 10 * MINUTE).toISOString(), timestamp: new Date(MONDAY + 40 * MINUTE).toISOString(), resource: "ann@soc.example", title: "Reported mail", "case number": "1800" });
    expect(feed.text).toContain("2 other changes are left out");
  });
  it("in the order things happened, whatever the order of the lines", () => expect(jsonFeed([...trail].reverse())!.records.map(({ activity }) => activity)).toEqual(jsonFeed(trail)!.records.map(({ activity }) => activity)));
  it("only where the lines name their case", () => { for (const named of [0, 2]) expect([named, jsonFeed(trail.map((entry, at) => at < named ? entry : { ...entry, rootId: undefined }))]).toEqual([named, null]); });
});

describe("round LM-C334: Tekton's task runs", () => {
  const run = (name: string, task: string, from: number, to: number | null, reason = "Succeeded", more = {}) => ({ apiVersion: "tekton.dev/v1", kind: "TaskRun", metadata: { name: `${name}-${task}`, creationTimestamp: new Date(MONDAY + from - 10 * SECOND).toISOString(), labels: { "app.kubernetes.io/managed-by": "tekton-pipelines", "tekton.dev/pipeline": "ci", "tekton.dev/pipelineRun": name, "tekton.dev/pipelineTask": task, "acme.com/repo": "shop" } },
    status: to === null ? {} : { startTime: new Date(MONDAY + from).toISOString(), completionTime: new Date(MONDAY + to).toISOString(), conditions: [{ type: "Succeeded", status: reason === "Succeeded" ? "True" : "False", reason, message: reason === "Succeeded" ? "All Steps have completed executing" : "exit code 1" }] }, ...more });
  const list = (items: object[]) => ({ apiVersion: "v1", kind: "List", items });
  it("are steps of their pipeline's run", () => {
    const feed = jsonFeed(list([run("ci-1", "fetch", 0, MINUTE), run("ci-1", "test", MINUTE, 3 * MINUTE, "Failed"), run("ci-2", "fetch", 0, MINUTE), run("ci-2", "test", 0, null)]))!;
    expect(feed.records.map(({ case_id, activity, result, message }) => [case_id, activity, result, message])).toEqual([["ci-1", "fetch", "Succeeded", undefined], ["ci-2", "fetch", "Succeeded", undefined], ["ci-1", "test", "Failed", "exit code 1"]]);
    expect(feed.records[0]).toMatchObject({ repo: "shop", pipeline: "ci", start_timestamp: "2025-01-06T00:00:00.000Z", timestamp: "2025-01-06T00:01:00.000Z" });
    expect(Object.keys(feed.records[0]).some((name) => /managed-by|tekton|pipeline(?:Run|Task)/.test(name))).toBe(false);
    expect(feed.text).toContain("1 task run that never started is left out");
  });
  it("other lists of a cluster are not", () => expect(jsonFeed(list([{ kind: "Pod", apiVersion: "v1", metadata: { name: "a", labels: {} } }, { kind: "Pod", apiVersion: "v1", metadata: { name: "b", labels: {} } }]))?.text ?? "").not.toContain("Tekton"));
});

describe("round LM-C334: a date that says nobody has begun", () => {
  it("is no start", () => {
    for (const day of ["1900-01-01 00:00:00", "0001-01-01 00:00:00", "1899-12-30 00:00:00"]) expect([day, parseStartTime(day, false)]).toEqual([day, NaN]);
    expect(isNoStart(Date.UTC(1900, 0, 1))).toBe(true);
    for (const time of [Date.UTC(1900, 5, 14), Date.UTC(1970, 0, 1), Date.UTC(2025, 0, 1), NaN]) expect([time, isNoStart(time)]).toEqual([time, false]);
  });
  const NAMES = ["Process", "Activity", "Created", "Opened", "Ended"], NONE = "1900-01-01 00:00:00";
  /** A step the system does by itself, then one that lies for a day and takes ten minutes. */
  const rows = Array.from({ length: 60 }, (_, id) => { const at = MONDAY + id * HOUR; return [[`P${id}`, "Start", iso(at), NONE, iso(at)], [`P${id}`, "Approve", iso(at + MINUTE), iso(at + DAY), iso(at + DAY + 10 * MINUTE)]]; }).flat();
  it("so “Opened” is the start, though half its cells have that date", () => {
    expect(sampleStartColumn(NAMES, rows, "Ended", "Process")).toBe("Opened");
    const traces = Array.from({ length: 60 }, (_, id) => trace(id, rows.slice(2 * id, 2 * id + 2).map((row, step) => ({ step, at: Date.parse(`${row[4]}Z`), own: { Created: row[2], Opened: row[3] } }))));
    expect(findStartSource(traces)).toMatchObject({ kind: "column", key: "Opened" });
  });
  it("and what a system did first takes no step for the wait ahead of it", async () => {
    const file = table(NAMES, rows), ahead = (cells: string[][]) => { const picked = table(NAMES, cells); return fileWithWaitsAhead(picked, ",", { id: "Process", step: "Activity", time: "Ended", start: "Opened" }, cells, picked); };
    expect(await fileWithWaitsAhead(file, ",", { id: "Process", step: "Activity", time: "Ended", start: "Opened" }, rows, file)).toBeNull();
    const paid = (cells: string[][]) => cells.flatMap((row) => [row, [row[0], "Pay", row[4], iso(Date.parse(`${row[4]}Z`) + HOUR), iso(Date.parse(`${row[4]}Z`) + 2 * HOUR)]].slice(0, row[1] === "Start" ? 1 : 2));
    expect(await ahead(paid(rows))).toBeNull();
    expect((await (await ahead(paid(rows.filter((row) => row[1] !== "Start"))))!.text()).split("\n").slice(1).filter((line) => line.includes(",Created,"))).toHaveLength(60);
  });
});

describe("round LM-C334: a big log's starts, kept as numbers", () => {
  it("hold no date that says nobody has begun", () => {
    const log = (times: number[]) => Object.assign(Object.create(LeanCases.prototype) as object, { columns: new Map([["Opened", { times: { times: Float64Array.from(times) } }]]), begun: null }) as unknown as LeanCases;
    expect([...log([Date.UTC(1900, 0, 1), MONDAY]).allBeginnings({ key: "Opened", dayFirst: false }, () => 0)]).toEqual([NaN, MONDAY]);
  });
});

describe("round LM-C334: a workflow engine's tasks", () => {
  const NAMES = ["PROC_INST_ID_", "TASK_DEF_KEY_", "NAME_", "START_TIME_", "CLAIM_TIME_", "END_TIME_", "DURATION_", "TENANT_ID_"], KEYS = ["registerClaim", "assessClaim", "approvePayment"], STEPS = ["Register claim", "Assess claim", "Approve payment"];
  /** Every task comes as the one before it ends, lies until somebody claims it, and is done in half an hour or so; in the north the second lies for three days. */
  const roll = dice(334), rows = Array.from({ length: 160 }, (_, id) => {
    let at = MONDAY + id * 5 * HOUR;
    const north = id % 4 === 0;
    return KEYS.map((key, step) => { const came = at, claimed = came + (step === 1 && north ? 3 * DAY : 5 * HOUR) * (0.8 + 0.4 * roll()), end = claimed + 30 * MINUTE * (0.8 + 0.4 * roll()); at = end; return [`P${id}`, key, STEPS[step], iso(came), iso(claimed), iso(end), String(Date.parse(`${iso(end)}Z`) - Date.parse(`${iso(came)}Z`)), north ? "north" : "south"]; });
  });
  const traces = (claim = "CLAIM_TIME_") => rows.map((steps, id) => trace(id, steps.map((row, step) => ({ step, at: Date.parse(`${row[5]}Z`), own: { START_TIME_: row[3], [claim]: row[4], DURATION_: row[6], TENANT_ID_: row[7] } }))));
  it("begin when they are claimed, not when they came", () => {
    const cells = rows.flat();
    expect(sampleStartColumn(NAMES, cells, "END_TIME_", "PROC_INST_ID_")).toBe("CLAIM_TIME_");
    expect(sampleEndColumn(NAMES, cells, "START_TIME_", "PROC_INST_ID_")).toBe("END_TIME_");
    // As the app writes the name of the column it takes the start from.
    for (const name of ["CLAIM_TIME_", "CLAIM_TIME_ (start)"]) expect(findStartSource(traces(name))).toMatchObject({ kind: "column", key: name });
    // Written down as the work began, or before the task was there: what is called the start is it.
    const same = cells.map((row) => [...row.slice(0, 4), row[3], ...row.slice(5)]), before = cells.map((row) => [...row.slice(0, 4), iso(Date.parse(`${row[3]}Z`) - HOUR), ...row.slice(5)]);
    const some = cells.map((row, at) => at % 5 ? row : before[at]);
    for (const other of [same, before, some]) expect(sampleStartColumn(NAMES, other, "END_TIME_", "PROC_INST_ID_")).toBe("START_TIME_");
  });
  it("so what is told is the wait for somebody", () => {
    const said = shortLines(STEPS, traces()).join("\n");
    expect(said).toMatch(/“north” take longer.*the wait from “Register claim” to “Assess claim”/);
    expect(said).not.toContain("DURATION_");
  });
  it("and the first one's wait is a step ahead of it", async () => {
    const cells = rows.flat(), file = table(NAMES, cells), written = await fileWithWaitsAhead(file, ",", { id: "PROC_INST_ID_", step: "NAME_", time: "END_TIME_", start: "CLAIM_TIME_" }, cells, file);
    expect((await written!.text()).split("\n")[1].split(",").slice(0, 6)).toEqual(["P0", "", "Start", ...Array(3).fill(rows[0][0][3])]);
  });
  it("are called by their name and not by the engine's key", () => {
    const cells = rows.flat();
    expect(codeNameColumn(NAMES, cells, "TASK_DEF_KEY_")).toBe("NAME_");
    // One name for two keys, or a step that is no key.
    expect(codeNameColumn(NAMES, cells.map((row) => row[1] === KEYS[2] ? [...row.slice(0, 2), STEPS[1], ...row.slice(3)] : row), "TASK_DEF_KEY_")).toBeUndefined();
    expect(codeNameColumn(["PROC_INST_ID_", "Step", ...NAMES.slice(2)], cells, "Step")).toBeUndefined();
  });
  it("have milliseconds that say how long they took, which no page tells again", () => {
    expect(stepLengthUnit(traces(), "DURATION_")).toBe("ms");
    expect(attributeBreakdowns(traces()).find(({ key }) => key === "DURATION_")?.restates).toBe("duration");
    const twice = traces().map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, attributes: { ...event.attributes, DURATION_: String(2 * Number(event.attributes!.DURATION_)) } })) })) as unknown as Trace[];
    expect(saysStepLength(twice, "DURATION_")).toBe(false);
  });
  it("milliseconds of steps too short to tell say nothing", () => {
    const quick = Array.from({ length: 60 }, (_, id) => trace(id, [0, 1].map((step) => ({ step, at: MONDAY + id * HOUR + step * MINUTE + 100, own: { start_time: new Date(MONDAY + id * HOUR + step * MINUTE).toISOString(), duration: String(1 + (id + step) % 7) } }))));
    expect(stepLengthUnit(quick, "duration")).not.toBe("ms");
  });
});

describe("round LM-C334: how long a program's steps ran", () => {
  /** A runbook's steps by whoever started it, one of them slow on one node; times to the second, "durationMs" to the millisecond. */
  const runs = (long: number) => { const roll = dice(77); return Array.from({ length: 200 }, (_, id) => { let at = MONDAY + id * HOUR; return trace(id, [0, 1, 2].map((step) => { const took = (step === 1 && id % 5 === 0 ? 6 : 1) * long * (0.7 + 0.6 * roll()), from = at; at += took; return { step, at: Math.floor(at / 1000) * 1000, who: ["kim", "lee", "mia"][id % 3], own: { start_time: new Date(Math.floor(from / 1000) * 1000).toISOString(), durationMs: String(Math.round(took)), node: id % 5 === 0 ? "db-3" : `web-${id % 2}` } }; })); }); };
  it("is no time anybody booked", () => {
    expect(hoursColumn(runs(9 * SECOND))?.sheet ?? false).toBe(false);
  });
  it("and no reason for the time they took", () => {
    const said = shortLines(["Drain", "Restart", "Check"], runs(9 * SECOND)).join("\n");
    expect(said).toMatch(/“db-3”.*“Restart”/);
    expect(said).not.toContain("durationMs");
  });
});

describe("round LM-C334: what is done to data", () => {
  it("keeps its name", () => {
    expect(stepPairs(["Data Collection Started", "Data Collection Completed", "Received"]).map(({ name }) => name)).toEqual(["Data Collection"]);
    // An Italian date stays one.
    expect(stepPairs(["Data Lavorazione Started", "Data Lavorazione Completed", "Ricevuto"]).map(({ name }) => name)).toEqual(["Lavorazione"]);
  });
});
