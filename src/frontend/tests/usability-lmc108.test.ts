// Round LM-C108: reviews side by side matched with their own start, the report's map to the end of the process, and the
// exports of tools no round had tried.
import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { changeLogColumns } from "../src/csv-activity-join";
import { guessCsvRoles, guessLifecycleColumn } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { withoutPreamble } from "../src/csv-preamble";
import { lifecycleWords } from "../src/csv-step-marks";
import { jsonRecordsTable } from "../src/json-table";
import { looseTimeText } from "../src/loose-times";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { casePeriodSlices, logPartSlices } from "../src/log-parts";
import { pageMap } from "../src/report-findings";
import { partGroupingSlices } from "../src/case-groups";
import { partChangeSlices, partReasonSlices } from "../src/part-changes";
import { logCasesSlices } from "../src/over-time";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import { stepSpansSlices } from "../src/step-spans";
import { END, type MineraExport, type Trace } from "../src/types";

const measure = (from: number, to: number) => (to - from) / 1000, day = 1440;
const trace = (id: string, steps: readonly (readonly [number, number])[], attributes: Record<string, string> = {}): Trace =>
  ({ case_id: id, attributes: {}, events: [...steps].sort((a, b) => a[1] - b[1]).map(([activity, minute]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 6) + minute * 60_000).toISOString(), attributes })) }) as unknown as Trace;

describe("reviews side by side", () => {
  // Three reviews, assigned one after the other and done in any order; from case 200 on the structural one takes 30 days in the north.
  const names = ["Received", "Zoning review assigned", "Fire review assigned", "Structural review assigned", "Zoning review completed", "Fire review completed", "Structural review completed", "Decision"];
  const traces = Array.from({ length: 480 }, (_, index) => {
    const start = index * day, north = index % 4 === 0, spread = (by: number) => (index * by) % 97 / 97 * 6 * day;
    const done = [5 * day + spread(31), 5 * day + spread(57), (north && index >= 240 ? 30 * day : 6 * day) + spread(13)].map((took, at) => start + (at + 1) * 60 + took);
    return trace(`P${index}`, [[0, start], [1, start + 60], [2, start + 120], [3, start + 180], ...done.map((at, review) => [4 + review, at] as const), [7, Math.max(...done) + day]], { District: north ? "North" : "South" });
  });
  it("are each timed from their own assignment", () => {
    const { table } = wholly(logCasesSlices(traces, names)), spans = wholly(stepSpansSlices(table, measure));
    expect(spans.filter(({ to }) => to >= 4 && to < 7).map(({ from, to }) => [names[from], names[to]]).sort()).toEqual([["Fire review assigned", "Fire review completed"], ["Structural review assigned", "Structural review completed"], ["Zoning review assigned", "Zoning review completed"]]);
  });
  it("say which of them made a part of the cases slower", () => {
    const cases = wholly(logCasesSlices(traces, names)), when = wholly(casePeriodSlices(cases.table, UTC_CLOCK, measure))!;
    const parts = wholly(logPartSlices(wholly(partGroupingSlices(traces, cases.table, attributeBreakdowns(traces))), traces.length));
    const [change] = wholly(partChangeSlices(cases, parts, when));
    expect(change.group.name.words).toContain("North");
    const { reasons } = wholly(partReasonSlices(cases, parts.find(({ group }) => group === change.group)!, change, when, measure));
    expect(reasons!.map(({ from, to }) => [names[from!], names[to]])[0]).toEqual(["Structural review assigned", "Structural review completed"]);
  });
  it("and which cases wait longer for one", () => {
    const [first] = waitStandOuts(traces, attributeBreakdowns(traces), names, 5, measure);
    expect([first.neighbour, first.step]).toEqual([3, 6]);
    expect(first.median).toBeGreaterThan(first.othersMedian);
  });
  it("an order's first step is no partner of its shipping", () => {
    const steps = ["Order created", "Paid", "Picked", "Order shipped"], orders = Array.from({ length: 60 }, (_, index) => trace(`O${index}`, [[0, index * day], [1, index * day + 60], [2, index * day + 200], [3, index * day + 300]]));
    expect(wholly(stepSpansSlices(wholly(logCasesSlices(orders, steps)).table, measure))).toEqual([]);
  });
});

describe("the report's map", () => {
  const chain = (length: number, stops: number): MineraExport => {
    const activities = Array.from({ length }, (_, id) => ({ name: `Step number ${id}`, count: 1000 - id, start_count: id ? 0 : 1000, end_count: id === length - 1 ? 1000 - stops * (length - 1) : stops }));
    const all = activities.map((_, id) => id);
    return { trace_count: 1000, activities, edges: all.slice(1).map((id) => ({ source: id - 1, target: id, count: 1000 - stops * id })), variants: [{ activities: all, count: 1000 - stops * (length - 1) }, ...(stops ? all.slice(0, -1).map((id) => ({ activities: all.slice(0, id + 1), count: stops })) : [])] } as unknown as MineraExport;
  };
  it("keeps the last steps of a long process in closer rows", () => {
    const { layout, note } = pageMap(chain(12, 0));
    expect(layout.nodes).toHaveLength(12);
    expect(layout.fit.h).toBeLessThanOrEqual(1250);
    expect(note).toBeNull();
  });
  it("leaves off the few cases that stop at each step, and says so", () => {
    const { layout, note } = pageMap(chain(14, 3)), last = Math.max(...layout.nodes.map(({ id }) => id));
    expect(layout.nodes).toHaveLength(12);
    expect(layout.edges.filter(({ target }) => target === END).map(({ source }) => source)).toEqual([last]);
    expect(note).toContain("Shown: the 12 of 14 steps and 13 of 24 arrows taken most.");
  });
  it("shows every path where they all fit as they are", () => {
    expect(pageMap(chain(6, 3)).note).toBeNull();
  });
});

/** Column names and rows of ten cases, each with the rows given; "#" is the case's number. */
const table = (header: string, rows: readonly string[]): [string[], string[][]] =>
  [header.split(","), Array.from({ length: 10 }, (_, index) => rows.map((row, at) => row.replaceAll("#", String(4200 + index * 7)).replaceAll("@", String(index * rows.length + at + 1)).split(","))).flat()];

describe("a report with a title over its header", () => {
  const text = "RFI Report\nProject: Müller Tower\n\nNumber,Subject,Status,Date Created\nRFI-1,Beam,Open,2025-09-01\nRFI-2,Slab,Closed,2025-09-02\nRFI-3,Door,Closed,2025-09-03\n";
  it.each([["without", ""], ["with", "\ufeff"]])("opens %s a byte order mark", async (_, mark) => {
    const file = new File([mark + text], "rfis.csv"), read = withoutPreamble(file, await file.slice(0, 1 << 16).text(), false);
    expect((await read!.file.text()).split("\n").slice(0, 2)).toEqual(["Number,Subject,Status,Date Created", "RFI-1,Beam,Open,2025-09-01"]);
  });
  it("opens with a mark where the sample ends within a letter", async () => {
    const file = new File(["\ufeff" + text + "RFI-4,Tür,Open,2025-09-04\n".repeat(4000)], "rfis.csv");
    for (const more of [0, 1]) {
      const longer = new File(["\ufeff" + "x".repeat(more) + text, "RFI-4,Türen über,Open,2025-09-04\n".repeat(4000)], "rfis.csv");
      expect((await withoutPreamble(longer, await longer.slice(0, 1 << 16).text(), true)!.file.slice(0, 6).text())).toBe("Number");
    }
    expect((await withoutPreamble(file, await file.slice(0, 1 << 16).text(), true)!.file.slice(0, 6).text())).toBe("Number");
  });
});

describe("exports of tools no round had tried", () => {
  it("have times as Go writes them", () => {
    expect(looseTimeText("2025-09-01 08:00:00 +0000 UTC", true)).toBe(looseTimeText("2025-09-01 08:00:00 +0000", true));
    expect(looseTimeText("2025-09-01 10:00:00.123456 +0200 CEST m=+0.000012", true)).toBe(looseTimeText("2025-09-01 10:00:00.123456 +0200", true));
    expect(looseTimeText("2025-09-01 08:00:00 +0000 UTC", true)).not.toBeNull();
  });
  it("take a trip's times as its steps, by its uuid", () => {
    const names = ["trip_uuid", "status", "request_timestamp", "accept_timestamp", "dropoff_timestamp"];
    const rows = Array.from({ length: 12 }, (_, index) => [`da15f6a4-f305-ba57-6c3d-91f6ae9548${10 + index}`, "completed", `2025-09-${10 + index} 08:00:00 +0000 UTC`, `2025-09-${10 + index} 08:02:00 +0000 UTC`, `2025-09-${10 + index} 08:20:00 +0000 UTC`]);
    expect(milestoneColumns(names, rows)).toMatchObject({ caseColumn: "trip_uuid", dates: [{ step: true }, { step: true }, { step: true }] });
  });
  it("take Maximo's work order for the case, not the pump", () => {
    const [names, rows] = table("WONUM,STATUS,CHANGEDATE,CHANGEBY,ASSETNUM", ["12#,WAPPR,2025-09-03 16:50,BKATZ,PUMP-01", "12#,APPR,2025-09-04 16:50,CPARK,PUMP-01", "12#,COMP,2025-09-05 16:50,CPARK,PUMP-01"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "WONUM", activityColumn: "STATUS", resourceColumn: "CHANGEBY" });
  });
  it("take SAP's status for the step, not the transaction", () => {
    const [names, rows] = table("OBJNR,STAT,USNAM,UDATE,UTIME,TCODE", ["OR00#,I0001,DSHAH,20250903,095020,CO02", "OR00#,I0002,BKATZ,20250904,221851,CO11N", "OR00#,I0045,BKATZ,20250906,101851,CO11N"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "OBJNR", activityColumn: "STAT" });
  });
  it("take jBPM's node name for the step, and its 0 and 1 for the start and end of it", () => {
    const [names, rows] = table("id,log_date,nodeId,nodeInstanceId,nodeName,nodeType,processId,processInstanceId,type", [
      "@,2025-09-01 14:28:33,_1,0,Enter order,HumanTaskNode,orders.fulfil,#,0", "@,2025-09-01 15:28:33,_1,0,Enter order,HumanTaskNode,orders.fulfil,#,1", "@,2025-09-01 15:28:34,_2,1,Ship,WorkItemNode,orders.fulfil,#,0", "@,2025-09-01 17:28:34,_2,1,Ship,WorkItemNode,orders.fulfil,#,1"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "processInstanceId", activityColumn: "nodeName", timestampColumn: "log_date" });
    expect(guessLifecycleColumn(names, rows, new Set(["processInstanceId", "nodeName", "log_date"]))).toBe("type");
    expect([...lifecycleWords(names, rows, { id: "processInstanceId", step: "nodeName", lifecycle: "type" })!]).toEqual([["0", "start"], ["1", "complete"]]);
  });
  it("read ServiceNow's metrics by the state each incident was in", () => {
    const [names, rows] = table("id,definition,value,start,end", ["INC#,Incident State Duration,New,2025-09-01 12:31:48,2025-09-01 20:45:27", "INC#,Assignment Group,Database,2025-09-01 12:31:48,", "INC#,Incident State Duration,Closed,2025-09-01 20:45:27,2025-09-02 20:45:27"]);
    expect(changeLogColumns(names, rows)).toMatchObject({ field: "definition", value: "value", preferred: "Incident State Duration" });
    expect(changeLogColumns(["id", "definition", "value"], rows)).toBeNull();
  });
  it("read a robot's session by its stages, not a case for every line of it", () => {
    const [names, rows] = table("LogId,SessionNumber,StageName,StageType,StartDateTime,EndDateTime,Resource", ["@,#,Start,Start,01/09/2025 10:27:47,,VDI01", "@,#,Get Next Item,Action,01/09/2025 10:30:05,01/09/2025 10:30:09,VDI01", "@,#,Post to ERP,Action,01/09/2025 10:31:05,01/09/2025 10:33:09,VDI01"]);
    expect(milestoneColumns(names, rows)).toBeNull();
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "SessionNumber", activityColumn: "StageName" });
  });
  it("have the records a JSON:API answer keeps beside its list", async () => {
    const event = (id: number, metric: string, profile: string) => ({ type: "event", id: `e${id}`, attributes: { timestamp: 1756769617 + id * 4000, event_properties: { Subject: id % 2 ? "Hi" : "Sale" } }, relationships: { profile: { data: { type: "profile", id: profile } }, metric: { data: { type: "metric", id: metric } } } });
    const answer = { data: Array.from({ length: 30 }, (_, index) => event(index, `M${index % 3}`, `P${Math.floor(index / 3)}`)), included: ["Received Email", "Opened Email", "Placed Order"].map((name, index) => ({ type: "metric", id: `M${index}`, attributes: { name } })), links: { next: null } };
    const read = await jsonRecordsTable(new File([JSON.stringify(answer)], "events.json")), records = csvRecords(await read!.text(), false, 100);
    const names = csvHeaderNames(records[0], ","), rows = records.slice(1).map((record) => csvHeaderNames(record, ","));
    expect(names).toEqual(["type", "id", "profile.id", "metric.id", "metric.name", "timestamp", "event_properties.Subject"]);
    expect(rows[1].slice(2, 5)).toEqual(["P0", "M1", "Opened Email"]);
    expect(guessCsvRoles(names, rows)).toMatchObject({ caseColumn: "profile.id", activityColumn: "metric.name" });
  });
});
