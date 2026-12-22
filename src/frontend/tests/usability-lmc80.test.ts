import { describe, expect, it } from "vitest";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { guessCsvRoles } from "../src/csv-column-guess";
import { milestoneColumns } from "../src/csv-milestones";
import { fileOldestFirst, listsNewestFirst, newestFirstText } from "../src/csv-newest-first";
import { hl7Note, hl7NoteText, hl7Time, isHl7Head } from "../src/hl7-log";
import { jsonPickFile, jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { exportBaseName } from "../src/log-csv";
import { openableLogFile, shownLogName } from "../src/opened-log-file";
import { programLogBy, programLogNote, programLogNoteText } from "../src/program-log";
import type { Trace } from "../src/types";
import { wrongColumn } from "../src/wrong-columns";

const file = (name: string, text: string) => new File([text], name, { lastModified: Date.UTC(2025, 5, 1) });
const json = (name: string, value: unknown) => file(name, JSON.stringify(value));
const table = async (opened: File) => (await opened.text()).trim().split("\n");
const opened = async (name: string, value: unknown) => { const log = await openableLogFile(json(name, value)); return { log, rows: await table(log), text: jsonTableNoteText(jsonTableNote(log)!) }; };
const two = (n: number) => String(n).padStart(2, "0");

describe("JSON of well-known systems (LM-C80)", () => {
  it("reads the statuses of Jira's issues", async () => {
    const issue = (n: number) => ({ key: `SHOP-${n}`, fields: { summary: `Fix ${n}`, created: "2025-03-03T08:00:00.000+0100", reporter: { displayName: "Anna" }, issuetype: { name: "Bug" }, status: { name: "Done" }, priority: { name: "High" }, assignee: null },
      changelog: { total: n === 1 ? 3 : 2, histories: [
        { created: "2025-03-05T08:00:00.000+0100", author: { displayName: "Bert" }, items: [{ field: "status", fromString: "In Progress", toString: "Done" }] },
        { created: "2025-03-04T08:00:00.000+0100", author: { displayName: "Bert" }, items: [{ field: "assignee", fromString: null, toString: "Bert" }, { field: "status", fromString: "To Do", toString: "In Progress" }] }] } });
    const { rows, text } = await opened("search.json", { startAt: 0, issues: [issue(1), issue(2)] });
    expect(rows[0]).toBe("case_id,activity,timestamp,resource,summary,type,priority,from");
    expect(rows.filter((row) => row.startsWith("SHOP-1,")).map((row) => row.split(",")[1])).toEqual(["Created", "In Progress", "Done"]);
    expect(rows).toHaveLength(7);
    expect(text).toContain("a case is an issue (2 of them)");
    expect(text).toContain("2 changes of other fields (assignee) are left out.");
    expect(text).toContain("1 issue has more history than the file holds");
  });

  it("reads what was done with each card of a Trello board, the latest action first in the file", async () => {
    const action = (type: string, date: string, data: object) => ({ id: date, idMemberCreator: "m1", type, date, data: { board: { id: "b" }, ...data }, memberCreator: { id: "m1", fullName: "Anna Berg", username: "anna" } });
    const card = { id: "c1", name: "Shop window", idShort: 7 };
    const { log, rows, text } = await opened("board.json", { name: "Website", cards: [{ id: "c1", name: "Shop window", idList: "l2", labels: [{ name: "urgent" }], idMembers: ["m1"] }], lists: [{ id: "l1", name: "To do" }, { id: "l2", name: "Done" }], members: [{ id: "m1", fullName: "Anna Berg" }],
      actions: [action("updateCard", "2025-03-05T10:00:00.000Z", { card: { ...card, closed: true }, old: { closed: false } }), action("updateCard", "2025-03-05T09:00:00.000Z", { card, old: { idList: "l1" }, listBefore: { id: "l1", name: "To do" }, listAfter: { id: "l2", name: "Done" } }),
        action("updateCard", "2025-03-04T09:30:00.000Z", { card: { ...card, pos: 12 }, old: { pos: 1 } }), action("commentCard", "2025-03-04T09:00:00.000Z", { card, text: "Looks good" }), action("createCard", "2025-03-03T09:00:00.000Z", { card, list: { id: "l1", name: "To do" } }), action("updateBoard", "2025-03-01T09:00:00.000Z", {})] });
    expect(rows.slice(1).map((row) => row.split(",").slice(0, 2).join(": "))).toEqual(["Shop window: Card created", "Shop window: Commented", "Shop window: Moved to Done", "Shop window: Archived"]);
    expect(text).toBe("Read as the Trello board “Website”: a case is a card (1 of them), a step what was done with it.");
    // The records as they stand are one click away.
    const plain = await openableLogFile(jsonPickFile(jsonTableNote(log)!.source, jsonTableNote(log)!.feed!.plain!));
    expect((await table(plain))[0]).toContain("idMemberCreator");
    expect(jsonTableNote(plain)?.feed).toBeUndefined();
  });

  it("puts the charges, refunds and disputes of a payment together in Stripe's events", async () => {
    const event = (type: string, created: number, object: object) => ({ id: `evt_${created}${type}`, object: "event", type, created, data: { object } });
    const { rows } = await opened("events.json", { object: "list", data: [
      event("charge.dispute.created", 1741000100, { id: "dp_1", object: "dispute", charge: "ch_1", amount: 1250, currency: "eur" }),
      event("charge.succeeded", 1741000000, { id: "ch_1", object: "charge", payment_intent: "pi_1", amount: 1250, currency: "eur" }),
      event("payment_intent.created", 1741000000, { id: "pi_1", object: "payment_intent", amount: 1250, currency: "eur" }),
      event("invoice.paid", 1740000000, { id: "in_1", object: "invoice", amount_due: 900, currency: "jpy", customer: "cus_1" })] });
    // Of one second, the lower one in a list with the latest first is the earlier.
    expect(rows.slice(1).map((row) => row.split(",").slice(0, 5).join(","))).toEqual(["in_1,invoice.paid,2025-02-19T21:20:00.000Z,900,JPY", "pi_1,payment_intent.created,2025-03-03T11:06:40.000Z,12.5,EUR", "pi_1,charge.succeeded,2025-03-03T11:06:40.000Z,12.5,EUR", "pi_1,charge.dispute.created,2025-03-03T11:08:20.000Z,12.5,EUR"]);
  });

  it("reads a cluster's events, a helpdesk's audits and traces", async () => {
    const pod = (reason: string, at: string) => ({ kind: "Event", reason, involvedObject: { kind: "Pod", name: "shop-1", namespace: "prod" }, lastTimestamp: at, metadata: { name: `shop-1.${reason}` }, source: { component: "kubelet" }, count: 1 });
    expect((await opened("k8s.json", { kind: "List", items: [pod("Scheduled", "2025-03-03T08:00:00Z"), pod("Pulled", "2025-03-03T08:00:01Z")] })).rows[1]).toBe("shop-1,Scheduled,2025-03-03T08:00:00Z,kubelet,Pod,prod,1");
    const zendesk = await opened("audits.json", { audits: [{ ticket_id: 7, created_at: "2025-03-03T08:00:00Z", author_id: 1, events: [{ type: "Comment", author_id: 2, body: "Help", public: true }, { type: "Create", field_name: "status", value: "new" }] }, { ticket_id: 7, created_at: "2025-03-03T09:00:00Z", author_id: 3, events: [{ type: "Change", field_name: "status", value: "solved" }, { type: "Change", field_name: "priority", value: "low" }] }], users: [{ id: 3, name: "Bert" }] });
    expect(zendesk.rows.slice(1)).toEqual(["7,Comment,2025-03-03T08:00:00Z,2,Help", "7,New,2025-03-03T08:00:00Z,1,", "7,Solved,2025-03-03T09:00:00Z,Bert,"]);
    expect(zendesk.text).toContain("1 change of other fields (priority) is left out.");
    const span = (name: string, start: string, end: string) => ({ traceId: "ab", spanId: name, name, startTimeUnixNano: start, endTimeUnixNano: end, attributes: [{ key: "http.status_code", value: { intValue: "200" } }], status: { code: 2 } });
    const document = { resourceSpans: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "stock" } }] }, scopeSpans: [{ spans: [span("reserve", "1740988800000001000", "1740988800047000000")] }] }] };
    const expected = ["case_id,activity,timestamp,start_timestamp,resource,failed,http.status_code,span", "ab,reserve,2025-03-03T08:00:00.047000Z,2025-03-03T08:00:00.000001Z,stock,yes,200,reserve"];
    expect((await opened("otel.json", document)).rows).toEqual(expected);
    // The collector's file exporter writes a document a line.
    expect(await table(await openableLogFile(file("otel.jsonl", `${JSON.stringify(document)}\n`)))).toEqual(expected);
    expect((await opened("zipkin.json", [{ traceId: "ab", id: "1", name: "get", timestamp: 1740988800000000, duration: 1500, localEndpoint: { serviceName: "shop" } }])).rows[1]).toBe("ab,get,2025-03-03T08:00:00.001500Z,2025-03-03T08:00:00.000000Z,shop,1");
  });

  it("leaves other lists of records as they were", async () => {
    const log = await openableLogFile(json("events.json", { events: [{ id: 1, step: "A", at: "2025-01-01" }, { id: 1, step: "B", at: "2025-01-02" }] }));
    expect((await table(log))[0]).toBe("id,step,at");
    expect(jsonTableNote(log)?.feed).toBeUndefined();
  });
});

describe("tables with the latest row on top (LM-C80)", () => {
  const names = ["order", "step", "time"], columns = { id: "order", step: "step", time: "time" };
  /** Orders whose first two steps fall in one minute, written from the last row to the first. */
  const rows = Array.from({ length: 12 }, (_, n) => [[`${n}`, "Ordered", `2025-03-${two(n + 1)} 08:00`], [`${n}`, "Paid", `2025-03-${two(n + 1)} 08:00`], [`${n}`, "Sent", `2025-03-${two(n + 1)} 12:00`]]).flat();
  it("are turned over, so steps of one minute keep their order", async () => {
    const turned = [...rows].reverse(), text = (list: string[][]) => [names, ...list].map((row) => row.join(",")).join("\n") + "\n";
    expect(listsNewestFirst(names, turned, columns)).toBe(true);
    const oldest = await fileOldestFirst(file("orders.csv", text(turned)), ",", columns);
    expect(await oldest!.text()).toBe(text(rows));
    expect(newestFirstText(oldest!)).toContain("lists the latest rows first");
    expect(await fileOldestFirst(file("orders.csv", text(rows)), ",", columns)).toBeNull();
  });
  it("stay where other cases show that rows of one time are in order already, or none share a time", () => {
    // A spreadsheet sorted by date, latest first, leaves rows of one time as they were.
    const sorted = Array.from({ length: 12 }, (_, n) => n).reverse().flatMap((n) => n % 3 ? [[`${n}`, "Sent", `2025-03-${two(n + 1)} 12:00`], [`${n}`, "Ordered", `2025-03-${two(n + 1)} 08:00`], [`${n}`, "Paid", `2025-03-${two(n + 1)} 08:00`]]
      : [[`${n}`, "Paid", `2025-03-${two(n + 1)} 09:00`], [`${n}`, "Ordered", `2025-03-${two(n + 1)} 08:00`]]);
    expect(listsNewestFirst(names, sorted, columns)).toBe(false);
    expect(listsNewestFirst(names, [...rows].reverse().filter((row) => row[1] !== "Paid"), columns)).toBe(false);
  });
});

describe("lines that name only their request (LM-C80)", () => {
  const request = (order: number, call: number, steps: string[]) => steps.map((step, index) => `2025-03-${two(order + 1)} ${two(8 + call)}:00:0${index},000 INFO  [req-${"abcdef"[order % 6]}${order}${call}e4c9] Shop - ${step.replace("{o}", `ORD-${1000 + order}`)}`);
  const lines = Array.from({ length: 10 }, (_, order) => [...request(order, 0, ["Checking stock", "Order {o} created"]), ...request(order, 1, ["Payment received", "Payment for order {o} booked", "Mail queued"])]).flat();
  const log = file("shop.log", [...lines, "2025-03-20 08:00:00,000 INFO  [req-beef12ab] Shop - Health check passed"].join("\n"));
  it("go to the order the request is about", async () => {
    const opened = await openableLogFile(log), rows = await table(opened);
    expect(rows.filter((row) => row.startsWith("ORD-1000,")).map((row) => row.split(",")[1])).toEqual(["Checking stock", "Order created", "Payment received", "Payment booked", "Mail queued"]);
    expect(rows).toHaveLength(1 + 50);
    expect(programLogNoteText(programLogNote(opened)!)).toContain("a case is all lines with the same “order” (10 of them), and a step is what a line says without its numbers and ids. Lines that name only a “REQ-…” are put with the “order” it is about. Left out: 1 line without “order”.");
    // Each request as a case of its own is one click away, also those whose id begins with letters only.
    const requests = programLogNote(await openableLogFile(programLogBy(log, "REQ")))!;
    expect([requests.cases, requests.without]).toEqual([21, 0]);
  });
  it("stay out where a request is about several orders", async () => {
    const batch = [...lines, "2025-03-21 08:00:00,000 INFO  [req-c0c0c0c0] Shop - Checking order ORD-1000", "2025-03-21 08:00:01,000 INFO  [req-c0c0c0c0] Shop - Checking order ORD-1001", "2025-03-21 08:00:02,000 INFO  [req-c0c0c0c0] Shop - Batch done"];
    const rows = await table(await openableLogFile(file("shop.log", batch.join("\n"))));
    expect(rows.some((row) => row.includes("Batch done"))).toBe(false);
  });
  it("are linked by Spring's trace ids", async () => {
    const spring = lines.map((line) => line.replace(/\[req-(\w+)\]/, (_, id: string) => `[shop,${id.padEnd(16, "0")},${id.padEnd(16, "1")}]`));
    const note = programLogNote(await openableLogFile(file("app.log", spring.join("\n"))))!;
    expect([note.by, note.through, note.cases, note.without]).toEqual(["order", ["trace"], 10, 0]);
  });
});

describe("a hospital's HL7 messages (LM-C80)", () => {
  const message = (type: string, at: string, ...segments: string[]) => [`MSH|^~\\&|ADT|HOSP|LAB|HOSP|${at}||${type}|M${at}|P|2.5`, `EVN|${type.split("^")[1]}|${at}|||berg^Berg^Anna`, "PID|1||4711^^^HOSP^MR||DOE^JOHN||19700101|M", `PV1|1|I|WARD1^101^A||||77^Klein^Eva|||SUR|||||||||V9`, ...segments].join("\r") + "\r";
  const visit = message("ADT^A01^ADT_A01", "20250303081530") + message("ORM^O01", "20250303090000", "ORC|NW|O1", "OBR|1|O1||CBC^Blood count") + message("ORU^R01", "20250303110000+0100", "OBR|1|O1||CBC^Blood count|||||||||||||||||||||F", "OBR|2|O1||CRP^C-reactive protein|||||||||||||||||||||F") + message("ADT^A03", "20250305100000");
  it("open as visits, without the patients' names", async () => {
    const opened = await openableLogFile(file("adt.hl7", visit)), rows = await table(opened);
    expect(rows.slice(1).map((row) => row.split(",").slice(0, 3))).toEqual([["V9", "Admission", "2025-03-03T08:15:30"], ["V9", "Order: Blood count", "2025-03-03T09:00:00"], ["V9", "Result: Blood count", "2025-03-03T11:00:00+01:00"], ["V9", "Result: C-reactive protein", "2025-03-03T11:00:00+01:00"], ["V9", "Discharge", "2025-03-05T10:00:00"]]);
    expect(rows[1]).toContain("Anna Berg,WARD1,101,inpatient,SUR,Eva Klein,4711");
    expect(rows.join()).not.toMatch(/DOE|JOHN|1970/);
    expect(hl7NoteText(hl7Note(opened)!)).toBe("Read as HL7 messages: each of the 4 messages is an event, or several where it is about several tests (5 events in all), and a case is a visit (1 of them). Patients' names, birth dates and addresses are left out.");
    expect(shownLogName(opened.name)).toBe("adt.hl7");
    expect(exportBaseName(opened.name, false)).toBe("adt");
  });
  it("open together where each is a file of its own, and under other names", async () => {
    const files = visit.split(/(?=MSH)/).map((text, index) => file(`msg${index + 1}.hl7`, text)), joined = await combinedLogFile(files);
    expect((await table(joined)).length).toBe(6);
    expect(combinedNotice(combinedLogOf(joined)!)).toContain("4 files of messages");
    expect(hl7Note(await openableLogFile(file("adt.txt", `\u000b${visit.replace(/\r/g, "\r\n")}`)))?.messages).toBe(4);
    await expect(openableLogFile(file("other.hl7", "hello"))).rejects.toThrow("holds no HL7 version 2 messages");
  });
  it("reads their times", () => {
    expect(["20250303", "202503030815", "20250303081530.1234-0500", "2025", ""].map(hl7Time)).toEqual(["2025-03-03", "2025-03-03T08:15:00", "2025-03-03T08:15:30.1234-05:00", "", ""]);
    expect(isHl7Head("BHS|^~\\&|x\rMSH|^~\\&|x")).toBe(true);
    expect(isHl7Head("MSH|a|b")).toBe(false);
  });
});

describe("a log read by the wrong columns (LM-C80)", () => {
  const trace = (id: string, events: { activity: number; attributes: Record<string, string> }[]) => ({ case_id: id, events: events.map((event) => ({ ...event, timestamp: "2025-01-01T00:00:00" })) }) as unknown as Trace;
  it("says so when every case has one event, and which column holds the cases", () => {
    const single = Array.from({ length: 60 }, (_, n) => trace(`req${n}`, [{ activity: n % 3, attributes: { order_id: `O${Math.floor(n / 3)}`, amount: `${n % 7}.5`, region: "North" } }]));
    expect(wrongColumn(single, 3)).toEqual({ role: "case", better: ["order_id"] });
    const right = Array.from({ length: 20 }, (_, n) => trace(`O${n}`, [0, 1, 2].map((activity) => ({ activity, attributes: { request: `r${n}${activity}` } }))));
    expect(wrongColumn(right, 3)).toBeNull();
  });
  it("offers an access key, not the person it belongs to", () => {
    const calls = Array.from({ length: 60 }, (_, n) => trace(`req${n}`, [{ activity: n % 3, attributes: { "userIdentity.accessKeyId": `KEY${Math.floor(n / 3)}`, "userIdentity.userName": `user${Math.floor(n / 4)}` } }]));
    expect(wrongColumn(calls, 3)).toEqual({ role: "case", better: ["userIdentity.accessKeyId"] });
  });
  it("and when nearly every event is a step of its own", () => {
    const texts = Array.from({ length: 30 }, (_, n) => trace(`O${n}`, [0, 1, 2].map((step) => ({ activity: n * 3 + step, attributes: { status: ["Open", "Checked", "Done"][step], region: "North", user: ["Anna", "Bert"][step % 2] } }))));
    expect(wrongColumn(texts, 90)).toEqual({ role: "step", better: ["status"] });
  });
  it("does not guess a text that is another one on every row, and reads names written together", () => {
    const names = ["card", "listBefore", "listAfter", "when"], rows = Array.from({ length: 30 }, (_, n) => [`c${Math.floor(n / 3)}`, ["Backlog list", "Doing", "Review"][n % 3], ["Doing", "Review", "Done"][n % 3], `2025-01-${two(n + 1)}`]);
    expect(guessCsvRoles(names, rows).activityColumn).toBe("listAfter");
    const pods = Array.from({ length: 30 }, (_, n) => [`pod-${Math.floor(n / 3)}`, `event-name-${n}-long`, ["Pulled", "Started", "Killed"][n % 3], `2025-01-${two(n + 1)}`]);
    expect(guessCsvRoles(["pod_id", "object name", "reason", "when"], pods).activityColumn).toBe("reason");
  });
  it("goes by the titles where a table of dates has no id (Notion)", () => {
    const names = ["Name", "Status", "Assignee", "Created time", "Date finished"];
    const rows = (title: (n: number) => string) => Array.from({ length: 30 }, (_, n) => [title(n), ["Done", "In progress"][n % 2], ["Anna", "Bert"][n % 2], `March ${two(n % 9 + 1)}, 2025 09:46 AM`, `March ${two(n % 9 + 12)}, 2025`]);
    expect(milestoneColumns(names, rows((n) => `Order desk ${n}`))?.caseColumn).toBe("Name");
    expect(milestoneColumns(names, rows((n) => `Order desk ${n % 4}`))).toBeNull();
  });
});
