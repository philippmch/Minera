// Round LM-C224: files opened together of which one has nothing to do with the log, people only some steps name, and empty columns of JSON exports.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { ownColumnRoles } from "../src/components/CsvColumnPicker";
import { handTimes } from "../src/csv-hand-times";
import { dayClocks } from "../src/csv-day-clocks";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { guessCsvRoles } from "../src/csv-column-guess";
import { personFurtherOn } from "../src/csv-guess-rows";
import { GrowingCsvWriter, flattenRecord } from "../src/json-table";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const file = (name: string, lines: readonly string[]) => new File([`${lines.join("\n")}\n`], name, { type: "text/csv" });

describe("a table that has nothing to do with the events", () => {
  const events = file("a_events.csv", ["ticket_id,status,changed_at,customer_id", ...Array.from({ length: 60 }, (_, index) => ["opened", "solved", "closed"].map((step, at) => `T${1000 + index},${step},${clock(START + (index * 5 + at) * HOUR)},C${index % 12}`)).flat()]);
  const customers = file("customers.csv", ["customer_id,segment", ...Array.from({ length: 12 }, (_, index) => `C${index},${["Shop", "Agency"][index % 2]}`)]);
  const holidays = file("holidays.csv", ["date,name", "2026-01-01,New Year", "2026-04-06,Easter Monday", "2026-12-25,Christmas"]);
  const rates = file("fx_rates.csv", ["date,currency,rate", ...Array.from({ length: 40 }, (_, index) => `2026-01-${String(1 + (index >> 1)).padStart(2, "0")},${["USD", "CHF"][index % 2]},1.0${index}`)]);
  it("is left out and said so first, and the log opens", async () => {
    const log = await combinedLogFile([events, customers, holidays, rates]), lines = (await log.text()).trim().split("\n"), note = combinedNotice(combinedLogOf(log)!);
    expect(lines[0]).toBe("ticket_id,status,changed_at,customer_id,segment");
    expect(lines).toHaveLength(181);
    expect(note).toMatch(/^This log's events come from a_events\.csv \(180 rows\)\. (?:holidays\.csv|fx_rates\.csv) was left out: it /);
    expect(note).toMatch(/holidays\.csv was left out: it .*fx_rates\.csv|fx_rates\.csv was left out: it .*holidays\.csv/);
    expect(note).toContain("Added to each event the columns of customers.csv (“segment”)");
  });
  it("leaves the events as they are where nothing else is with them", async () => {
    const log = await combinedLogFile([events, holidays]);
    expect(await log.text()).toBe(await events.text());
    expect(combinedNotice(combinedLogOf(log)!)).toContain("holidays.csv was left out: it shares no ids with a_events.csv");
  });
  it("is told of where it is a log as well: which of the two is meant only the reader knows", async () => {
    const other = file("door_log.csv", ["badge,door,event,time,direction,alarm,battery", ...Array.from({ length: 80 }, (_, index) => `B-${index >> 1},North,${["in", "out"][index % 2]},${clock(START + index * HOUR)},x,none,9${index % 10}`)]);
    const wide = file("a_events.csv", (await events.text()).trim().split("\n").map((line, index) => `${line},${index ? "high,web,EUR,2" : "priority,channel,currency,level"}`));
    await expect(combinedLogFile([wide, other])).rejects.toThrow(/could not be added to/);
  });
});

describe("who did a step, where only some steps have a person", () => {
  const names = ["member_id", "event_name", "event_time", "staff", "plan"];
  const rows = Array.from({ length: 1200 }, (_, index) => [`M${index >> 2}`, ["signed_up", "payment_ok", "first_visit", "cancel_answered"][index % 4], clock(START + index * HOUR), index > 400 && index % 4 === 3 ? ["nora", "sam", "theo"][index % 3] : "", ["Flex", "Annual"][(index >> 2) % 2]]);
  const table = file("membership_events.csv", [names.join(","), ...rows.map((row) => row.join(","))]);
  it("is found further on in the file", async () => {
    expect(guessCsvRoles(names, rows.slice(0, 200)).resourceColumn).toBeUndefined();
    expect(await personFurtherOn(table, names, rows.slice(0, 200), ",", ["member_id", "event_name", "event_time", undefined])).toBe("staff");
  });
  it("is nobody where the column stays empty or says something else", async () => {
    const as = (value: (index: number) => string) => rows.map((row, index) => [...row.slice(0, 3), index > 400 ? value(index) : "", row[4]]);
    for (const other of [as(() => ""), as((index) => String(index)), as(() => "nora"), as((index) => clock(START + (index % 5) * HOUR))])
      expect(await personFurtherOn(file("m.csv", [names.join(","), ...other.map((row) => row.join(","))]), names, other.slice(0, 200), ",", [])).toBeUndefined();
  });
  it("is a law firm's timekeeper", () => {
    const matters = ["Matter Number", "Client", "Work Date", "Timekeeper", "Task Code", "Hours"];
    const entries = Array.from({ length: 120 }, (_, index) => [`M-${1000 + (index >> 2)}`, "Harbor Trust", `0${1 + index % 9}/12/2026`, ["R. Stone", "M. Vega", "S. Lin"][index % 3], ["L110", "L120", "L210", "L160"][index % 4], "1.5"]);
    expect(guessCsvRoles(matters, entries).resourceColumn).toBe("Timekeeper");
  });
});

describe("a record that the first of a JSON list lack", () => {
  const written = async (records: ReadonlyArray<Record<string, unknown>>) => { const writer = new GrowingCsvWriter(); for (const record of records) writer.record(flattenRecord(record as never)); return (await writer.file("x.csv")).text(); };
  it("makes no empty column beside its fields", async () => {
    expect(await written([{ voided: null, id: 1, owner: null, by: null }, { voided: null, id: 2, note: "a, \"b\"\nc", owner: null, by: null }, { voided: { reason: "terms" }, id: 3, owner: { login: "ana" }, by: null }]))
      .toBe("id,by,note,voided.reason,owner.login\n1,,,,\n2,,\"a, \"\"b\"\"\nc\",,\n3,,,terms,ana\n");
  });
  it("leaves the last column of a row out as well", async () => {
    expect(await written([{ id: 1, a: null, b: null }, { id: 2, a: { x: 1 }, b: { y: 2 } }])).toBe("id,a.x,b.y\n1,,\n2,1,2\n");
    expect(await written([{ id: 1, a: null }, { id: 2, a: "said" }, { id: 3, a: { x: 1 } }])).toBe("id,a,a.x\n1,,\n2,said,\n3,,1\n");
  });
});

const put = async (files: readonly File[]) => {
  const log = await combinedLogFile(files), [head, ...rows] = (await log.text()).trim().split("\n"), names = head.split(/[,;]/);
  return { names, rows: rows.map((row) => Object.fromEntries((row.match(/("[^"]*"|[^,;"]*)(?:[,;]|$)/g) ?? []).map((cell, at) => [names[at], cell.replace(/[,;]$/, "").replace(/^"|"$/g, "")]))), note: combinedNotice(combinedLogOf(log)!) };
};
const some = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));

describe("a shop's tables", () => {
  const orders = (paid: (index: number) => string) => file("orders.csv", ["id,customer_id,created_at,paid_at,channel", ...some(60, (index) => `${1000 + index},${index % 9},${clock(START + index * 30 * HOUR)},${paid(index)},${["web", "app"][index % 2]}`)]);
  const later = orders((index) => clock(START + (index * 30 + 2) * HOUR));
  const items = file("order_items.csv", ["id,order_id,product_id,quantity", ...some(120, (index) => `${index + 1},${1000 + (index >> 1)},${1 + (index * 7) % 20},${1 + index % 3}`)]);
  const products = file("products.csv", ["id,sku,category,created_at", ...some(20, (index) => `${index + 1},P-${index},${["Shoes", "Bags", "Hats"][index % 3]},2025-01-${String(index + 1).padStart(2, "0")} 00:00:00`)]);
  const shipments = file("shipments.csv", ["id,order_id,carrier,shipped_at", ...some(60, (index) => `${index + 1},${1000 + index},DHL,${clock(START + (index * 30 + 40) * HOUR)}`)]);
  it("tell when an order was created, though most are paid that day", async () => {
    const log = await put([later, shipments]);
    expect(log.rows.slice(0, 3).map((row) => row.Activity)).toEqual(["Order created", "Order paid", "Shipment"]);
  });
  it("say it once where the row was only written down then", async () => {
    const log = await put([file("orders.csv", ["id,order_date,created_at,channel", ...some(60, (index) => `${1000 + index},${clock(START + index * 30 * HOUR)},${clock(START + (index * 30 + 2) * HOUR)},web`)]), shipments]);
    expect([...new Set(log.rows.map((row) => row.Activity))]).toEqual(["Order", "Shipment"]);
  });
  it("say what each of an order's articles is", async () => {
    const { names, rows, note } = await put([later, items, products, shipments]);
    expect(names).not.toContain("created_at");
    expect(rows.every((row) => row["Product category"])).toBe(true);
    expect(rows[0]["Product category"]).toBe("Shoes, Bags");
    expect(note).toContain("order_items.csv (120), each with what products.csv says of it, are put together for each “order_id”");
    expect(note).not.toMatch(/Not used|left out/);
  });
});

describe("people told by number", () => {
  const people = ["Ana Ruiz", "Ben Ode", "Cleo Tan", "Dirk Maas", "Eva Lund", "Ana Ruiz", "Finn Holm", "Gus Kern"];
  const users = file("users.csv", ["id,name,role,created_at", ...people.map((name, index) => `${index + 1},${name},${index < 3 ? "agent" : "end-user"},2024-01-0${index + 1} 00:00:00`)]);
  const tickets = file("tickets.csv", ["id,requester_id,assignee_id,priority,created_at,solved_at", ...some(50, (index) => `${index + 1},${4 + index % 5},${1 + index % 3},${["low", "high"][index % 2]},${clock(START + index * 9 * HOUR)},${clock(START + (index * 9 + 70) * HOUR)}`)]);
  const comments = file("comments.csv", ["id,ticket_id,author_id,created_at,body", ...some(150, (index) => `${index + 1},${1 + Math.floor(index / 3)},${index % 3 ? 1 + Math.floor(index / 3) % 3 : 4 + Math.floor(index / 3) % 5},${clock(START + (Math.floor(index / 3) * 9 + 5 + index % 3 * 20) * HOUR)},Thanks`)]);
  it("have their names in the steps of a helpdesk's tables, two of one name told apart", async () => {
    const { names, rows, note } = await put([tickets, comments, users]);
    expect(names).toContain("Resource");
    const said = rows.filter((row) => row.Activity === "Comment created").map((row) => row.Resource);
    expect(said.slice(0, 3)).toEqual(["Dirk Maas", "Ana Ruiz (1)", "Ana Ruiz (1)"]);
    expect(new Set(said).size).toBe(8);
    expect(rows.find((row) => row.Resource === "Ana Ruiz (6)")!.role).toBe("end-user");
    expect(note).toMatch(/The numbers in .*“author_id”.* are read as the names in users\.csv\./);
  });
  it("have them beside the numbers of an event log", async () => {
    const events = file("ticket_events.csv", ["ticket_id,event,time,author_id,approved_by,amount", ...some(120, (index) => `T${index >> 2},${["opened", "read", "answered", "closed"][index % 4]},${clock(START + index * HOUR)},${1 + index % 5},${index % 4 === 3 ? 1 + index % 8 : ""},${index % 8}`)]);
    const { names, rows, note } = await put([events, users]);
    expect(names).toEqual(["ticket_id", "event", "time", "author_id", "approved_by", "amount", "author", "role", "approved_by name"]);
    expect(rows[1]).toMatchObject({ author_id: "2", author: "Ben Ode", "approved_by name": "" });
    expect(rows[3]["approved_by name"]).toBe("Dirk Maas");
    expect(note).toContain("users.csv (“author”, “role”) by “author_id” (“id” there)");
    expect(ownColumnRoles(names, rows.map((row) => names.map((name) => row[name])), 6).resourceColumn).toBe("author");
  });
  it("are described where they did the steps, and named where the case says who opened it", async () => {
    const history = file("incident_history.csv", ["number,state,changed_at,changed_by", ...some(120, (index) => `INC${index >> 2},${["New", "Assigned", "Resolved", "Closed"][index % 4]},${clock(START + index * HOUR)},${index % 4 ? 1 + (index >> 2) % 3 : 4 + (index >> 2) % 5}`)]);
    const incidents = file("incidents.csv", ["number,opened_by,priority", ...some(30, (index) => `INC${index},${4 + index % 5},P${1 + index % 3}`)]);
    const { names, rows } = await put([incidents, history, users]);
    expect(names).toEqual(["number", "state", "changed_at", "changed_by", "opened_by", "priority", "changed_by name", "role", "opened_by name"]);
    expect(rows[1]).toMatchObject({ "changed_by name": "Ana Ruiz (1)", role: "agent", "opened_by name": "Dirk Maas" });
    expect(ownColumnRoles(names, rows.map((row) => names.map((name) => row[name])), 4).resourceColumn).toBe("changed_by name");
  });
});

describe("the files of two sites and a list of their customers", () => {
  const site = (name: string, letter: string) => file(name, ["order;step;time;customer", ...some(90, (index) => `${letter}${Math.floor(index / 3)};${["received", "repaired", "collected"][index % 3]};${clock(START + index * HOUR)};C${index % 12}`)]);
  const customers = file("customers.csv", ["customer;segment", ...some(12, (index) => `C${index};${["Shop", "Private"][index % 2]}`)]);
  it("say where each row is from, as they do without the list", async () => {
    const alone = await put([site("repairs_graz.csv", "G"), site("repairs_linz.csv", "L")]), { names, rows, note } = await put([site("repairs_graz.csv", "G"), site("repairs_linz.csv", "L"), customers]);
    expect(names).toEqual([...alone.names, "segment"]);
    expect(rows).toHaveLength(180);
    expect([rows[0], rows[179]].map((row) => [row[names[4]], row.segment])).toEqual([["Graz", "Shop"], ["Linz", "Private"]]);
    expect(note).toContain("customers.csv (“segment”) by “customer”");
  });
});

describe("a time of day as Nordic offices write it", () => {
  const rows = some(60, (index) => [`P${index >> 2}`, ["Mottagen", "Granskad", "Beslut", "Avslutad"][index % 4], "2026-03-0" + (1 + index % 7), `${String(6 + index % 14).padStart(2, "0")}.${String((index * 7) % 60).padStart(2, "0")}`]);
  for (const name of ["Klockslag", "Klokkeslæt", "Klokkeslett", "Tid", "Kl."]) it(`is one under “${name}”`, () => {
    const found = handTimes(["Ärendenr", "Händelse", "Datum", name], rows);
    expect(found?.clocks).toEqual([3]);
    expect(splitDateTimeColumns(["Ärendenr", "Händelse", "Datum", name], rows.map((row) => [...row.slice(0, 3), row[3].replace(".", ":")]))).toMatchObject({ date: "Datum", time: name });
  });
  it("is an amount under another name", () => expect(handTimes(["Ärendenr", "Händelse", "Datum", "Belopp"], rows)).toBeNull());
});

describe("a colleague's number", () => {
  const rows = (first: number) => some(60, (index) => ["2026-03-05", String(first + (index * 7) % 24)]);
  for (const name of ["assigned_to", "Assigned To", "transferred_from", "sold_to", "reports_to", "agent_in"]) it(`is no time of day under “${name}”`, () => expect(dayClocks(["day", name], rows(101))).toBeNull());
  for (const name of ["time_in", "Clock In", "from", "to", "Dep Time", "Arrival", "Begin"]) it(`is one under “${name}”`, () => expect(dayClocks(["day", name], rows(1410))?.clocks).toEqual([1]));
});

describe("the one step that says how long it took", () => {
  const names = ["Doors open", "Boarding", "Pushback"];
  const said = (timed: readonly number[]) => {
    const traces = some(60, (index) => {
      let at = START + index * 7 * HOUR;
      return { case_id: `F${index}`, attributes: {}, events: [0, 1, 2].flatMap((activity) => {
        const start = at += (0.3 + (index * 7 % 5) / 10) * HOUR, end = timed.includes(activity) ? at += (0.4 + (index * 3 % 7) / 20) * HOUR : start;
        return [...(timed.includes(activity) ? [["start", start] as const] : []), ["complete", end] as const].map(([lifecycle, time]) => ({ activity, resource: null, lifecycle, attributes: {}, timestamp: new Date(time).toISOString() }));
      }) };
    });
    const data = { dataset: "turnaround.csv", trace_count: 60, event_count: 180, edges: [], traces, variants: [{ activities: [0, 1, 2], count: 60 }],
      activities: names.map((name, step) => ({ name, count: 60, start_count: step ? 0 : 60, end_count: step === 2 ? 60 : 0, rework_cases: 0 })) };
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text)).join("\n");
  };
  it("is not said to take all of the work", () => {
    expect(said([1])).toMatch(/“Boarding” takes typically .* each time\. No other step says how long it takes\./);
    expect(said([1])).not.toContain("the most work");
  });
  it("is where others say so, too", () => expect(said([1, 2])).not.toContain("No other step"));
});
