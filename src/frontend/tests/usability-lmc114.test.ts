// Round LM-C114: whom the cases wait for, who took over a step, what Compare says where cases take as long all in all; more exports.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { compareSlices, comparisonSentences } from "../src/compare";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { changeLogColumns } from "../src/csv-activity-join";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { fileWithJsonCells, jsonCellsText, pairedRecord } from "../src/csv-json-cells";
import { milestoneColumns } from "../src/csv-milestones";
import { stepMark } from "../src/csv-step-marks";
import type { CaseGroup } from "../src/case-groups";
import { joinedParts } from "../src/joined-parts";
import type { LogPart } from "../src/log-parts";
import { UTC_CLOCK } from "../src/log-clock";
import { logChangeSlices } from "../src/log-changes";
import { logCasesSlices } from "../src/over-time";
import { partChangeSentence, type PartChange } from "../src/part-changes";
import { longestWaitedSentence, resourceWaitSlices, slowHandsSentence } from "../src/resource-waits";
import { resourceWork } from "../src/resource-work";
import { wholly } from "../src/slices";
import { resourceTable } from "../src/stat-tables";
import { systemNamed } from "../src/system-work";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const HOUR = 3_600_000, DAY = 24 * HOUR;
const trace = (id: string, start: number, steps: readonly (readonly [number, number, string?])[], attributes: Record<string, unknown> = {}): Trace =>
  ({ case_id: id, attributes, events: steps.map(([activity, after, resource]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + start + after).toISOString(), ...(resource ? { resource } : {}), attributes: {} })) }) as unknown as Trace;
const rows = <T = string[]>(count: number, of: (index: number) => T) => Array.from({ length: count }, (_, index) => of(index));
const time = (index: number) => new Date(Date.UTC(2025, 8, 1, 8) + index * 420_000).toISOString().slice(0, 19).replace("T", " ");
// Numbers without a pattern, the same each time.
const random = (seed: number) => () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648; };
const share = (part: number, whole: number) => `${Math.round(100 * part / whole)}%`;

describe("whom the cases wait for", () => {
  const names = ["Sent", "Approved", "Paid"], managers = ["Hayes", "Lowe", "Kemp", "Moss"];
  const reports = (slow: string | null) => { const next = random(7); return rows(800, (index) => {
    const who = managers[index % 4], approved = (who === slow ? 4 : 1) * (0.5 + next()) * DAY;
    return trace(`R${index}`, index * HOUR, [[0, 0, "Employee"], [1, approved, who], [2, approved + 2 * DAY, "Payroll run"]]);
  }); };
  const waitsOf = (traces: Trace[], apart: string[] = []) => wholly(resourceWaitSlices(wholly(logCasesSlices(traces, names)), calendarSeconds, apart))!;
  const people = ["Employee", ...managers, "Payroll run"];
  it("is told by name, with the typical wait each time", () => {
    const waits = waitsOf(reports("Hayes")), payroll = waits.of.get("payroll run")!;
    expect(payroll).toMatchObject({ times: 800, typical: 2 * 86_400, steps: [{ step: 2, times: 800 }] });
    expect([...waits.of.values()].reduce((sum, { sum: own }) => sum + own, 0) + waits.nobody).toBeCloseTo(waits.total, 3);
    expect(words(longestWaitedSentence(waits, people, names, longDuration)!)).toMatch(/^Of the time cases take, 5\d% goes by waiting for Payroll run \(typically 2 days each time\) and 2\d% for Hayes \(/);
  });
  it("and who keeps a step waiting longer than the others who do it", () => {
    const [slow, ...more] = waitsOf(reports("Hayes")).slow;
    expect(more).toEqual([]);
    expect(slow).toMatchObject({ step: 1, people: [{ name: "hayes", times: 200 }] });
    expect(words(slowHandsSentence(slow, people, names, longDuration))).toMatch(/^“Approved” waits longer for Hayes \(typically [\d.]+ days\) than for the others who do it \([\d.]+ (?:day|days|hours)\)\.$/);
  });
  it("but nobody where they differ by chance, and no customer nor system is held against the staff", () => {
    expect(waitsOf(reports(null)).slow).toEqual([]);
    expect(waitsOf(reports("Hayes"), ["hayes"]).slow).toEqual([]);
    // Fifty logs' worth of people who are given the cases at random.
    const next = random(11);
    for (let turn = 0; turn < 50; turn++) {
      const traces = rows(240, (index) => trace(`C${index}`, index * HOUR, [[0, 0, "Employee"], [1, -Math.log(1 - next()) * DAY + 1000, `P${Math.floor(next() * 6)}`]]));
      expect(waitsOf(traces).slow).toEqual([]);
    }
  });
  it("names the step where most of the wait for someone goes by before one of theirs", () => {
    const traces = rows(100, (index) => trace(`B${index}`, index * HOUR, [[0, 0, "Ann"], [1, HOUR, "WF-BATCH"], [0, 2 * HOUR, index % 2 ? "Bea" : "Ann"], [1, 3 * HOUR, "WF-BATCH"], [2, 3 * HOUR + 12 * DAY, "WF-BATCH"]]));
    expect(words(longestWaitedSentence(waitsOf(traces), ["WF-BATCH", "Ann", "Bea"], names, longDuration)!)).toBe("Of the time cases take, over 99% goes by waiting for WF-BATCH (before “Paid” typically 12 days each time).");
  });
  it("says nothing where the log names nobody", () => {
    expect(wholly(resourceWaitSlices(wholly(logCasesSlices(rows(20, (i) => trace(`N${i}`, i * HOUR, [[0, 0], [1, HOUR]])), names)), calendarSeconds))).toBeNull();
  });
  it("stands in the workbook beside what each of them does", () => {
    const traces = reports("Hayes"), data = { trace_count: 800, event_count: 2400, resources: { resources: people.map((name) => ({ name, event_count: name.length })), handovers: [] } } as unknown as MineraExport;
    const table = resourceTable(data, resourceWork(traces, names), waitsOf(traces)), at = table.columns.findIndex(({ header }) => header === "Share of the cases' time waiting for them");
    expect(table.columns[at + 1].header).toBe("Typical wait for them (hours)");
    const payroll = [...table.rows].find(([name]) => name === "Payroll run")!;
    expect([payroll[at], payroll[at + 1]]).toEqual([expect.closeTo(0.53, 1), 48]);
  });
});

describe("who took over a step", () => {
  const names = ["Sent", "Approved", "Paid"];
  // From July a robot approves what is sent from Leeds, where Ann and Bea did.
  const traces = (() => { const next = random(3); return rows(1200, (index) => {
    const start = index * 0.3 * DAY, leeds = index % 3 === 0, robot = leeds && start >= 181 * DAY, approved = robot ? HOUR : (2 + 2 * next()) * DAY;
    return trace(`T${index}`, start, [[0, 0, "Employee"], [1, approved, robot ? "Approval Bot" : index % 2 ? "Ann" : "Bea"], [2, approved + (0.5 + next()) * DAY, "Pay office"]], { site: leeds ? "Leeds" : index % 3 === 1 ? "York" : "Hull" });
  }); })();
  const cases = wholly(logCasesSlices(traces, names));
  it("is told with the wait that changed since", () => {
    const { parts } = wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds));
    const part = parts.find(({ hands }) => hands)!;
    expect(part.hands).toMatchObject({ step: 1, name: "Approval Bot", done: [0, part.hands!.all[1]] });
    expect(words(partChangeSentence(part, longDuration, names))).toContain("Since then “Approval Bot” does 100% of “Approved” there, none before.");
  });
});

describe("ranges of an amount beside each other", () => {
  const change = (name: string, min: number, max: number, cases: [number, number], mean: [number, number], at = 5): { change: PartChange; part: LogPart } => {
    const group: CaseGroup = { id: name, name: { short: name, words: `cases with Amount in ${name}` }, band: { min, max }, cases: 2, holds: (index) => index >= min && index <= max };
    return { part: { group, by: "case:Amount", column: true, cases: Int32Array.of(min, max) }, change: { group, since: { short: "Apr 2025", words: "" }, from: "2025-04-01", cases, mean, others: [9, 9 + min], periods: [], at } };
  };
  const low = change("1 – 5", 1, 5, [100, 300], [10, 6]), high = change("6 – 10", 6, 10, [300, 100], [12, 8]), top = change("20 – 30", 20, 30, [50, 50], [12, 8]), middle = change("11 – 19", 11, 19, [50, 50], [12, 12]);
  const all = [low, high, middle, top].map(({ part }) => part);
  it("are told as one where the same happened to them, whichever was found first", () => {
    for (const found of [[low, high], [high, low]]) {
      const [one, ...more] = joinedParts(found, all);
      expect(more).toEqual([]);
      expect(one.change).toMatchObject({ cases: [400, 400], mean: [11.5, 6.5], group: { cases: 4, name: { words: "cases with Amount in 1 – 10" } }, others: found[1].change.others });
      expect(one.change.joined).toEqual(found.map(({ part }) => part.group));
      expect([...one.part.cases]).toEqual([1, 5, 6, 10]);
      expect([5, 6, 11].map((index) => one.change.group.holds(index))).toEqual([true, true, false]);
    }
  });
  it("but not with another between them, since another day or the other way", () => {
    expect(joinedParts([high, top], all)).toHaveLength(2);
    expect(joinedParts([low, change("6 – 10", 6, 10, [300, 100], [12, 8], 6)], all)).toHaveLength(2);
    expect(joinedParts([low, change("6 – 10", 6, 10, [300, 100], [8, 12])], all)).toHaveLength(2);
  });
});

describe("Compare", () => {
  const names = ["Installed", "Checked", "Connected", "Paid", "Repaired"], label = [{ short: "Gironde", words: "Gironde's cases" }, { short: "Others", words: "the others" }] as const;
  const compare = (traces: Trace[], running: Uint8Array | null = null) => wholly(compareSlices(wholly(logCasesSlices(traces, names)).table, Uint8Array.from(traces, (_, index) => 1 + index % 2), calendarSeconds, [], null, null, [], running))!;
  const said = (traces: Trace[], running: Uint8Array | null = null) => comparisonSentences(compare(traces, running), label, { duration: longDuration, share }).map(words);
  it("says where cases wait longer that take as long all in all", () => {
    const next = random(5), traces = rows(600, (index) => { const half = index % 2 === 0, wait = (half ? 28 : 21) * DAY + next() * DAY, paid = wait + (half ? 13 : 20) * DAY + next() * DAY; return trace(`G${index}`, index * HOUR, [[1, 0], [2, wait], [3, paid]]); });
    expect(said(traces).slice(0, 2)).toEqual(["Gironde's cases and the others take equally long: typically 42 days.", "But they typically spend 28.5 days between “Checked” and “Connected”, the others 21.5 days."]);
  });
  it("leaves cases that still wait at a step out of where they go on from it", () => {
    // Of both, one in ten is repaired and all others are connected; a third of the first ones wait yet.
    const waits = (index: number) => index % 6 === 0, traces = rows(1200, (index) => trace(`W${index}`, index * HOUR, [[0, 0], [1, DAY], ...(waits(index) ? [] : [[Math.floor(index / 6) % 10 ? 2 : 4, 2 * DAY] as const])]));
    const way = (running: Uint8Array | null) => compare(traces, running).next.find(({ from, to }) => from === 1 && to === 2)!;
    expect(way(null)).toMatchObject({ of: [600, 600], notable: true });
    expect(way(Uint8Array.from(traces, (_, index) => Number(waits(index))))).toMatchObject({ of: [400, 600], notable: false });
  });
  it("says of what is asked for and sent again that it is done again, once", () => {
    // Four in ten of the first ones are sent back for a repair, half of them twice; a few of those end with it.
    const traces = rows(1000, (index) => { const back = index % 2 === 0 && index % 10 < 4, twice = back && index % 20 < 10, ends = twice && index % 200 === 0;
      return trace(`Q${index}`, index * HOUR, [[0, 0], ...(back ? [[4, DAY], [1, 2 * DAY]] as const : []), ...(twice ? [[4, 3 * DAY] as const, ...(ends ? [] : [[1, 4 * DAY] as const])] : []), [3, 5 * DAY]]); });
    const lines = said(traces).filter((line) => line.includes("Repaired"));
    expect(lines).toEqual(["40% of them go through “Repaired” and “Checked”, none of the others.", "20% of them do “Repaired” and “Checked” more than once, none of the others."]);
  });
});

describe("exports no round had tried", () => {
  it("Camunda 8 by the step's name, not its type", () => {
    const lines = rows(40, (i) => [`45${100 + i}`, `22${Math.floor(i / 4)}`, "loan", `Activity_${i % 4}`, ["Received", "Checked", "Offered", "Signed"][i % 4], "USER_TASK", time(i), time(i + 1), "COMPLETED"]);
    expect(guessedCsvRoles(["key", "processInstanceKey", "bpmnProcessId", "flowNodeId", "flowNodeName", "type", "startDate", "endDate", "state"], lines)).toMatchObject({ caseColumn: "processInstanceKey", activityColumn: "flowNodeName" });
  });
  it("cloud audit logs by the thing something was done to", () => {
    const google = rows(40, (i) => [`i${i}`, time(i), `projects/p/buckets/b${i % 8}`, ["create", "setIam", "update", "delete"][i % 4], ["eva@x.org", "dev@x.org"][i % 2]]);
    expect(guessedCsvRoles(["insertId", "timestamp", "protoPayload.resourceName", "protoPayload.methodName", "protoPayload.authenticationInfo.principalEmail"], google))
      .toMatchObject({ caseColumn: "protoPayload.resourceName", activityColumn: "protoPayload.methodName", resourceColumn: "protoPayload.authenticationInfo.principalEmail" });
    const azure = rows(40, (i) => [`c${Math.floor(i / 2)}`, ["Delete VM", "Create VM"][Math.floor(i / 2) % 2], ["Started", "Succeeded"][i % 2], time(i), "eva@x.org", `vm-${i % 5}`]);
    expect(guessedCsvRoles(["Correlation id", "Operation name", "Status", "Time", "Event initiated by", "Resource"], azure)).toMatchObject({ caseColumn: "Correlation id", activityColumn: "Operation name", resourceColumn: "Event initiated by" });
    expect([stepMark("Started"), stepMark("Succeeded")]).toEqual(["start", "complete"]);
  });
  it("GoCardless' payments by the payment, not the mandate", () => {
    const names = ["id", "created_at", "resource_type", "action", "links.payment", "links.mandate"], lines = rows(60, (i) => [`EV${i}`, time(i), "payments", ["created", "submitted", "confirmed", "paid_out"][i % 4], `PM${Math.floor(i / 4)}`, `MD${Math.floor(i / 12)}`]);
    expect(guessCsvRoles(names, lines)).toMatchObject({ caseColumn: "links.payment", activityColumn: "action" });
  });
  it.each([
    ["Workfront", ["Task Reference Number", "Field Name", "Old Text Value", "New Text Value", "Entry Date"]],
    ["SugarCRM", ["parent_id", "field_name", "before_value_string", "after_value_string", "date_created"]],
  ])("the histories of %s by the new values of a field", (_, names) => {
    const stages = ["", "New", "In Progress", "Done"], lines = rows(60, (i) => [`${700 + Math.floor(i / 3)}`, "status", stages[i % 3], stages[i % 3 + 1], time(i)]);
    expect(changeLogColumns(names, lines)).toMatchObject({ field: names[1], value: names[3] });
  });
  it("when an event happened and came in is one event", () => {
    const names = ["event_id", "event_type", "occurred_at", "received_at", "subscription_id"], lines = rows(60, (i) => [`evt_${i}`, ["trialing", "activated", "canceled"][i % 3], time(i), time(i + 0.01), `sub_${Math.floor(i / 3)}`]);
    expect(milestoneColumns(names, lines)).toBeNull();
    // But a parcel that is received and delivered is a case of two steps.
    expect(milestoneColumns(["parcel_id", "received_at", "delivered_at"], rows(60, (i) => [`P${i}`, time(i), time(i + 90)]))).not.toBeNull();
  });
  it("Infor M3 with its date and time columns joined", () => {
    const lines = rows(40, (i) => [`00100${Math.floor(i / 4)}`, `${20 + i % 4 * 11}`, `202509${13 + i % 4}`, `1${i % 4}1304`]);
    expect(splitDateTimeColumns(["MTRIDN", "MTSTAS", "MTTRDT", "MTTRTM"], lines)).toMatchObject({ date: "MTTRDT", time: "MTTRTM" });
  });
  it("who did it and which step in German, Swedish, Portuguese and at sales", () => {
    const steps = ["Aberto", "Em análise", "Deferido", "Arquivado"], people = ["Eva Lind", "Ana Costa", "Dev Patel"];
    expect(guessCsvRoles(["Processo", "Andamento", "Data", "Setor"], rows(40, (i) => [`2025.${Math.floor(i / 4)}/SP`, steps[i % 4], time(i), ["Protocolo", "Obras"][i % 2]]))).toMatchObject({ caseColumn: "Processo", activityColumn: "Andamento", resourceColumn: "Setor" });
    for (const who of ["Quittiert von", "Ändrad av", "Rep Name"]) expect(guessCsvRoles(["Order no", "Status", "Date", who], rows(40, (i) => [`A${Math.floor(i / 4)}`, steps[i % 4], time(i), people[i % 3]])).resourceColumn, who).toBe(who);
  });
});

describe("cells of “name=value” pairs", () => {
  it("are read as a record, with the words beside them", () => {
    expect(pairedRecord("2025-09-29 level=INFO event=order_shipped order_id=70088 msg=\"left the dock\"")).toEqual({ level: "INFO", event: "order_shipped", order_id: "70088", msg: "left the dock" });
    expect(pairedRecord("Order checked by=eva order_id=7 ok=yes")).toEqual({ by: "eva", order_id: "7", ok: "yes", text: "Order checked" });
    for (const text of ["a=1 b=2", "Customer called about a refund for the order placed last week, see case=1 and ref=2 and also x=3", "https://x.org/?a=1&b=2&c=3", ""]) expect(pairedRecord(text), text).toBeNull();
  });
  it("become columns of their own", async () => {
    const text = ["_time,_raw,host", ...rows(20, (i) => `${time(i)},level=INFO event=e${i % 4} order_id=${70000 + Math.floor(i / 4)},web-0${i % 3}`)].join("\n");
    const read = (await fileWithJsonCells(new File([text], "splunk.csv"), text, false))!, [header, first] = (await read.text()).split("\n");
    expect(header).toContain("event"); expect(header).toContain("order_id"); expect(first).toContain("70000");
    expect(jsonCellsText(read)).toContain("holds “name=value” pairs on each row");
  });
});

describe("names and figures", () => {
  it("knows a payroll run for a system, a run for charity for none", () => {
    for (const name of ["Payroll run", "PAYMENT_RUN", "Zahllauf", "Dunning run"]) expect(systemNamed(name), name).toBe(true);
    for (const name of ["Fun run", "Brunhilde", "Payroll", "Payroll team"]) expect(systemNamed(name), name).toBe(false);
  });
  it("adds up no yes or no", () => {
    expect([amountKind("is_paid_amount"), amountKind("has_total")]).toEqual([null, null]);
    expect(amountKind("Total amount")).not.toBeNull();
  });
});
