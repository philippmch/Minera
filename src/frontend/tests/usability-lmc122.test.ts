// Round LM-C122: cases told apart by how they end, workbooks whose rows are crossed out, hidden or coloured, binary workbooks, messages, mails and appointments.
import { describe, expect, it } from "vitest";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { stepStandOuts } from "../src/attribute-breakdown";
import { endGrouping } from "../src/case-groups";
import { RUNNING } from "../src/case-target";
import { combinedLogFile } from "../src/combined-log";
import { compareSlices, comparisonSentences, type ComparisonText } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { groupOverview, overviewSentences, overviewTables } from "../src/group-overview";
import { looseTimeText } from "../src/loose-times";
import { htmlSheets } from "../src/markup-sheets";
import { calendarEntries, copiedChat, mailReader } from "../src/message-lines";
import { openableLogFile } from "../src/opened-log-file";
import { logCasesSlices } from "../src/over-time";
import { programLogNote, programLogNoteText } from "../src/program-log";
import { cellLooks, colourName, fileWithoutLook, HIDDEN, keepRowLook, lookColumns, lookCountSlices, STRUCK, type RowLook } from "../src/row-looks";
import { sheetLayoutText, tableOfSheet } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { SheetReader } from "../src/xlsx-cells";
import { BinarySheetReader, rkNumber } from "../src/xlsb-cells";
import { sheetsTable } from "../src/xlsx-table";

const nodeModule = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule("node:fs") as { readFileSync(path: string): Uint8Array<ArrayBuffer> };
const { fileURLToPath } = await nodeModule("node:url") as { fileURLToPath(url: string): string };

const rows = <T,>(count: number, row: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => row(index));
const cells = (text: string) => csvRecords(text, false, Infinity).map((record) => [...csvHeaderNames(record, ",")]);

describe("cases told apart by how they end", () => {
  const DAY = 86_400, names = ["Received", "Checked", "Approved", "Declined"];
  // 200 cases of brokers, 30% of those that are over declined; 200 others, 10%. 20 of each still run.
  const traces: Trace[] = [], running: number[] = [];
  for (const side of [0, 1]) for (let at = 0; at < 200; at++) {
    const still = at % 10 === 9, steps = still ? [0, 1] : [0, 1, at % 9 < (side ? 1 : 3) ? 3 : 2];
    traces.push({ case_id: `${side}-${at}`, attributes: { Channel: side ? "Branch" : "Broker" }, events: steps.map((activity, step) => ({ activity, timestamp: new Date((at + step) * DAY * 1000).toISOString() })) } as unknown as Trace);
    running.push(still ? RUNNING : 0);
  }
  const table = wholly(logCasesSlices(traces, names)).table, still = Uint8Array.from(running), size = traces.length;
  const channel = ["Broker", "Branch"].map((name, side) => ({ id: name, name: { short: name, words: `cases with Channel “${name}”` }, holds: (index: number) => (index >= 200 ? 1 : 0) === side }));
  it("offers each end, the most common first, and those that still run", () => {
    const grouping = endGrouping(table, still)!;
    expect(grouping.groups.map(({ name, cases }) => [name.short, cases])).toEqual([["Approved", rows(size, (index) => index).filter((index) => !running[index] && traces[index].events[2].activity === 2).length], ["Declined", 80], ["Probably still running", 40]]);
    // The groups by `placesOf` are those by `holds`.
    for (let index = 0; index < size; index++) { const places: number[] = []; grouping.placesOf!(index, (place) => places.push(place)); expect(places).toEqual(grouping.groups.flatMap((group, place) => group.holds(index) ? [place] : [])); }
    expect(grouping.groups[1].name.words).toBe("cases that end with “Declined”");
    // Every case of one end, none still running: nothing to tell apart.
    expect(endGrouping({ ...table, steps: new Int32Array(table.steps.length) }, new Uint8Array(size))).toBeNull();
  });
  it("does not tell of how they end what they were picked by", () => {
    const [, declined] = endGrouping(table, still)!.groups, sides = Uint8Array.from(rows(size, (index) => declined.holds(index) ? 1 : 2));
    expect(wholly(compareSlices(table, sides, calendarSeconds, [], null, "end", [], still))!.ends).toMatchObject({ steps: [], running: [0, 40] });
  });
  // 300 applications: 200 rejected after screening, 100 interviewed, of which 60 are hired and 40 withdraw, having waited longer for the interview.
  const steps = ["Applied", "Screened", "Rejected", "Interviewed", "Hired", "Withdrawn", "Paused"], applied: Trace[] = rows(300, (at) => {
    const wait = at < 200 ? 0 : at < 260 ? 8 : 20, path: [number, number][] = [[0, 0], [1, 2], ...(at < 200 ? [[2, 4]] : [[3, 2 + wait], [at < 260 ? 4 : 5, 12 + wait]]) as [number, number][]];
    return { case_id: `A-${at}`, events: path.map(([activity, day]) => ({ activity, timestamp: new Date((at + day) * DAY * 1000 + (day ? at % 7 * 3_600_000 : 0)).toISOString() })) } as unknown as Trace;
  });
  it("says where the cases of one end waited longer, not that they never came to what follows", () => {
    const log = wholly(logCasesSlices(applied, steps)).table, group = endGrouping(log, new Uint8Array(300))!.groups.find(({ name }) => name.short === "Withdrawn")!;
    const compared = wholly(compareSlices(log, Uint8Array.from(rows(300, (index) => group.holds(index) ? 1 : 2)), calendarSeconds, [], null, "end"))!;
    const said = (byEnd: boolean) => comparisonSentences(compared, [group.name, { short: "The others", words: "the other cases" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%`, given: group.given, byEnd }).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(said(true).slice(1)).toEqual(["They typically spend 20 days between “Screened” and “Interviewed”, the other cases that come to both 8 days."]);
    expect(said(false).join(" ")).toContain("0%");
  });
  it("puts the steps few cases stop at into one group", () => {
    const stopped = [...applied, ...rows(4, (at) => ({ case_id: `B-${at}`, events: [{ activity: at < 2 ? 1 : 6, timestamp: "2025-01-01T00:00:00Z" }] }) as unknown as Trace)], log = wholly(logCasesSlices(stopped, steps)).table;
    const { groups } = endGrouping(log, new Uint8Array(304))!;
    expect(groups.map(({ name, cases }) => [name.short, cases])).toEqual([["Rejected", 200], ["Hired", 60], ["Withdrawn", 40], ["Another step", 4]]);
    expect(rows(304, (index) => index).filter((index) => groups[3].holds(index))).toEqual([300, 301, 302, 303]);
  });
  it("names the end that takes long, not each step on the way to it", () => {
    const found = stepStandOuts(applied, steps);
    // Not "through “Interviewed”"; without the rejected and the withdrawn only the hired are left.
    expect(found.map((item) => [item.label, item.median > item.othersMedian])).toEqual([["ending with “Withdrawn”", true], ["ending with “Rejected”", false]]);
  });
  it("sets how the cases of each group end side by side", () => {
    const overview = groupOverview(table, channel, calendarSeconds, false, { running: still })!, said = overviewSentences(overview, longDuration).map((line) => line.map((run: ComparisonText) => typeof run === "string" ? run : run.b).join(""));
    expect(overview.ends.map((step) => names[step])).toEqual(["Approved", "Declined"]);
    const broker = overview.rows.find((row) => row.id === "Broker")!;
    expect(broker.ends).toEqual({ over: 180, cases: [120, 60], apart: [true, true] });
    expect(said).toContain("Broker: 33% of its cases that are over end with “Declined”, 11% of the others.");
    expect(overviewTables(overview, "Channel").find(({ name }) => name === "Ends by group")!.rows).toHaveLength(6);
    // Nothing of it where the groups are the ends themselves.
    expect(groupOverview(table, endGrouping(table, still)!.groups, calendarSeconds, false, { running: still, byEnd: true })!.ends).toEqual([]);
  });
  it("says nothing where more cases of one group still run", () => {
    const open = Uint8Array.from(still, (value, index) => index < 200 && index % 2 ? RUNNING : value);
    expect(groupOverview(table, channel, calendarSeconds, false, { running: open })!.rows.flatMap((row) => row.ends.apart)).not.toContain(true);
  });
});

describe("how the rows of a workbook look", () => {
  const styles = `<styleSheet><fonts count="3"><font><sz val="11"/></font><font><strike/><sz val="11"/></font><font><strike val="0"/></font></fonts>
    <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="9" tint="0.5999"/></patternFill></fill></fills>
    <cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="0" fontId="1" fillId="0" applyFont="1"><alignment wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="1"/><xf numFmtId="0" fontId="0" fillId="2"/><xf numFmtId="0" fontId="1" fillId="3"/></cellXfs></styleSheet>`;
  it("reads crossed-out and filled cells from the styles", () => {
    expect(cellLooks(styles, "")).toEqual([null, { struck: true, fill: null }, null, { struck: false, fill: "red" }, { struck: true, fill: "green" }]);
    expect(cellLooks("<styleSheet><fonts><font/></fonts><cellXfs><xf fontId=\"0\"/></cellXfs></styleSheet>", "")).toBeNull();
    expect(["FFFFFF", "FFFF00", "FFC000", "92D050", "00B0F0", "7030A0", "D9D9D9", "F8CBAD"].map((code) => colourName(code))).toEqual([null, "yellow", "orange", "green", "blue", "purple", "grey", "orange"]);
  });
  const sheet = (lines: readonly string[]) => { const reader = new SheetReader([], [], String, cellLooks(styles, "")); reader.push(new TextEncoder().encode(`<sheetData>${lines.join("")}</sheetData>`)); return reader.end(); };
  const row = (values: readonly string[], style = 0, more = "") => `<row ht="15" ${more}>${values.map((value) => `<c s="${style}" t="str"><v>${value}</v></c>`).join("")}</row>`;
  const log = (mark: (index: number) => [number, string?]) => sheet([row(["Order", "Step", "Date"], 3), ...rows(12, (at) => row([`O-${at >> 1}`, at % 2 ? "Packed" : "Received", `2025-03-${10 + at}`], ...mark(at)))]);
  it("tells of the rows in columns of their own", () => {
    const table = sheetsTable([{ name: "Log", hidden: false, rows: log((at) => at === 3 ? [1] : at === 4 ? [0, 'hidden="1"'] : at === 5 || at === 8 ? [3] : [0]) }]), read = cells(table.csv);
    expect(read[0]).toEqual(["Order", "Step", "Date", "Struck through", "Hidden in the workbook", "Row colour"]);
    expect(read[4].slice(3)).toEqual(["yes", "", ""]);
    expect(read[5].slice(3)).toEqual(["", "yes", ""]);
    expect(read[6].slice(3)).toEqual(["", "", "red"]);
    expect(table.layout!.looks).toEqual(["Struck through", "Hidden in the workbook", "Row colour"]);
  });
  it("leaves alone a sheet striped for the eye, or alike all over", () => {
    for (const mark of [(at: number): [number] => [at % 2 ? 3 : 0], (at: number): [number] => [(at >> 1) % 2 ? 3 : 0], (): [number] => [1]])
      expect(cells(sheetsTable([{ name: "Log", hidden: false, rows: log(mark) }]).csv)[0]).toEqual(["Order", "Step", "Date"]);
  });
  it("keeps a title over the header, on one sheet and beside another", () => {
    const own = log((at) => at === 3 ? [1] : [0]), titled = [["Orders of 2025"], ...own], other = [["Item", "Stock"], ["A-1", "4"], ["A-2", "7"]];
    for (const more of [[], [{ name: "Stock", hidden: false, rows: other }]]) {
      const read = cells(sheetsTable([{ name: "Log", hidden: false, rows: titled }, ...more]).csv);
      expect(read[0].filter(Boolean)).toEqual(["Orders of 2025"]);
      expect(read[1]).toEqual(["Order", "Step", "Date", "Struck through"]);
      expect(read.map((line) => line[3] === "yes")).toEqual(rows(14, (at) => at === 5));
    }
  });
  it("does not name a column twice", () => {
    const own = rows(4, (at) => [`O-${at}`, "x"]), look: RowLook = { struck: true };
    keepRowLook(own[1], look);
    expect(lookColumns(["Order", "Struck through"], own)).toEqual({ names: ["Struck through (workbook)"], values: [["", "yes", "", ""]] });
  });
  it("counts them in the log, and leaves them out on a click", async () => {
    const events = rows(4, (at) => ({ activity: 0, attributes: at === 1 ? { [STRUCK]: "yes" } : {} })), traces = [{ case_id: "1", events }, { case_id: "2", attributes: { [HIDDEN]: "yes" }, events: rows(3, () => ({ activity: 0 })) }] as unknown as Trace[];
    expect(wholly(lookCountSlices(traces))).toEqual({ struck: 1, hidden: 3, events: 7 });
    const file = new File([`Order,Step,${STRUCK}\nO-1,Received,\nO-1,Packed,yes\nO-1,"Shipped, late",\n`], "log.csv"), left = await fileWithoutLook(file, ",", STRUCK, file);
    expect(cells(await left.text())).toEqual([["Order", "Step", STRUCK], ["O-1", "Received", ""], ["O-1", "Shipped, late", ""]]);
  });
});

describe("binary workbooks", () => {
  it("opens an .xlsb like any other workbook", async () => {
    // SheetJS wrote it: a "Notes" sheet with one cell, then "Orders".
    const file = new File([readFileSync(fileURLToPath(new URL("./fixtures/orders-binary.xlsb", import.meta.url).href))], "orders.xlsb"), opened = await openableLogFile(file);
    expect(opened.name).toBe("orders.xlsb.csv");
    expect(cells(await opened.text())).toEqual([["Order", "Step", "Date", "By", "Amount", "Paid"], ["O-1", "Received", "2026-03-02 09:15:00", "Ann", "120.5", "TRUE"], ["O-1", "Packed", "2026-03-03 12:00:00", "Änne", "99", "FALSE"], ["O-2", "Received", "2026-03-03 06:00:00", "Bob", "0.07", "TRUE"]]);
    expect(sheetLayoutText(opened)).toBe("");
  });
  it("reads packed numbers, cells without a column, and rows a filter hides", () => {
    expect([(1234 << 2) | 2, (1235 << 2) | 3, (-7 << 2) | 2, 0x3ff00000].map(rkNumber)).toEqual([1234, 12.35, -7, 1]);
    const u32 = (value: number) => [value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255], record = (type: number, bytes: readonly number[]) => [type, bytes.length, ...bytes];
    const bytes = [...record(0, [...u32(0), ...u32(0), 0, 0, 0, 0x10, 0]), ...record(7, [...u32(1), ...u32(0), ...u32(0)]), ...record(13, [...u32(0), ...u32((5 << 2) | 2)]), ...record(0, [...u32(1), ...u32(0), 0, 0, 0, 0, 0]), ...record(18, [...u32(0), ...u32(1)]), 0x92, 0x01, 0];
    const whole = new BinarySheetReader(["Ann", "Bob"], [], String), pieces = new BinarySheetReader(["Ann", "Bob"], [], String);
    whole.push(Uint8Array.from(bytes));
    for (const byte of bytes) pieces.push(Uint8Array.of(byte));
    const read = whole.end();
    expect(read).toEqual([["", "Ann", "5"], ["Bob"]]);
    expect(pieces.end()).toEqual(read);
    expect(lookColumns([], read)).toEqual({ names: [HIDDEN], values: [["yes", ""]] });
  });
});

describe("messages, mails and appointments", () => {
  const now = Date.parse("2025-06-02T10:00:00Z"), chat = (text: string) => copiedChat(text.split("\n"), now)?.map(({ time, who, text }) => `${time} ${who}: ${text}`) ?? null;
  it("reads what is copied out of Teams and Slack", () => {
    expect(chat("[3/3/2025 8:15 AM] Ann Berg\nO-12 received\n\n[3/3/2025 2:05 PM] Bob\nO-12 packed\nthanks\n[3/14/2025 9:00 AM] Ann Berg\nok\n")).toEqual(["2025-03-03T08:15:00 Ann Berg: O-12 received", "2025-03-03T14:05:00 Bob: O-12 packed", "2025-03-14T09:00:00 Ann Berg: ok"]);
    // The year is the latest that fits, and "12:03" after 11:58 AM is past noon.
    expect(chat("Monday, December 30th\nAnn Berg\n  11:58 AM\nO-12 received\n12:03\nO-13 received\nBob :palm_tree:\n  2:15 PM\nthanks\nThursday, January 2nd\nAnn Berg  8:15 AM\nO-12 packed\nToday\nBob\n9:00 AM\nO-13 packed")).toEqual(
      ["2024-12-30T11:58:00 Ann Berg: O-12 received", "2024-12-30T12:03:00 Ann Berg: O-13 received", "2024-12-30T14:15:00 Bob: thanks", "2025-01-02T08:15:00 Ann Berg: O-12 packed", "2025-06-02T09:00:00 Bob: O-13 packed"]);
  });
  it("leaves a program's lines and lists alone", () => {
    expect(chat("[2025-03-03 08:15:00] Started job\n[2025-03-03 08:15:01] Reading file\n[2025-03-03 08:15:02] Stopped job\n[2025-03-03 08:15:03] Started job")).toBeNull();
    expect(chat("Order,Step,Time\nO-1,Received,08:15\nO-1,Packed,09:15\nO-2,Received,10:15")).toBeNull();
  });
  it("reads the heads of mails, in the zone most were written in", () => {
    const reader = mailReader();
    for (const line of "From a@b Mon Mar 03\nDate: Mon, 3 Mar 2025 08:15:00 +0100 (CET)\nSubject: =?utf-8?Q?Best=C3=A4tigung?=\n  =?utf-8?B?IE8tMTI=?=\nFrom: \"Berg, Ann\" <a@b>\n\nbody\nFrom here on\nSubject: x\n\nFrom c@d\nDate: Mon, 03 Mar 2025 03:15:00 -0500\nSubject: RE: AW: O-12 ok\nFrom: c@d\n\n".split("\n")) reader.take(line);
    expect(reader.end()).toEqual([{ time: "2025-03-03T08:15:00", who: "Berg, Ann", text: "Bestätigung O-12", more: "body \u2028 From here on \u2028 Subject: x" }, { time: "2025-03-03T09:15:00", who: "c@d", text: "O-12 ok" }]);
  });
  it("reads a calendar's appointments but the cancelled ones", () => {
    const event = (...lines: readonly string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
    expect(calendarEntries(["BEGIN:VCALENDAR", "X-WR-TIMEZONE:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000", "END:STANDARD", ...event("DTSTART:20250703T061500Z", "SUMMARY:Pick up\\, O-", " 12", 'ORGANIZER;CN="Berg: Ann":mailto:a@b', "BEGIN:VALARM", "SUMMARY:no", "END:VALARM"), ...event("DTSTART;TZID=Europe/Berlin:20250303T081500", "SUMMARY:O-1"), ...event("DTSTART;VALUE=DATE:20250304", "STATUS:CANCELLED", "SUMMARY:O-2"), "END:VCALENDAR"].join("\r\n")))
      .toEqual([{ time: "2025-03-03T08:15:00", who: "", text: "O-1" }, { time: "2025-07-03T08:15:00", who: "Berg: Ann", text: "Pick up, O-12" }]);
  });
  const mail = (id: number, step: string, day: number) => `Date: Mon, 0${day} Mar 2025 08:15:00 +0100\nFrom: Ann <a@b>\nSubject: O-10${id} ${step}\n\nHello\n`;
  it("opens a mailbox and mails saved one by one, and says so where none names an order", async () => {
    const texts = [1, 2, 3].flatMap((id) => [mail(id, "received", id), mail(id, "packed", id + 3)]);
    const opened = [await openableLogFile(new File([texts.map((text) => `From a@b\n${text}\n`).join("")], "Orders.mbox")), await combinedLogFile(texts.map((text, at) => new File([text], `mail ${at}.eml`)))];
    for (const log of opened) {
      const read = cells(await log.text());
      expect(read[0]).toEqual(["case_id", "activity", "timestamp", "resource"]);
      expect(read.slice(1).map((row) => row.join(" ")).sort()).toEqual([1, 2, 3].flatMap((id) => [`O-10${id} packed 2025-03-0${id + 3}T08:15:00 Ann`, `O-10${id} received 2025-03-0${id}T08:15:00 Ann`]));
    }
    expect(programLogNoteText(programLogNote(opened[0])!)).toBe("This mailbox was read by the subjects of its mails, with who sent one as who did the step: a case is all mails with the same “O-…” (3 of them), and a step is what a mail says without its numbers and ids.");
    await expect(openableLogFile(new File(["Date: Mon, 03 Mar 2025 08:15:00 +0100\nSubject: Lunch?\n\n"], "a.eml"))).rejects.toThrow("the subjects of these mails name no order");
  });
});

describe("lists of other programs and countries", () => {
  it("reads each customer or order standing alone before its rows", () => {
    const made = tableOfSheet([["Berg Trading"], ["Transaction List by Order"], [], ["", "Date", "Type", "Amount"], ...[1, 2, 3, 4].flatMap((id) => [[`O-10${id}`], ["", `03/0${id}/2025`, "Invoice", "12.00"], ["", `03/1${id}/2025`, "Payment", "12.00"], [`Total for O-10${id}`, "", "", "24.00"]]), [], ["Monday, June 2, 2025 - Accrual Basis"]]);
    expect(made?.rows.slice(-9)).toEqual([["Case", "Date", "Type", "Amount"], ...[1, 2, 3, 4].flatMap((id) => [[`O-10${id}`, `03/0${id}/2025`, "Invoice", "12.00"], [`O-10${id}`, `03/1${id}/2025`, "Payment", "12.00"]])]);
  });
  it("leaves out the letters and numbers around a sheet Google saved as a page", () => {
    const row = (at: number, values: readonly string[]) => `<tr><th>${at}</th>${values.map((value) => `<td>${value}</td>`).join("")}</tr>`;
    const page = `<table><thead><tr><th></th><th>A</th><th>B</th></tr></thead><tbody>${row(1, ["Order", "Step"])}<tr><th></th><td></td><td></td></tr>${row(2, ["O-1", "Received"])}${row(3, ["O-1", "Packed"])}</tbody></table>`;
    expect(htmlSheets(page)[0].rows).toEqual([["Order", "Step"], ["O-1", "Received"], ["O-1", "Packed"]]);
  });
  it("reads dates as written in Japan and China", () => {
    expect(["2025年3月3日 8時15分", "2025年3月3日(月) 8時5分10秒", "令和7年3月3日 午後3時15分", "2025年3月3日午前9:05", "2025年3月3日"].map((text) => looseTimeText(text, true))).toEqual(["2025-03-03T08:15:00", "2025-03-03T08:05:10", "2025-03-03T15:15:00", "2025-03-03T09:05:00", "2025-03-03T00:00:00"]);
  });
  it("joins a Czech day and time, and takes neither for the case", () => {
    const names = ["Číslo zakázky", "Krok", "Datum", "Čas", "Pracovník"], lines = rows(24, (at) => [`O-${100 + (at >> 2)}`, ["Přijato", "Zabaleno", "Odesláno", "Dotaz"][at % 4], `${3 + (at >> 2)}. 3. 2025`, `${10 + at % 8}:${10 + at}`, ["Dvořák", "Žižka", "Nová"][at % 3]]);
    expect(splitDateTimeColumns(names, lines)).toMatchObject({ date: "Datum", time: "Čas" });
    expect(guessCsvRoles(names, lines)).toMatchObject({ caseColumn: "Číslo zakázky", activityColumn: "Krok" });
  });
});
