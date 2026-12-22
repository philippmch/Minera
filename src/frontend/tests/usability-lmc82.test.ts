import { describe, expect, it } from "vitest";
import { withoutPreamble } from "../src/csv-preamble";
import { fileWithNumberedSteps, numberedSteps, numberedStepsText } from "../src/csv-numbered-steps";
import { shortenedIds, shortenedIdsText } from "../src/csv-short-ids";
import { unwrappedRow } from "../src/csv-wrapped-rows";
import { combinedLogFile } from "../src/combined-log";
import { jsonTableNote, jsonTableNoteText } from "../src/json-table";
import { jsonFeed } from "../src/json-feeds";
import { openableLogFile, openedFileRoute, shownLogName } from "../src/opened-log-file";
import { isKnownXml, xmlDocumentSlices, xmlRoot } from "../src/xml-records";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { wholly } from "../src/slices";
import { exportBaseName } from "../src/log-csv";

const file = (name: string, text: string) => new File([text], name);
const opened = async (name: string, text: string) => { const table = await openableLogFile(file(name, text)); return { table, lines: (await table.text()).trim().split("\n") }; };
import { fileInRowOrder, hasNoTimes, positionColumn, rowOrderText } from "../src/csv-row-order";
import { caseEndings } from "../src/open-cases";
import { weekStart } from "../src/loose-times";
import type { Trace } from "../src/types";

describe("LM-C82: plain XML exports", () => {
  const order = (id: number, steps: string[]) => `<o:Order id="${id}"><o:Customer>Cole &amp; Co</o:Customer><o:History>${steps.map((step, at) => `<o:Entry><o:Status code="${at}">${step}</o:Status><o:At>2025-01-0${at + 1}T08:00:00</o:At></o:Entry>`).join("")}</o:History></o:Order>`;

  it("reads each order's history with the order's fields, also of an order with one entry", async () => {
    const { table, lines } = await opened("orders.xml", `<?xml version="1.0"?>\n<!-- made > by -->\n<o:Orders xmlns:o="urn:x">${order(1, ["New", "Paid"])}${order(2, ["New"])}${order(3, ["New", "Paid", "Sent"])}</o:Orders>`);
    expect(lines[0]).toBe("id,Customer,Status,Status code,At");
    expect(lines).toHaveLength(7);
    expect(lines[3]).toBe("2,Cole & Co,New,0,2025-01-01T08:00:00");
    expect(jsonTableNoteText(jsonTableNote(table)!)).toContain("6 events nested under “History” in the 3 records under “Order” of orders.xml");
    expect(shownLogName(table.name)).toBe("orders.xml");
  });

  it("reads rows of attributes without an element around them, and dumps that name their columns by an attribute", async () => {
    const rows = await opened("rows.xml", `<row OrderNo="1" Status="a > b" At="2025-01-01T08:00:00"/><row OrderNo="1" Status='Paid' At="2025-01-02T08:00:00"/>`);
    expect(rows.lines).toEqual(["OrderNo,Status,At", "1,a > b,2025-01-01T08:00:00", "1,Paid,2025-01-02T08:00:00"]);
    const dump = await opened("dump.xml", `<mysqldump><database name="shop"><table_structure name="ev"><field Field="id"/></table_structure><table_data name="ev"><row><field name="id">1</field><field name="status">New</field><field name="at">2025-01-01 08:00:00</field></row><row><field name="id">2</field><field name="status" xsi:nil="true" /><field name="at">2025-01-01 09:00:00</field></row></table_data></database></mysqldump>`);
    expect(dump.lines).toEqual(["id,status,at", "1,New,2025-01-01 08:00:00", "2,,2025-01-01 09:00:00"]);
  });

  it("finds records deep in an envelope", async () => {
    const { lines } = await opened("soap.xml", `<E><Header/><Body><R><Result><Page>1</Page><Claims>${[1, 2].map((id) => `<Claim><Id>${id}</Id><Status>Open</Status><At>2025-01-01</At></Claim>`).join("")}</Claims></Result></R></Body></E>`);
    expect(lines).toEqual(["Id,Status,At", "1,Open,2025-01-01", "2,Open,2025-01-01"]);
  });

  it("leaves the formats with readers of their own alone, and says what is wrong with others", async () => {
    expect(xmlRoot('\uFEFF<?xml version="1.0"?>\n<!DOCTYPE a [<!ELEMENT a ANY>]>\n<x:log a="1">')).toBe("log");
    expect(isKnownXml('<log xes.version="1.0">')).toBe(true);
    const xes = file("log.xml", '<log><trace><string key="concept:name" value="1"/></trace></log>');
    expect(await openableLogFile(xes)).toBe(xes);
    await expect(opened("cut.xml", "<a><b>1</b>")).rejects.toThrow("cut.xml is not valid XML (it ends before “<a>” is closed)");
    await expect(opened("settings.xml", '<config><a>1</a><b x="2"/></config>')).rejects.toThrow("holds no list of records");
    await expect(opened("m.xml", '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"/>')).rejects.toThrow("process model");
    expect(openedFileRoute("a.xml.gz")).toBe("gzip_xml");
  });

  it("names exports after the file", () => { expect(exportBaseName("orders.xml.csv", true)).toBe("orders - filtered"); });

  it("reads text around elements and CDATA, and fields of one name twice", () => {
    expect(wholly(xmlDocumentSlices('<r><a k="1">x<b>2</b></a><c><![CDATA[1 < 2]]></c></r>'))).toEqual({ a: { k: "1", b: "2", text: "x" }, c: "1 < 2" });
  });

  it("puts files of one order each together", async () => {
    const joined = await combinedLogFile([1, 2, 3].map((id) => file(`o${id}.xml`, `<Order><OrderNo>${id}</OrderNo><Events><Event><Status>New</Status><At>2025-01-01T08:00:00</At></Event><Event><Status>Paid</Status><At>2025-01-02T08:00:00</At></Event></Events></Order>`)));
    expect((await joined.text()).trim().split("\n")).toHaveLength(7);
  });
});

describe("LM-C82: tables in shapes sheets are kept in", () => {
  const read = async (text: string) => { const table = await fileWithNumberedSteps(file("a.csv", text), text, false); return table && { table, lines: (await table.text()).trim().split("\n") }; };

  it("reads numbered steps on one row as events", async () => {
    const made = (await read("Order,Step 1,Date 1,User 1,Step 2,Date 2,User 2\n7,New,2025-01-01,Ann,Paid,2025-01-02,Bo\n8,New,2025-01-03,Ann,,,\n9,New,2025-01-03,Ann,Paid,,\n"))!;
    expect(made.lines).toEqual(["Order,Step,Date,User", "7,New,2025-01-01,Ann", "7,Paid,2025-01-02,Bo", "8,New,2025-01-03,Ann", "9,New,2025-01-03,Ann"]);
    expect(numberedStepsText(made.table)).toContain("up to 2 steps side by side (the first in “Step 1”, “Date 1” and “User 1”)");
  });

  it("reads the same names over and over, and numbers in the middle of a name", async () => {
    expect((await read("Order,Status,Date,Status,Date\n1,New,2025-01-01,Paid,2025-01-02\n2,New,2025-01-01,Paid,2025-01-04\n"))!.lines[2]).toBe("1,Paid,2025-01-02");
    expect((await read("Order,Step 1 Name,Step 1 Start,Step 1 Owner,Step 2 Name,Step 2 Start,Step 2 Owner\n1,New,2025-01-01,Ann,Paid,2025-01-02,Bo\n2,New,2025-01-01,Ann,Paid,2025-01-02,Bo\n"))!.lines[0]).toBe("Order,Step,Start,Owner");
  });

  it("leaves numbered columns of a case, and dates without a step's name, as they are", () => {
    const row = (text: string) => text.split(",");
    expect(numberedSteps(row("Order,Status,Time,Address 1,Address 2"), [row("1,New,2025-01-01,Main St,Bonn"), row("1,Paid,2025-01-02,Main St,Bonn")])).toBeNull();
    expect(numberedSteps(row("Order,Approver 1,Approval date 1,Approver 2,Approval date 2"), [row("1,Ann,2025-01-01,Bo,2025-01-02")])).toBeNull();
  });

  it("puts two header rows together where a title stands over both", async () => {
    const text = "Order;Received;;Checked;\n;Date;By;Date;By\n1;2025-01-01;Ann;2025-01-02;Bo\n2;2025-01-01;Ann;2025-01-02;Bo\n";
    const found = withoutPreamble(file("a.csv", text), text, false)!;
    expect((await found.file.text()).split("\n")[0]).toBe("Order;Received Date;Received By;Checked Date;Checked By");
    expect(found.groups).toEqual(["Received", "Checked"]);
    const plain = "Order;Status;Note;Tag\n1;New;;x\n2;Paid;late;x\n";
    expect(withoutPreamble(file("a.csv", plain), plain, false)).toBeNull();
  });

  it("takes rows out of the quotes around them", async () => {
    expect(unwrappedRow('"1,""Smith, John"",New"')).toBe('1,"Smith, John",New');
    expect(unwrappedRow('"1","New"')).toBeNull();
    expect((await opened("a.csv", '"Order,Status,Time"\n"1,""New, hot"",2025-01-01"\n"2,Paid,2025-01-02"\n')).lines).toEqual(["Order,Status,Time", '1,"New, hot",2025-01-01', "2,Paid,2025-01-02"]);
    const quoted = '"Order","Status"\n"1","New"\n';
    expect(await (await opened("b.csv", quoted)).table.text()).toBe(quoted);
  });

  it("takes shortened ids for the case, not for the step", () => {
    const steps = ["Received", "Checked", "Paid"], rows = Array.from({ length: 30 }, (_, n) => [`4.9000${n % 4}E+11`, steps[n % 3], `06.01.2025 ${10 + n % 12}:52:07`, "Ben Koch"]);
    expect(guessedCsvRoles(["Order", "Status", "Changed on", "Changed by"], rows)).toMatchObject({ caseColumn: "Order", activityColumn: "Status" });
  });

  it("tells ids Excel shortened, not amounts", () => {
    const rows = [["4.90001E+11", "1.2E+12"], ["4,90001E+11", "1.3E+12"]];
    expect(shortenedIds(["Order", "Amount"], rows)).toEqual([{ column: "Order", example: "4.90001E+11" }]);
    expect(shortenedIds(["Order", "Amount"], [["490001", "1"], ["490002", "2"]])).toEqual([]);
    expect(shortenedIdsText([{ column: "Order", example: "4.90001E+11" }])).toContain("“Order” holds numbers that Excel shortened");
  });
});

describe("LM-C82: CloudTrail", () => {
  it("goes by the thing a call was about", () => {
    const call = (eventName: string, more: object) => ({ eventName, eventSource: "ec2.amazonaws.com", eventTime: "2025-01-01T00:00:00Z", userIdentity: { userName: "ann" }, requestID: "R", ...more });
    const feed = jsonFeed({ Records: [call("RunInstances", { requestParameters: { imageId: "ami-1" }, responseElements: { instancesSet: { items: [{ instanceId: "i-1" }] } } }), call("StopInstances", { requestParameters: { instancesSet: { items: [{ instanceId: "i-1" }] } } }), call("AssumeRole", { requestParameters: { roleArn: "arn:aws:iam::1:role/admin" } }), call("ListBuckets", { requestParameters: null })] })!;
    expect(feed.records.map((record) => record.case_id)).toEqual(["i-1", "i-1", "admin", "ann"]);
    expect(feed.text).toContain("1 call that names none is under who made it");
  });
});

describe("LM-C82: tables without times, and weeks", () => {
  const text = "Order,Step,Position\n1,Paid,2\n2,New,1\n1,New,1\n2,Paid,2\n";

  it("puts each case's steps in the order of their position, all on one date", async () => {
    const rows = [["1", "Paid", "2"], ["2", "New", "1"], ["1", "New", "1"], ["2", "Paid", "2"]];
    expect(positionColumn(["Order", "Step", "Position"], rows, "Order")).toBe("Position");
    expect(positionColumn(["Order", "Step", "Position"], [...rows, ["1", "Sent", "2"]], "Order")).toBeNull();
    const { file: made, column } = await fileInRowOrder(file("a.csv", text), ",", "Order", "Position");
    expect((await made.text()).trim().split("\n")).toEqual([`Order,Step,Position,${column}`, "1,New,1,2000-01-01", "2,New,1,2000-01-01", "1,Paid,2,2000-01-01", "2,Paid,2,2000-01-01"]);
    expect(rowOrderText(made)).toContain("in the order of “Position”");
    // A reload opens the kept copy, which only its column tells.
    expect(hasNoTimes(file("a.csv", text), column)).toBe(true);
    expect(hasNoTimes(file("a.csv", text), "Changed on")).toBe(false);
  });

  it("names no case as still running in a log at one moment", () => {
    const trace = (id: string, steps: number[]) => ({ case_id: id, events: steps.map((activity) => ({ activity, timestamp: "2000-01-01T00:00:00Z" })) }) as unknown as Trace;
    const traces = [...Array.from({ length: 9 }, (_, n) => trace(`c${n}`, [0, 1])), trace("short", [0])];
    expect(caseEndings(traces, ["New", "Paid"])).toEqual({ open: null, stopped: null });
  });

  it("reads a week as its Monday", () => {
    expect(["2025-W07", "KW 7/2025", "2026-W01", "2025-W54"].map((week) => weekStart(week))).toEqual(["2025-02-10", "2025-02-10", "2025-12-29", null]);
  });
});
