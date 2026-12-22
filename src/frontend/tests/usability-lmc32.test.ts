import { describe, expect, it } from "vitest";
import { columnBytesPerEvent, columnGroups, columnsFit, columnsPlan, narrowedLogFile, narrowedLogOf, roleColumns, tableColumns, wideLogText, xesColumns } from "../src/own-columns";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { csvHeaderNames } from "../src/app-logic";
import type { Trace } from "../src/types";

const csv = (name: string, lines: string[]) => new File([lines.join("\n") + "\n"], name, { type: "text/csv" });

/** An event table with columns of its own beside the order table's. */
function erp(orders: number): { events: File; orders: File } {
  const events = ["order_id,activity,timestamp,user,document_no,source_system,note,workstation"];
  const rows = ["order_id,customer_id,amount,currency,channel,description"];
  for (let o = 0; o < orders; o += 1) {
    rows.push([1000 + o, `CU${o % 37}`, (o * 3.7 % 500).toFixed(2), "EUR", ["Web", "Phone"][o % 2], `"pallet carton steel bolts valve, order ${o}"`].join(","));
    ["Create order", "Approve", "Ship"].forEach((activity, step) => events.push([1000 + o, activity, `2024-01-${String(1 + (o % 28)).padStart(2, "0")} 0${step}:00:00`,
      ["anna", "ben"][(o + step) % 2], 9000000 + o * 3 + step, "SAP-ECC", step === 0 ? "please check the delivery date with the vendor before posting the invoice" : "", `WS${o % 9}`].join(",")));
  }
  return { events: csv("events.csv", events), orders: csv("orders.csv", rows) };
}

describe("round LM-C32: a joined log's columns chosen together, its own and the added ones", () => {
  it("lists the event table's own columns, then each added table's by the column it joins by", async () => {
    const { events, orders } = erp(300);
    const joined = await combinedLogFile([events, orders]);
    const log = combinedLogOf(joined)!;
    const text = await joined.text();
    const names = csvHeaderNames(text.slice(0, text.indexOf("\n")), ",");
    const roles = roleColumns({ caseColumn: "order_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "user" }, names);
    const table = tableColumns(text, ",", roles, false)!;
    const groups = columnGroups(table.columns.filter(column => !column.role), log.lookups);
    expect(groups.map(group => [group.title, group.by, group.columns.map(column => column.name)])).toEqual([
      ["events.csv's own columns", undefined, ["document_no", "source_system", "note", "workstation"]],
      ["From orders.csv", "by “order_id”", ["customer_id", "amount", "currency", "channel", "description"]],
    ]);
    // A wide table alone keeps one list.
    expect(columnGroups(table.columns, undefined).map(group => group.title)).toEqual(["Further columns"]);
  });

  it("plans the choice by the server's formula (empty cells, long text) and writes the joined table with it", async () => {
    const { events, orders } = erp(300);
    const joined = await combinedLogFile([events, orders]);
    const text = await joined.text();
    const names = csvHeaderNames(text.slice(0, text.indexOf("\n")), ",");
    const table = tableColumns(text, ",", roleColumns({ caseColumn: "order_id", activityColumn: "activity", timestampColumn: "timestamp", resourceColumn: "user" }, names), false)!;
    const by = (name: string) => table.columns.find(column => column.name === name)!;
    // The note is on a third of the events.
    expect(by("note").fill).toBeCloseTo(1 / 3, 5);
    const all = new Set(table.columns.map(column => column.index));
    const count = 900, refused = count * (4608 + columnBytesPerEvent(table, all));
    const fit = columnsFit(table, { events: count, bytes: refused, budgetBytes: count * (4608 + 345), limit: "mine_memory_budget" })!;
    expect(fit.planned(all)).toBe(refused);
    // One-value and id columns are not ticked first; the categories are.
    const ticked = [...fit.initial].map(index => table.columns[index].name);
    // Categories first while they fit under 95% of the budget (two, at 36 and 48 bytes an event); never one-value columns.
    expect(ticked).toEqual(["workstation", "customer_id"]);
    const keep = table.columns.filter(column => column.role || ["workstation", "channel", "amount"].includes(column.name)).map(column => column.index);
    const written = await narrowedLogFile(joined, ",", keep);
    expect((await written.text()).split("\n")[0]).toBe("order_id,activity,timestamp,user,workstation,amount,channel");
    expect(narrowedLogOf(written)!.whole).toBe(joined);
    // The Event log's note names only the added columns the log kept.
    const note = combinedNotice(combinedLogOf(joined)!, narrowedLogOf(written)!.left);
    expect(note).toContain("orders.csv (“amount”, “channel”; 3 of its columns left out) by “order_id”");
  });
});

describe("round LM-C32: a wide table that opened offers fewer columns", () => {
  it("asks only on logs of many events with many further columns", () => {
    expect(wideLogText(38, 199_484)).toBe("It has 38 further columns, each held for every one of its 199,484 events: leaving out those you do not need makes it open and filter faster.");
    expect(wideLogText(11, 1_000_000)).toBe("");
    expect(wideLogText(38, 99_999)).toBe("");
  });

  it("says what the server plans for the log's events with a choice of columns", () => {
    const lines = ["case_id,activity,timestamp,user,a,b,c,d,e,f"];
    for (let r = 0; r < 200; r += 1) lines.push([`C${r >> 2}`, "X", "2024-01-01 00:00:00", "u", "1", "2", "3", "4", "5", r % 2 ? "6" : ""].join(","));
    const names = csvHeaderNames(lines[0], ",");
    const table = tableColumns(lines.join("\n") + "\n", ",", roleColumns({ resourceColumn: "user" }, names), false)!;
    const plan = columnsPlan(table, 1000);
    const index = (name: string) => names.indexOf(name);
    // case, activity, time and resource only: the base plan.
    expect(plan(new Set())).toBe(1000 * 4608);
    // Five columns beyond the four: 32 bytes a cell and 384 for each one's single text (round ML; 512 a filled cell before), over the 200 rows read; f, filled on half of them, costs the same.
    expect(plan(new Set(["a", "b", "c", "d", "e"].map(index)))).toBe(1000 * (4608 + 5 * (32 + 384 / 200)));
    expect(plan(new Set(["a", "b", "c", "d", "e", "f"].map(index)))).toBe(1000 * (4608 + 6 * (32 + 384 / 200)));
  });
});

describe("round LM-C32: an XES log planned by every event's attributes", () => {
  it("counts the attributes events carry beyond a bare first event, and a trace's for each of its events", () => {
    const traces: string[] = [];
    for (let c = 0; c < 60; c += 1) {
      const events = [0, 1, 2, 3].map(e => `<event><string key="concept:name" value="A${e}"/><date key="time:timestamp" value="2024-01-01T0${e}:00:00"/>${e ? Array.from({ length: 9 }, (_, f) => `<string key="f${f}" value="v${(c + f) % 5}"/>`).join("") : ""}</event>`);
      traces.push(`<trace><string key="concept:name" value="c${c}"/><string key="region" value="r${c % 3}"/><float key="amount" value="${c}.5"/>${events.join("")}</trace>`);
    }
    const table = xesColumns(`<?xml version="1.0"?>\n<log xes.version="1.0">\n${traces.join("\n")}\n</log>\n`, {})!;
    // 3 trace keys on each of 4 events, 2 + 27/4 of the events' own: 11.75 an event, as the server counts them.
    expect(table.xes!.keys / table.rows).toBe(11.75);
    const all = new Set(table.columns.map(column => column.index));
    // Rounded up 12: 8 further attributes at 32 bytes; stored anew are 3 values a trace and the 5 of each of the nine fields.
    expect(columnBytesPerEvent(table, all)).toBeCloseTo(8 * 32 + 384 * (3 * 60 + 9 * 5) / 240, 6);
    // Without the nine fields: 3 + 2 = 5 an event.
    const without = new Set(table.columns.filter(column => !/^f\d$/.test(column.name)).map(column => column.index));
    expect(columnBytesPerEvent(table, without)).toBeCloseTo(32 + 384 * 3 * 60 / 240, 6);
  });
});

describe("round LM-C32: Cases by attribute counts every column in one pass", () => {
  it("gives the same breakdowns as before, also for one step and one column", () => {
    const traces: Trace[] = [];
    for (let c = 0; c < 400; c += 1) {
      const start = Date.UTC(2024, 0, 1 + (c % 60)) / 1000;
      traces.push({
        case_id: `C${c}`,
        attributes: { region: ["North", "South", "East"][c % 3] },
        events: [0, 1, 2].map(step => ({
          activity: step, timestamp: new Date((start + step * 3600 * (1 + (c % 7))) * 1000).toISOString(),
          attributes: { team: ["A", "B"][(c + step) % 2], amount: `${c * 13 % 997}.5`, due: `2024-0${1 + (c % 6)}-${10 + (c % 18)}`, doc: String(500000 + c * 3 + step), ...(c % 5 === 0 ? { flag: "x" } : {}) },
        })),
      });
    }
    const all = attributeBreakdowns(traces);
    const by = (key: string) => all.find(entry => entry.key === key)!;
    expect(by("region").values.map(row => [row.label, row.cases])).toEqual([["East", 133], ["North", 134], ["South", 133]].sort((a, b) => (b[1] as number) - (a[1] as number) || 0));
    expect(by("team").values.map(row => row.cases)).toEqual([400, 400]);
    expect(by("amount").values.length).toBe(5);
    expect(by("amount").values.reduce((sum, row) => sum + row.cases, 0)).toBe(400);
    expect(by("due").datePeriod).toBe("month");
    expect(by("flag").values.map(row => [row.label, row.cases, row.events])).toEqual([["x", 80, 240]]);
    // One column, and one step, read the same as the whole table's rows.
    expect(attributeBreakdowns(traces, { key: "team" })[0].values).toEqual(by("team").values);
    const onStep = attributeBreakdowns(traces, { activity: 1 });
    expect(onStep.find(entry => entry.key === "team")!.values.map(row => row.events)).toEqual([200, 200]);
    expect(onStep.find(entry => entry.key === "region")!.values.every(row => row.before !== undefined)).toBe(true);
  });
});
