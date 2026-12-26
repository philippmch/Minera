// Round LM-C227: tables under the names databases and exports give them, columns that say the same, and dates that are no day of the row.
import { describe, expect, it } from "vitest";
import { csvHeaderNames } from "../src/app-logic";
import { attributeBreakdowns, tellingColumns } from "../src/attribute-breakdown";
import { startGrouping } from "../src/case-groups";
import { caseColumnSlices } from "../src/case-columns";
import { combinedLogFile } from "../src/combined-log";
import { fileWithClockTimes } from "../src/csv-clock-times";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import type { LogClock } from "../src/log-clock";
import { MADE_UP_DAY } from "../src/made-up-day";
import { wholly } from "../src/slices";
import { callsOf, keyWords, plainName } from "../src/table-calls";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const table = (name: string, names: string, rows: readonly (readonly unknown[])[]) => new File([`${[names, ...rows.map((row) => row.join(","))].join("\n")}\n`], name, { type: "text/csv" });
const times = <T,>(length: number, of: (index: number) => T) => Array.from({ length }, (_, index) => of(index));

async function opened(...files: File[]) {
  const [header, ...lines] = (await (await combinedLogFile(files)).text()).trim().split("\n"), names = csvHeaderNames(header, ","), rows = lines.map((line) => csvHeaderNames(line, ","));
  const roles = guessCsvRoles(names, rows.slice(0, 200)), at = names.indexOf(roles.activityColumn!);
  return { names, rows, roles, steps: [...new Set(rows.map((row) => row[at]))].sort() };
}

describe("tables under a database's names", () => {
  const calls = (...tables: [name: string, columns: string][]) => callsOf(tables.map(([name, columns]) => ({ name: `${name}.csv`, names: columns.split(",") })));
  it("are what the others' columns call them", () => {
    expect(calls(["loan_applications", "id,created_at"], ["loan_documents", "id,application_id,received_at"])[0]).toBe("application");
    expect(calls(["shop_orders", "id,created_at"], ["shop_items", "id,order_id"])[0]).toBe("order");
    expect(calls(["crm_users", "id,name"], ["orders", "id,user_id"])[0]).toBe("user");
    expect(calls(["orders (1)", "id,created_at"], ["items (1)", "id,order_id"])[0]).toBe("order");
    expect(calls(["ticket_statuses", "id,name"], ["ticket_history", "id,ticket_id,from_status_id,to_status_id"])[0]).toBe("status");
  });
  it("keep their whole name where that is said, or another table could be meant", () => {
    expect(calls(["orders", "id,created_at"], ["items", "id,order_id"])).toEqual([undefined, undefined]);
    expect(calls(["order_items", "id,order_id"], ["items", "id,name"], ["stock", "id,item_id"])[0]).toBeUndefined();
    expect(calls(["loan_applications", "id,created_at"], ["job_applications", "id,created_at"], ["documents", "id,application_id"]).slice(0, 2)).toEqual([undefined, undefined]);
  });
  it("are told by the words that say what is in them", () => {
    expect(plainName("stg_users_2025-06-30.csv")).toBe("users");
    expect(plainName("loan_decisions.csv")).toBe("loan_decisions");
    expect([keyWords("id_from_status"), keyWords("fk_from_status"), keyWords("FromStatusId")]).toEqual(times(3, () => "from_status_id"));
  });

  const orders = times(60, (index) => [index + 1, clock(START + index * 5 * HOUR), clock(START + index * 5 * HOUR + HOUR)]);
  const shipments = times(60, (index) => [900 + index, index + 1, clock(START + index * 5 * HOUR + 30 * HOUR)]);
  it.each([
    ["orders.csv", "shipments.csv", "order_id"], ["shop_orders.csv", "shop_shipments.csv", "order_id"], ["stg_orders.csv", "stg_shipments.csv", "order_id"], ["orders_2025-06-30.csv", "shipments_2025-06-30.csv", "order_id"],
    ["orders (1).csv", "shipments (1).csv", "order_id"], ["dbo.Orders.csv", "dbo.Shipments.csv", "OrderId"], ["orders.csv", "shipments.csv", "id_order"], ["orders.csv", "shipments.csv", "fk_order"],
  ])("open the same as %s with %s by %s", async (one, other, key) => {
    const { rows, steps } = await opened(table(one, "id,created_at,paid_at", orders), table(other, `id,${key},shipped_at`, shipments));
    expect(rows).toHaveLength(180);
    expect(steps).toEqual(["Order created", "Order paid", "Shipment"]);
  });
});

/** Cases of several steps, a few hours apart, each with columns of its own. */
const cases = (size: number, of: (index: number) => { steps?: string[]; columns: Record<string, string> }): Trace[] => times(size, (index) => {
  const { steps = ["Opened", "Assigned", "Closed"], columns } = of(index);
  return { case_id: `C${index}`, attributes: {}, events: steps.map((activity, at) => ({ activity, timestamp: new Date(START + index * 7 * HOUR + at * HOUR * (1 + index % 5)).toISOString(), attributes: columns })) } as unknown as Trace;
});

describe("columns that say again what another says", () => {
  const GROUPS = ["Desktop", "Network", "Security", "Access"];
  const restated = (traces: Trace[]) => Object.fromEntries(attributeBreakdowns(traces).map(({ key, restates }) => [key, restates]));
  it("are told by the words, not their numbers", () => {
    const traces = cases(80, (index) => ({ columns: { GroupID: String(101 + index % 4), GroupName: GROUPS[index % 4] } })), found = attributeBreakdowns(traces);
    expect(found.find(({ key }) => key === "GroupID")).toMatchObject({ restates: "code", sameAs: "GroupName" });
    expect(tellingColumns(found).map(({ key }) => key)).toEqual(["GroupName"]);
    const columns = wholly(caseColumnSlices(traces));
    expect([columns.get("event:GroupID")!.tells, columns.get("event:GroupName")!.tells]).toEqual([false, true]);
  });
  it("stay where they say more, or are amounts", () => {
    expect(restated(cases(80, (index) => ({ columns: { GroupID: String(101 + index % 8), GroupName: GROUPS[index % 4] } }))).GroupID).toBeUndefined();
    expect(restated(cases(80, (index) => ({ columns: { Amount: String(100 * (1 + index % 4)), Plan: GROUPS[index % 4] } }))).Amount).toBeUndefined();
    expect(restated(cases(80, (index) => ({ columns: { GroupID: String(101 + index % 4) } }))).GroupID).toBeUndefined();
  });
  it("are left out where a process mining tool wrote down the variant", () => {
    const traces = cases(60, (index) => ({ steps: index % 3 ? ["Opened", "Closed"] : ["Opened", "Assigned", "Closed"], columns: { Variant: index % 3 ? "Variant 1" : "Variant 2", "Variant index": index % 3 ? "1" : "2" } }));
    expect(restated(traces)).toEqual({ Variant: "path", "Variant index": "path" });
    // The variant of a car is none of the process.
    expect(restated(cases(60, (index) => ({ steps: index % 3 ? ["Opened", "Closed"] : ["Opened", "Assigned", "Closed"], columns: { Variant: index % 2 ? "Estate" : "Coupe" } }))).Variant).toBeUndefined();
  });
});

describe("cases counted from their own start", () => {
  const spans = (from: (index: number) => number, took: number) => { const first = Float64Array.from(times(100, (index) => Date.parse(MADE_UP_DAY) + from(index) * 60_000)); return { first, last: first.map((time) => time + took * 60_000), seconds: first.map(() => took * 60) }; };
  const grouping = (from: (index: number) => number, took: number) => startGrouping(spans(from, took), { starts: [], offsets: [] } as unknown as LogClock, null);
  it("have no earlier and later ones", () => {
    expect(grouping((index) => index * 2, 600)).toBeNull();
    expect(grouping((index) => index * 6, 60)).not.toBeNull();
  });
});

describe("dates that say nothing of the day a row was on", () => {
  const patients = times(40, (index) => [`V${Math.floor(index / 2)}`, `19${50 + index % 40}-03-0${1 + index % 9}`, `${String(8 + Math.floor(index / 5)).padStart(2, "0")}:${10 + index % 5 * 10}`, index % 2 ? "Triage" : "Arrival"]);
  it("leave a birthday apart from the time of day", async () => {
    expect(splitDateTimeColumns(["Visit", "Date of birth", "Time", "Event"], patients.map((row) => row.map(String)))).toBeNull();
    const file = table("er.csv", "Visit,Date of birth,Time,Event", patients), read = await fileWithClockTimes(file, await file.text(), false);
    expect((await read!.text()).split("\n")[1]).toBe(`V0,1950-03-01,${MADE_UP_DAY} 08:10:00,Arrival`);
  });
  it("still join the day beside a birthday", () => {
    expect(splitDateTimeColumns(["Visit", "patientDob", "Time", "Event"], patients.map((row) => row.map(String)))).toBeNull();
    expect(splitDateTimeColumns(["Visit", "DOB", "Date", "Time", "Event"], patients.map(([visit, birth, time, event]) => [visit, birth, "2026-03-02", time, event].map(String)))).toMatchObject({ date: "Date", time: "Time" });
  });
  it("pass over the days a timetable holds, not those of a shift", () => {
    const rows = (start: string, end: string) => times(30, (index) => [`T${Math.floor(index / 3)}`, `${10 + index % 3}:0${index % 6}`, start, end]);
    expect(splitDateTimeColumns(["trip_id", "departure_time", "start_date", "end_date"], rows("20250101", "20251231"))).toBeNull();
    expect(splitDateTimeColumns(["trip_id", "start_time", "start_date", "end_date"], rows("20250106", "20250106"))).not.toBeNull();
  });
});
