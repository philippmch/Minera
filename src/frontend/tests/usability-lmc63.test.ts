import { describe, expect, it } from "vitest";
import { combinedLogFile } from "../src/combined-log";
import { milestoneColumns, milestonePlan, withMilestoneSteps } from "../src/csv-milestones";
import { fileWithFilledDown, filledDownColumns, filledDownText, groupedColumns, withFilledDown } from "../src/csv-filled-down";
import { htmlSheets, markupKind, openDocumentSheets, spreadsheetXmlSheets } from "../src/markup-sheets";
import { mxmlAsXes } from "../src/mxml-log";
import { openableLogFile, shownLogName, workbookNote, workbookNoteText } from "../src/opened-log-file";
import { ruledList, ruledRow } from "../src/ruled-text";
import { xlsSheets } from "../src/xls-sheets";
import { exportBaseName } from "../src/log-csv";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: URL): Uint8Array };
const { gunzipSync } = await nodeModule("node:zlib") as { gunzipSync(bytes: Uint8Array): Uint8Array };
/** Saved by LibreOffice as "Excel 97-2003": a cover sheet and 150 events, its shared strings cut over several records. */
const excel97 = () => new Uint8Array(gunzipSync(readFileSync(new URL("./fixtures/excel97.xls.gz", import.meta.url))));
const file = (content: BlobPart, name: string) => new File([content], name);
const text = async (opened: Promise<File>) => (await opened).text();

describe("Excel 97-2003 workbooks", () => {
  it("reads each sheet: formulas' texts, dates, numbers, booleans, and shared strings cut over records", () => {
    const [cover, events] = xlsSheets(excel97());
    expect([cover.name, cover.rows]).toEqual(["Cover", [["Report"]]]);
    expect(events.rows).toHaveLength(151);
    expect(events.rows[0]).toEqual(["Case", "Step", "When", "Note", "Cost", "Ok"]);
    const notes = ["é".repeat(150), "Łódź ".repeat(30), "plain ".repeat(25)];
    for (let i = 0; i < 150; i++) {
      const row = events.rows[i + 1];
      expect([row[0], row[1], row[3], row[4], row[5]]).toEqual([`C${Math.floor(i / 3)}`, `Step ${i % 3 + 1}`, `${i} ${notes[i % 3]}`, String(i * 1.25), i % 2 ? "FALSE" : "TRUE"]);
    }
    expect(events.rows[2][2]).toBe("2025-03-02 09:07:00");
  });
  it("opens by content, whatever the extension, and names the sheets", async () => {
    const opened = await openableLogFile(file(excel97(), "report.xls"));
    expect(opened.name).toBe("report.xls.csv");
    expect(shownLogName(opened.name)).toBe("report.xls");
    expect(exportBaseName(opened.name, false)).toBe("report");
    expect((await opened.text()).split("\n")).toHaveLength(152);
    expect((await text(openableLogFile(file(excel97(), "report.csv")))).startsWith("Case,Step,When,Note,Cost,Ok\n")).toBe(true);
  });
  it("says what is wrong with a damaged one", async () => {
    for (const length of [700, 5000, 40000]) expect(() => xlsSheets(excel97().slice(0, length))).toThrow(/damaged/);
    await expect(openableLogFile(file(new Uint8Array(3000), "x.xls"))).rejects.toThrow(/this file is empty/);
  });
});

describe("tables saved as markup", () => {
  const page = '<html><head><style>td{x:">"}</style></head><body><table><tr><td colspan="2">Orders&nbsp;list</td></tr></table>'
    + "<TABLE border=1><TR><TH>Case<TH>Customer<TH>Step<TH>When</TR><tr><td rowspan=2>1<td rowspan=2>M&uuml;ller &amp; Co<td>Created<td>2025-03-03 10:00</tr><tr><td>Sent <br> out<td title='a>b'>2025-03-04 10:00</tr>"
    + "<tr><td>2</td><td>&#321;&nbsp;</td><td></td><td>2025-03-05 10:00</td></tr></TABLE></body></html>";
  it("reads an HTML table: cells over rows held for each, entities, tags left open", () => {
    expect(htmlSheets(page)).toEqual([
      { name: "Table 1", hidden: false, rows: [["Orders list", ""]] },
      { name: "Table 2", hidden: false, rows: [["Case", "Customer", "Step", "When"], ["1", "Müller & Co", "Created", "2025-03-03 10:00"], ["1", "Müller & Co", "Sent\nout", "2025-03-04 10:00"], ["2", "Ł", "", "2025-03-05 10:00"]] },
    ]);
  });
  it("opens the table with the events of a page named .xls, and names it a table", async () => {
    const opened = await openableLogFile(file(page, "export.xls"));
    expect((await opened.text()).split("\n")[1]).toBe("1,Müller & Co,Created,2025-03-03 10:00");
    expect(workbookNote(opened)).toBeUndefined();
    expect(workbookNoteText({ workbook: opened, opened: ["Table 2"], rows: 3, others: [{ name: "Table 1", rows: 1 }], picked: false, page: true })).toMatch(/^Opened the table “Table 2”.*Its other table: “Table 1”/);
    await expect(openableLogFile(file("<!DOCTYPE html><html><body>Sign in</body></html>", "log.csv"))).rejects.toThrow(/no table/);
  });
  it("reads a web archive's page (SAP's MHTML)", async () => {
    const quoted = page.replace(/=/g, "=3D").replace("Created", "Cre=\r\nated");
    const archive = `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="=_b"\r\n\r\n--=_b\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${quoted}\r\n--=_b--\r\n`;
    expect(markupKind(archive)).toBe("webarchive");
    expect((await text(openableLogFile(file(archive, "sap.xls")))).split("\n")[1]).toBe("1,Müller & Co,Created,2025-03-03 10:00");
  });
  it("reads Excel 2003 XML with its skipped cells", () => {
    const xml = '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="A &amp; B"><Table><Row><Cell><Data ss:Type="String">Case</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">When</Data></Cell></Row><Row ss:Index="3"><Cell><Data ss:Type="Number">1</Data></Cell><Cell/><Cell><Data ss:Type="DateTime">2025-03-03T10:00:00.000</Data></Cell></Row></Table></Worksheet></Workbook>';
    expect(markupKind(xml)).toBe("spreadsheetml");
    expect(spreadsheetXmlSheets(xml)).toEqual([{ name: "A & B", hidden: false, rows: [["Case", "", "When"], [], ["1", "", "2025-03-03 10:00:00"]] }]);
  });
  it("reads an OpenDocument sheet: repeated cells and rows, dates, notes left out", () => {
    const cell = (value: string) => `<table:table-cell office:value-type="string"><text:p>${value}</text:p></table:table-cell>`;
    const xml = `<table:table table:name="Log"><table:table-row>${cell("Case")}<table:table-cell table:number-columns-repeated="2"/>${cell("When")}</table:table-row>`
      + `<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="float" office:value="7"><office:annotation><text:p>note</text:p></office:annotation><text:p>7,00</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2" office:value-type="string"><text:p>a<text:s text:c="2"/>b</text:p></table:table-cell><table:table-cell office:value-type="date" office:date-value="2025-03-03T10:00:00"/><table:table-cell table:number-columns-repeated="16000"/></table:table-row>`
      + `<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table>`;
    const row = ["7", "a  b", "a  b", "2025-03-03 10:00:00"];
    expect(openDocumentSheets(xml)).toEqual([{ name: "Log", hidden: false, rows: [["Case", "", "", "When"], row, row] }]);
  });
  it("reads tabs under the name .xls", async () => {
    const opened = await openableLogFile(file("Case\tStep\tWhen\n1\tA, b\t2025-03-03\n", "sap.xls"));
    expect([opened.name, shownLogName(opened.name)]).toEqual(["sap.xls.tsv", "sap.xls"]);
  });
});

describe("lists drawn with bars and dashes", () => {
  const sap = ["03.03.2025     Dynamic List Display     1", "-".repeat(37), "|  |Order |Customer |Date      |", "-".repeat(37),
    '|  |4711  |Acme     |03.03.2025|', '|  |4712  |12" |Bolt|04.03.2025|', "-".repeat(37), "", "03.03.2025     Dynamic List Display     2", "-".repeat(37), "|  |Order |Customer |Date      |", "-".repeat(37), "|  |4713  |         |05.03.2025|", "-".repeat(37)];
  it("reads SAP's list: its box, titles, rules and repeated names left out, a bar inside a value kept", async () => {
    expect(await text(openableLogFile(file(sap.join("\r\n"), "list.txt")))).toBe('Order,Customer,Date\n4711,Acme,03.03.2025\n4712,"12"" |Bolt",04.03.2025\n4713,,05.03.2025\n');
  });
  it("reads what MySQL and PostgreSQL print, and leaves files with bars between fields alone", async () => {
    expect(await text(openableLogFile(file("+----+-----+\n| id | act |\n+----+-----+\n|  1 | a   |\n|  2 | b,c |\n+----+-----+\n2 rows in set\n", "q.txt")))).toBe('id,act\n1,a\n2,"b,c"\n');
    expect(await text(openableLogFile(file(" id | act \n----+-----\n  1 | a\n  2 | b\n(2 rows)\n", "q.csv")))).toBe("id,act\n1,a\n2,b\n");
    expect(ruledList("id|act|when\n1|a|2025-03-03\n2|---|2025-03-03\n")).toBeNull();
    expect(ruledList("id,act\n1,a\n---\n")).toBeNull();
    const list = ruledList("|a|b|\n|---|---|\n|1|2|\n")!;
    expect(ruledRow("|---|---|", list)).toBeNull();
  });
});

describe("MXML logs", () => {
  it("become the XES they were converted to", async () => {
    const mxml = '<?xml version="1.0"?><WorkflowLog><Process id="p"><ProcessInstance id="c&amp;1" description="first"><Data><Attribute name="cost">12.5</Attribute></Data><AuditTrailEntry><Data><Attribute name="part">a "b"</Attribute></Data><WorkflowModelElement>Check</WorkflowModelElement><EventType unknownType="escalate">unknown</EventType><Timestamp>2005-01-03T10:00:00.000+01:00</Timestamp><Originator>Ann</Originator></AuditTrailEntry></ProcessInstance></Process></WorkflowLog>';
    expect(mxmlAsXes(mxml)[1]).toBe('<trace><string key="concept:name" value="c&amp;1"/><string key="description" value="first"/><float key="cost" value="12.5"/><event><string key="concept:name" value="Check"/><string key="lifecycle:transition" value="escalate"/><date key="time:timestamp" value="2005-01-03T10:00:00.000+01:00"/><string key="org:resource" value="Ann"/><string key="part" value="a &quot;b&quot;"/></event></trace>\n');
    for (const name of ["log.mxml", "log.xml"]) {
      const opened = await openableLogFile(file(mxml, name));
      expect([opened.name, shownLogName(opened.name)]).toEqual([`${name}.xes`, name]);
    }
  });
});

describe("a case written once above its events", () => {
  const names = ["Order", "Customer", "Step", "Date", "Total"];
  const rows = [["1", "Acme", "Created", "2025-03-03", "5"], ["", "", "Sent", "2025-03-04", ""], ["2", "Bolt", "Created", "2025-03-03", "7"], ["", "", "Checked", "2025-03-04", ""], ["", "", "Sent", "2025-03-05", ""]];
  it("is told by its first columns, and only then", () => {
    expect(groupedColumns(names, rows)).toBe(2);
    // The same value written again on the next row: an empty cell is a missing one.
    expect(groupedColumns(names, [["1", "Acme", "A", "2025-03-03", ""], ...rows])).toBe(0);
    expect(groupedColumns(names, rows.map((row) => [row[0] || "9", ...row.slice(1)]))).toBe(0);
    // Another column holds the case on every row: the first is one only some events have.
    expect(groupedColumns(["Invoice No", "Case ID", "Step"], [["ann", "1", "a"], ["", "1", "b"], ["ben", "2", "a"], ["", "2", "b"]])).toBe(0);
  });
  it("is filled over the pieces of a file, and named", async () => {
    const above: string[] = [];
    expect(withFilledDown('Order;Customer;Step\n1;"A;b";x\n;;y\n', ";", 2, above)).toBe('Order;Customer;Step\n1;"A;b";x\n1;"A;b";y\n');
    expect(withFilledDown("Order;Customer;Step\n;;z\n;;\n", ";", 2, above)).toBe('Order;Customer;Step\n1;"A;b";z\n;;\n');
    const csv = [names, ...rows].map((row) => row.join(",")).join("\n");
    const filled = (await fileWithFilledDown(file(csv, "a.csv"), csv, false))!;
    expect((await filled.text()).split("\n")[2]).toBe("1,Acme,Sent,2025-03-04,");
    expect(filledDownText(filledDownColumns(filled))).toContain("“Order” and “Customer” are written only on the first row");
  });
});

describe("reports with the case written once, opened together", () => {
  it("keep the same step at the same time of two cases", async () => {
    const report = (cases: string[]) => ["Orders", "Order;Customer;Step;Date", ...cases.flatMap((id) => [`${id};Acme;Created;2025-03-0${id}`, ";;Sent;2025-03-09"])].join("\n");
    const combined = await combinedLogFile([file(report(["1", "2"]), "r_01.csv"), file(report(["3", "4"]), "r_02.csv")]);
    expect((await combined.text()).trim().split("\n")).toHaveLength(9);
    expect((await combined.text())).toContain("4;Acme;Sent;2025-03-09");
    expect(filledDownColumns(combined)).toEqual(["Order", "Customer"]);
  });
});

describe("dated entries read as steps", () => {
  it("keep what each entry says", () => {
    const names = ["Issue key", "Created", "Comment"];
    const rows = [1, 2, 3].map((n) => [`P-${n}`, "05/Mar/25 1:00 PM", `05/Mar/25 3:15 PM;ana;Logs, please ${n}`]);
    const columns = milestoneColumns(names, rows)!, plan = milestonePlan(names, columns, ["Created", "Comment"]);
    const csv = [names, ...rows].map((row) => row.map((value) => `"${value}"`).join(",")).join("\n");
    const lines = withMilestoneSteps(csv, ",", plan).split("\n");
    expect(lines[0]).toBe("Issue key,Activity,Timestamp,Entry text");
    expect(lines.slice(1, 3)).toEqual(["P-1,Created,05/Mar/25 1:00 PM,", 'P-1,Comment,05/Mar/25 3:15 PM,"Logs, please 1"']);
  });
});
