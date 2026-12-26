// Round LM-C225: tables whose dates are the steps, histories of changes, and what a warehouse's or a hospital's tables bring with them.
import { describe, expect, it } from "vitest";
import { casePartSlices } from "../src/case-parts";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { csvHeaderNames } from "../src/app-logic";
import { stepNameOf } from "../src/csv-milestones";
import { wholly } from "../src/slices";
import { ownStepColumn, tableStepName } from "../src/step-tables";
import { recordsTable } from "../src/json-table";
import { sheetsTable } from "../src/xlsx-table";
import { ownColumnRoles } from "../src/components/CsvColumnPicker";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const table = (name: string, names: string, rows: readonly (readonly unknown[])[]) => new File([`${[names, ...rows.map((row) => row.join(","))].join("\n")}\n`], name, { type: "text/csv" });
const times = <T,>(length: number, of: (index: number) => T) => Array.from({ length }, (_, index) => of(index));

/** The log of several files: each case's steps in their order, the header, the note. */
async function opened(...files: File[]) {
  const log = await combinedLogFile(files), [header, ...lines] = (await log.text()).trim().split("\n"), names = csvHeaderNames(header, ","), rows = lines.map((line) => csvHeaderNames(line, ","));
  const steps = new Map<string, string[]>(), at = names.indexOf("Activity");
  for (const row of rows) (steps.get(row[0]) ?? steps.set(row[0], []).get(row[0])!).push(row[at] ?? "");
  return { names, rows, steps, note: combinedNotice(combinedLogOf(log)!) };
}

describe("one table with several dates beside its lists", () => {
  const orders = table("orders.csv", "order_id,customer_id,order_status,order_purchase_timestamp,order_approved_at,order_delivered_at", times(60, (index) => [`O${1000 + index}`, `C${index % 12}`, "delivered", ...[0, 3, 90].map((hours) => clock(START + (index * 5 + hours) * HOUR))]));
  const customers = table("customers.csv", "customer_id,customer_city", times(12, (index) => [`C${index}`, ["Graz", "Linz"][index % 2]]));
  const items = table("order_items.csv", "order_id,product_id,price", times(110, (index) => [`O${1000 + index % 60}`, `P${index % 9}`, `${10 + index}.50`]));
  it("has a step for each date, whatever order the files come in", async () => {
    for (const files of [[orders, items, customers], [customers, items, orders]]) {
      const { names, steps, note } = await opened(...files);
      expect(steps.size).toBe(60);
      expect(new Set([...steps.values()].map((own) => own.join(" > ")))).toEqual(new Set(["Order purchase > Order approved > Order delivered"]));
      expect(names).toEqual(expect.arrayContaining(["customer_city", "price (total)"]));
      expect(note).toContain("told by “order_id”, come from one table");
    }
  });
  it("is not one where the table is an event log of its own", async () => {
    const events = table("events.csv", "ticket_id,status,changed_at,due_at,customer_id", times(120, (index) => [`T${index >> 1}`, ["opened", "closed"][index % 2], clock(START + index * HOUR), clock(START + (index + 50) * HOUR), `C${index % 12}`]));
    const { names, rows } = await opened(events, customers);
    expect(names).toEqual(["ticket_id", "status", "changed_at", "due_at", "customer_id", "customer_city"]);
    expect(rows).toHaveLength(120);
  });
});

describe("a history of changes beside the cases", () => {
  const cases = table("Case.csv", "Id,CaseNumber,OwnerId,Status,CreatedDate,ClosedDate", times(40, (index) => [`500${1000 + index}`, `0000${1000 + index}`, `005${index % 4}`, "Closed", clock(START + index * 9 * HOUR), clock(START + (index * 9 + 30) * HOUR)]));
  const history = table("CaseHistory2.csv", "Id,CaseId,Field,OldValue,NewValue,CreatedById,CreatedDate", times(40, (index) => [["created", "", "", 0], ["Status", "New", "Working", 5], ["Owner", "Queue", "Dee Fox", 6], ["Status", "Working", "Closed", 30]]
    .map(([field, from, to, hours], at) => [`017${index * 4 + at + 1000}`, `500${1000 + index}`, field, from, to, `005${at}`, clock(START + (index * 9 + Number(hours)) * HOUR)])).flat());
  it("tells each status and what else was changed, and nothing twice", async () => {
    const { names, steps, note } = await opened(cases, history);
    expect([...steps.values()].every((own) => own.join(" > ") === "Created > Working > Owner changed > Closed")).toBe(true);
    expect(steps.size).toBe(40);
    expect(names).not.toContain("Field");
    expect(note).toContain("“Case closed” of Case.csv is “Closed” of CaseHistory2.csv, at the same moment");
  });
  it("names the states ServiceNow numbers", async () => {
    const incidents = table("incident.csv", "sys_id,number,opened_at,closed_at", times(40, (index) => [`a${1000 + index}f`, `INC00${1000 + index}`, clock(START + index * 9 * HOUR), clock(START + (index * 9 + 30) * HOUR)]));
    const audit = table("sys_audit.csv", "sys_id,tablename,documentkey,fieldname,oldvalue,newvalue,user,sys_created_on", times(120, (index) => [`b${1000 + index}e`, "incident", `a${1000 + Math.floor(index / 3)}f`, "state", ["1", "2", "6"][index % 3], ["2", "6", "7"][index % 3], ["Ada", "Bo"][index % 2], clock(START + (Math.floor(index / 3) * 9 + [4, 20, 30][index % 3]) * HOUR)]));
    const { steps } = await opened(incidents, audit);
    expect([...steps.values()][0]).toEqual(["Incident opened", "In Progress", "Resolved", "Closed"]);
  });
  it("says what a purchase order's change was", async () => {
    const orders = table("EKKO.csv", "EBELN,BUKRS,LIFNR,AEDAT", times(40, (index) => [4500000000 + index, "1000", 100000 + index % 7, clock(START + index * 24 * HOUR).slice(0, 10)]));
    const received = table("EKBE.csv", "EBELN,EBELP,VGABE,BELNR,BUDAT,CPUTM", times(80, (index) => [4500000000 + (index >> 1), "00010", 1 + index % 2, 5000000000 + index, clock(START + ((index >> 1) + 8 + 4 * (index % 2)) * 24 * HOUR).slice(0, 10), "10:12:00"]));
    const heads = table("CDHDR.csv", "OBJECTCLAS,OBJECTID,CHANGENR,USERNAME,UDATE,UTIME,TCODE", times(20, (index) => ["EINKBELEG", 4500000000 + index, 900000 + index, "MEIER", clock(START + (index + 2) * 24 * HOUR).slice(0, 10), "11:00:00", "ME22N"]));
    const fields = table("CDPOS.csv", "OBJECTCLAS,OBJECTID,CHANGENR,TABNAME,FNAME,CHNGIND,VALUE_NEW,VALUE_OLD", times(20, (index) => ["EINKBELEG", 4500000000 + index, 900000 + index, "EKPO", "NETPR", "U", "12.50", "11.00"]));
    const { steps } = await opened(orders, received, heads, fields);
    expect(steps.get("4500000000")).toEqual(["Purchase order created", "Price changed", "Goods receipt", "Invoice receipt"]);
    expect(steps.get("4500000030")).toEqual(["Purchase order created", "Goods receipt", "Invoice receipt"]);
  });
});

describe("a column of steps that no heading names", () => {
  const names = ["Incident ID", "DateStamp", "IncidentActivity_Number", "IncidentActivity_Type", "Assignment Group"];
  const rows = times(300, (index) => [`IM${1000 + (index >> 2)}`, clock(START + index * HOUR), `001A${3689 + index}`, ["Open", "Assignment", "Update", "Closed"][index % 4], `TEAM000${index % 5}`]);
  it("is found by what it says", () => expect(ownStepColumn(names, rows)).toBe("IncidentActivity_Type"));
  it("is none where it says one thing for each case, or only yes and no", () => {
    expect(ownStepColumn(names, rows.map((row, index) => [...row.slice(0, 3), ["Open", "Closed"][(index >> 2) % 2], row[4]]))).toBeUndefined();
    expect(ownStepColumn(names, rows.map((row, index) => [...row.slice(0, 3), ["Yes", "No"][index % 2], row[4]]))).toBeUndefined();
  });
});

describe("a warehouse's calendar", () => {
  const events = table("fact_events.csv", "case_key,activity_key,date_key,event_timestamp", times(120, (index) => { const at = clock(START + index * 7 * HOUR); return [1 + (index >> 2), 1 + index % 4, at.slice(0, 10).replaceAll("-", ""), at]; }));
  const activities = table("dim_activity.csv", "activity_key,activity_name", ["Received", "Assessed", "Approved", "Paid"].map((name, index) => [index + 1, name]));
  const dates = table("dim_date.csv", "date_key,date,year,month,weekday", times(60, (index) => { const day = START + index * 24 * HOUR, text = clock(day).slice(0, 10); return [text.replaceAll("-", ""), text, 2026, new Date(day).getUTCMonth() + 1, ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(day).getUTCDay()]]; }));
  it("is left out where the events tell their time themselves", async () => {
    const { names, note } = await opened(events, activities, dates);
    expect(names).toEqual(["case_key", "activity_key", "date_key", "event_timestamp", "activity_name"]);
    expect(note).toContain("dim_date.csv was left out: it only says of each day what the events' own times say.");
  });
});

describe("a hospital's dates", () => {
  it("have names", () => {
    expect(["admittime", "dischtime", "edregtime"].map(stepNameOf)).toEqual(["Admission", "Discharge", "ED registration"]);
    expect([tableStepName("intime", "Edstay"), tableStepName("outtime", "Edstay"), tableStepName("charttime", "Labevent"), tableStepName("start_time", "Task sla")]).toEqual(["Edstay begins", "Edstay ends", "Labevent", "Task sla starts"]);
  });
  it("are steps though they are moved a century on, and when a result was saved is none", async () => {
    const later = Date.UTC(2150, 3, 1, 8), stays = table("admissions.csv", "subject_id,hadm_id,admittime,dischtime", times(40, (index) => [10000 + index % 25, 20000000 + index, clock(later + index * 100 * HOUR), clock(later + (index * 100 + 70) * HOUR)]));
    const labs = table("labevents.csv", "labevent_id,subject_id,hadm_id,itemid,charttime,storetime,valuenum", times(80, (index) => [index + 1, 10000 + (index >> 1) % 25, 20000000 + (index >> 1), 50900 + index % 6, clock(later + ((index >> 1) * 100 + 5 + index % 2) * HOUR), clock(later + ((index >> 1) * 100 + 7 + index % 2) * HOUR), 4.1]));
    const { steps } = await opened(stays, labs);
    expect(steps.get("20000003")).toEqual(["Admission", "Labevent", "Labevent", "Discharge"]);
  });
});

describe("a measured value", () => {
  const traces = (value: (at: number) => string) => times(30, (index): Trace => ({ case_id: `L${index}`, events: ["Drawn", "Drawn", "Reported", "Reported"].map((name, at) => ({ activity: ["Drawn", "Reported"].indexOf(name), timestamp: clock(START + (index * 9 + at) * HOUR), attributes: { value: value(at % 2 + index) } })) }) as unknown as Trace);
  it("is no part of a case, a test is", () => {
    expect(wholly(casePartSlices(traces((at) => `T${at}`)))?.column).toBe("value");
    expect(wholly(casePartSlices(traces((at) => `${at}.4`)))).toBeNull();
  });
});

describe("sheets of one workbook", () => {
  const sheet = (names: string, rows: readonly (readonly unknown[])[]) => [names.split(","), ...rows.map((row) => row.map(String))];
  const read = (sheets: Record<string, string[][]>) => sheetsTable(Object.entries(sheets).map(([name, rows]) => ({ name, hidden: false, rows })));
  const incidents = sheet("number,opened_at,closed_at,assigned_to,ci_id", times(40, (index) => [`INC${1000 + index}`, clock(START + index * 9 * HOUR), clock(START + (index * 9 + 30) * HOUR), 1 + index % 5, `CI${index % 8}`]));
  const machines = sheet("ci_id,ci_type", times(8, (index) => [`CI${index}`, ["Server", "Printer"][index % 2]]));
  it("open by the dates of the one that has several, beside its lists", () => {
    const { csv, steps, others } = read({ incident: incidents, cmdb_ci: machines });
    expect(csv.split("\n").slice(0, 3).map((line) => line.split(",").slice(0, 2).join(","))).toEqual(["Incident ID,Activity", "INC1000,Incident opened", "INC1000,Incident closed"]);
    expect(steps?.tables.map(({ name }) => name)).toEqual(["the sheet “incident”"]);
    expect(others).toEqual([]);
  });
  it("say who did a step by the name an employee list gives the number", () => {
    const orders = sheet("orderID,customerID,employeeID,orderDate,shippedDate", times(200, (index) => [10000 + index, `CUST${index % 30}`, 1 + index * 7 % 5, clock(START + index * 24 * HOUR).slice(0, 10), clock(START + (index + 8) * 24 * HOUR).slice(0, 10)]));
    const employees = sheet("employeeID,lastName,firstName,title", ["Davolio Nancy", "Fuller Andrew", "Leverling Janet", "Peacock Margaret", "Buchanan Steven"].map((name, index) => [index + 1, ...name.split(" "), "Sales"]));
    const [header, first] = read({ orders, employees }).csv.split("\n").map((line) => line.split(","));
    expect(first[header.indexOf("Resource")]).toBe("Nancy Davolio");
    expect(header).not.toContain("Resource name");
  });
});

describe("the lists of one JSON export", () => {
  it("open by the dates of the one that has several, beside those it names", async () => {
    const incidents = times(40, (index) => ({ number: `INC${1000 + index}`, opened_at: clock(START + index * 9 * HOUR), closed_at: clock(START + (index * 9 + 30) * HOUR), ci_id: `CI${index % 8}` }));
    const cis = times(8, (index) => ({ ci_id: `CI${index}`, ci_type: ["Server", "Printer"][index % 2] }));
    const log = (await recordsTable(new File([JSON.stringify({ incidents, cis })], "export.json"), { incidents, cis }))!, lines = (await log.text()).split("\n");
    expect(lines[0]).toContain("Activity,Timestamp");
    expect(lines[0]).toContain("ci_type");
    expect(lines.slice(1, 3).map((line) => line.split(",")[1])).toEqual(["Incident opened", "Incident closed"]);
  });
});

describe("the columns of a joined log", () => {
  it("take the words of the steps' numbers, not the claims' own numbers", () => {
    const names = ["case_key", "activity_key", "event_timestamp", "claim_number", "activity_name"], rows = times(120, (index) => [`${1 + (index >> 2)}`, `${1 + index % 4}`, clock(START + index * HOUR), `CLM-${7000 + (index >> 2)}`, ["Received", "Assessed", "Approved", "Paid"][index % 4]]);
    expect(ownColumnRoles(names, rows, 3).activityColumn).toBe("activity_name");
  });
});

describe("what is no case of two steps", () => {
  const machines = table("machines.csv", "machine_id,type", times(10, (index) => [`M${index}`, ["Mill", "Lathe"][index % 2]]));
  it("is a machine's stop with its cause, its beginning and its end", async () => {
    const stops = table("downtimes.csv", "id,machine_id,cause,begin,end", times(120, (index) => [index + 1, `M${index * 7 % 10}`, ["Jam", "Cleaning", "Tool change"][index % 3], clock(START + index * 3 * HOUR), clock(START + (index * 3 + 1) * HOUR)]));
    const { names, rows } = await opened(stops, machines);
    expect(names).toEqual(["id", "machine_id", "cause", "begin", "end", "type"]);
    expect(rows).toHaveLength(120);
  });
  it("is the day a patient was born", async () => {
    const visits = table("visits.csv", "visit_id,patient_id,arrived_at,seen_at,left_at", times(60, (index) => [`V${index}`, `P${index % 20}`, ...[0, 1, 3].map((hours) => clock(START + (index * 5 + hours) * HOUR))]));
    const { steps } = await opened(visits, table("patients.csv", "patient_id,sex,born", times(20, (index) => [`P${index}`, "mf"[index % 2], `19${40 + index}-03-04`])));
    expect(steps.size).toBe(60);
    expect(steps.get("V3")).toEqual(["Visit arrived", "Visit seen", "Visit left"]);
  });
});
