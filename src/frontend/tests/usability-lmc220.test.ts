// Round LM-C220: sheets of one list under slightly different headings, who did it in the words of hand-kept lists, and
// steps done once for each part of a case.
import { describe, expect, it } from "vitest";
import { casePartSlices, fileWithPartsApart, xesWithPartsApart } from "../src/case-parts";
import { combinedLogFile, combinedLogOf } from "../src/combined-log";
import { relativeTimes } from "../src/csv-relative-times";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { handsNextSlices } from "../src/hands-next";
import { wholly } from "../src/slices";
import { itemStepSlices } from "../src/step-items";
import { stepsReadTogether } from "../src/csv-step-marks";
import type { Trace } from "../src/types";
import { withoutSaidOfDay } from "../src/week-times";
import { sheetLayoutText } from "../src/sheet-layout";
import { sheetsTable, type WorkbookSheet } from "../src/xlsx-table";

const START = Date.UTC(2026, 0, 5, 8);
const at = (hours: number) => new Date(START + hours * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

describe("a sheet for each site, headed a little differently", () => {
  const STEPS = ["Reported", "Ordered", "Repaired", "Paid"];
  const body = (from: number, steps = STEPS) => Array.from({ length: 160 }, (_, row) => [`R-${from + Math.floor(row / 4)}`, steps[row % 4], at(row * 7), ["Anna", "Bernd", "Cem"][row % 3], ["Heating", "Doors"][Math.floor(row / 4) % 2]]);
  const sheet = (name: string, header: string[], from: number, steps?: string[]): WorkbookSheet => ({ name, hidden: false, rows: [header, ...body(from, steps)] });
  const HEADER = ["Ticket", "What happened", "Date", "By", "Trade"];
  it("opens as one log though the number is called otherwise and no ticket is on two sheets", () => {
    const table = sheetsTable([sheet("Lindenhof", HEADER, 100), sheet("Parkstr. 12", ["Ticket no.", ...HEADER.slice(1)], 300), sheet("Am Anger 3", [...HEADER, "Remark"], 500)]);
    expect(table.opened).toEqual(["Lindenhof", "Parkstr. 12", "Am Anger 3"]);
    expect(table.rows).toBe(480);
    expect(table.union?.renamed).toEqual([{ column: "Ticket no.", as: "Ticket", file: "“Parkstr. 12”" }]);
  });
  it("has the steps and who did them in one column each", () => {
    const german = ["Auftragsnr", "Was", "Wann", "Wer", "Art"];
    const table = sheetsTable([sheet("Nord", german, 100), sheet("Süd", ["Auftragsnr", "Vorgang", "Wann", "Bearbeiter", "Art"], 300), sheet("West", german, 500)]);
    expect(table.opened).toHaveLength(3);
    expect(table.csv.split("\r\n")[0].split("\n")[0]).toBe("Auftragsnr,Was,Wann,Wer,Art,Sheet");
  });
  it("leaves a sheet apart on which other things are done", () => {
    const table = sheetsTable([sheet("Repairs", HEADER, 100), sheet("Tenders", ["Ticket no.", ...HEADER.slice(1)], 300, ["Published", "Offer opened", "Awarded", "Signed"])]);
    expect(table.opened).toHaveLength(1);
    expect(table.others).toHaveLength(1);
  });
});

describe("who did a step, as lists kept by hand say it", () => {
  const rows = Array.from({ length: 200 }, (_, index) => [`A-${1000 + Math.floor(index / 4)}`, ["Eingang", "Geprüft", "Bestellt", "Erledigt"][index % 4], at(index * 5), ["Anna", "Bernd", "Cem", "Dora"][index * 7 % 5 % 4], ["Privat", "Firma"][Math.floor(index / 4) % 2]]);
  it.each([["Was", "Wann", "Wer"], ["Quoi", "Quand", "Qui"], ["Qué", "Cuándo", "Quién"], ["Wat", "Wanneer", "Wie"], ["Co", "Kiedy", "Kto"], ["Vad", "När", "Vem"], ["Schritt", "Am", "MA"], ["Verfügung", "vom", "Sachb."], ["Was", "Datum", "Wer hat es gemacht"]])("%s, %s, %s", (what, when, who) => {
    expect(guessedCsvRoles(["Nr", what, when, who, "Art"], rows)).toMatchObject({ caseColumn: "Nr", activityColumn: what, timestampColumn: when, resourceColumn: who });
  });
  it("is not how it was done, nor who pays", () => {
    const how = rows.map(([id, step, time, , kind]) => [id, step, time, ["Telefon", "Mail", "Fax"][step.length % 3], kind]);
    expect(guessedCsvRoles(["Nr", "Was", "Wann", "Wie", "Art"], how).resourceColumn).toBeUndefined();
    expect(guessedCsvRoles(["Nr", "Was", "Wann", "Wer zahlt", "Art"], rows).resourceColumn).toBeUndefined();
  });
});

describe("steps done once for each part of a case", () => {
  const NAMES = ["Received", "Started", "Result", "Reported"];
  const table = (cases: readonly number[][]) => { const offsets = new Int32Array(cases.length + 1); cases.forEach((steps, index) => { offsets[index + 1] = offsets[index] + steps.length; }); return { names: NAMES, offsets, steps: Int32Array.from(cases.flat()) }; };
  it("are told from those a case goes round in", () => {
    expect([...wholly(itemStepSlices(table(Array.from({ length: 40 }, (_, index) => index % 2 ? [0, 1, 1, 1, 2, 2, 2, 3] : [0, 1, 1, 2, 2, 3]))))]).toEqual([0, 1, 1, 0]);
    expect([...wholly(itemStepSlices(table(Array.from({ length: 40 }, () => [0, 1, 2, 1, 2, 3]))))]).toEqual([0, 0, 0, 0]);
    expect([...wholly(itemStepSlices(table(Array.from({ length: 40 }, () => [0, 1, 1, 1, 2, 3]))))]).toEqual([0, 0, 0, 0]);
  });
  const log = (cases: number, parts: (index: number) => { by: string; hours: number }[]): FlatCases => wholly(casesOfLogSlices(Array.from({ length: cases }, (_, index): Trace => {
    const events = [{ activity: 0, timestamp: at(index * 9), resource: "desk" }];
    for (const [place, { by, hours }] of parts(index).entries()) events.push({ activity: 1, timestamp: at(index * 9 + 0.5 + place * 0.01), resource: by }, { activity: 2, timestamp: at(index * 9 + 0.6 + hours), resource: by });
    events.sort((a, b) => a.timestamp < b.timestamp ? -1 : 1);
    return { case_id: String(index), attributes: {}, events } as unknown as Trace;
  }), NAMES));
  it("do not make the slow one of three analyzers one whose results are followed by fewer", () => {
    const flat = log(400, (index) => Array.from({ length: 1 + index % 4 }, (_, place) => { const by = ["a1", "a2", "a3"][(index * 7 + place * 5) % 3]; return { by, hours: (by === "a2" ? 3 : 1) + (index * 13 + place * 7) % 10 / 10 }; }));
    expect(wholly(handsNextSlices(flat, new Uint8Array(400), new Set())).filter(({ step, then }) => step === 2 && (then === 1 || then === 2))).toEqual([]);
  });
});

describe("parcels sent on a Friday that lie in a hub at the weekend", () => {
  const day = { kind: "day", day: 5 } as const, hub = { kind: "on", key: "Location", words: "“Leipzig”", step: 1 } as const;
  const pair = { causes: [day, hub], waits: { from: 1, to: 2 } } as unknown as Parameters<typeof withoutSaidOfDay>[0][number];
  const week = (value: string) => [{ kind: "wait", window: { unit: "day", from: 5, to: 6 }, from: 1, to: 2, where: { label: "Location", value } }] as unknown as Parameters<typeof withoutSaidOfDay>[1];
  it("are told once, by the weekend", () => {
    expect(withoutSaidOfDay([pair], week("Leipzig"))).toEqual([]);
    expect(withoutSaidOfDay([pair], week("Dortmund"))).toEqual([pair]);
  });
});

describe("orders with several items, each going its own way", () => {
  type Row = [id: string, step: string, hours: number, item: string];
  const steps = ["Item entered", "Goods received", "Invoice booked"];
  const orders = (size: number, hours: (index: number, place: number, step: number) => number, items = (index: number) => 1 + index % 3): Row[] => Array.from({ length: size }, (_, index) => [[`PO${index}`, "Approved", index * 5, ""] as Row, ...Array.from({ length: items(index) }, (_, place) => steps.map((step, at): Row => [`PO${index}`, step, index * 5 + 1 + hours(index, place, at), String((place + 1) * 10)])).flat()]).flat().sort((a, b) => a[2] - b[2]);
  const traces = (rows: readonly Row[]): Trace[] => { const names = ["Approved", ...steps], by = new Map<string, Trace>(); for (const [id, step, hours, item] of rows) { if (!by.has(id)) by.set(id, { case_id: id, events: [] }); by.get(id)!.events.push({ activity: names.indexOf(step), timestamp: at(hours), attributes: { Item: item || null, Buyer: "Kim" } }); } return [...by.values()]; };
  const beside = orders(60, (index, place, step) => step * 24 + place + index % 4);
  it("are told of by the column that names the item", () => {
    expect(wholly(casePartSlices(traces(beside)))).toMatchObject({ column: "Item", several: 40 / 60, average: 2.5 });
  });
  it("are not where all items of a step are booked at once, or where one follows on the other", () => {
    expect(wholly(casePartSlices(traces(orders(60, (_, __, step) => step * 24))))).toBeNull();
    expect(wholly(casePartSlices(traces(orders(60, (_, place, step) => place * 100 + step))))).toBeNull();
  });
  it("are not where hardly any order has more than one", () => {
    expect(wholly(casePartSlices(traces(orders(200, (_, place, step) => step * 24 + place, (index) => index % 20 ? 1 : 2))))).toBeNull();
  });
  it("read as a case each, what was done for the order in each of them", async () => {
    const file = new File(["PO;Step;Time;Item\n1;Approved;t1;\n1;Entered;t2;10\n1;Entered;t2;20\n1;Booked;t3;10\n2;Approved;t1;\n2;Entered;t4;10\n"], "orders.csv");
    const read = await fileWithPartsApart(file, ";", "PO", "Item", file);
    expect((await read.text()).trim().split("\n")).toEqual(["PO;Step;Time;Item", "1 · 10;Approved;t1;", "1 · 20;Approved;t1;", "1 · 10;Entered;t2;10", "1 · 20;Entered;t2;20", "1 · 10;Booked;t3;10", "2;Approved;t1;", "2;Entered;t4;10"]);
  });
  it("and so in an XES log", async () => {
    const event = (step: string, item: string) => `<event><string key="concept:name" value="${step}"/>${item && `<string key="Item" value="${item}"/>`}</event>`;
    const file = new File([`<log><trace><string key="concept:name" value="1"/><string key="Vendor" value="Oak"/>${event("Approved", "")}${event("Entered", "10")}${event("Entered", "20")}</trace></log>`], "orders.xes");
    const read = await (await xesWithPartsApart(file, "Item", file)).text(), found = [...read.matchAll(/<trace>[\s\S]*?<\/trace>/g)].map(([trace]) => trace);
    expect(found.map((trace) => [/value="([^"]*)"/.exec(trace)![1], trace.includes("Oak"), trace.split("<event").length - 1])).toEqual([["1 · 10", true, 2], ["1 · 20", true, 2]]);
  });
});

describe("a day and a clock written in digits alone", () => {
  const rows = (day: string) => Array.from({ length: 60 }, (_, row) => [`L${Math.floor(row / 4)}`, ["Ordered", "Collected", "Received", "Reported"][row % 4], day, `${String(Math.floor(row / 4)).padStart(2, "0")}${row % 4 + 1}003`]);
  it("are no count of minutes from a start", () => {
    expect(relativeTimes(["Order ID", "Event", "Event Date", "Event Time"], rows("20260901"))).toBeNull();
  });
  it("while a count without a day still is one", () => {
    expect(relativeTimes(["Order ID", "Event", "Ward", "Event Time"], rows("ICU"))).toMatchObject({ columns: [{ name: "Event Time", unit: "minute" }] });
  });
});

describe("a file for each site", () => {
  const STEPS = ["Reported", "Ordered", "Repaired", "Paid"];
  const file = (name: string, from: number, header = "Ticket,Step,Date,By", more = "") => new File([[header, ...Array.from({ length: 80 }, (_, row) => `R-${from + Math.floor(row / 4)},${STEPS[row % 4]},${at(row * 7)},${["Anna", "Bernd", "Cem"][row % 3]}${more}`)].join("\n") + "\n"], name);
  const opened = async (...files: File[]) => { const log = await combinedLogFile(files), rows = (await log.text()).trim().split("\n"); return { log, header: rows[0], rows }; };
  it("says on each row which one it is from", async () => {
    const { log, header, rows } = await opened(file("repairs_north.csv", 100), file("repairs_south.csv", 300), file("repairs_east.csv", 500, "Ticket,Step,Date,By,Remark", ",\"ok, done\""));
    expect(header).toBe("Ticket,Step,Date,By,Remark,File");
    expect(rows).toHaveLength(241);
    expect(rows[1]).toBe(`R-500,Reported,${at(0)},Anna,"ok, done",East`);
    expect(rows[240]).toBe(`R-319,Paid,${at(553)},Bernd,,South`);
    expect(combinedLogOf(log)!.files).toHaveLength(3);
    expect(sheetLayoutText(log)).toContain("which file each row is from (“East”, “North”, “South”) is in the column “File”");
  });
  it.each([["orders_2026-01.csv", "orders_2026-02.csv"], ["orders_jan.csv", "orders_feb.csv"], ["export (1).csv", "export (2).csv"], ["orders part a.csv", "orders part b.csv"], ["orders.csv", "orders_more.csv"], ["orders.csv", "orders_extra.csv"], ["log_old.csv", "log_new.csv"], ["a.csv", "b.csv"]])("but not a part of one export: %s and %s", async (one, other) => {
    expect((await opened(file(one, 100), file(other, 300))).header).toBe("Ticket,Step,Date,By");
  });
  it("and where each site counts its tickets from 1, the cases can be kept apart by it", async () => {
    const numbered = (name: string) => new File([["Ticket,Step,Date,By", ...Array.from({ length: 80 }, (_, row) => `${1 + Math.floor(row / 4)},${STEPS[row % 4]},${at(row * 7 + name.length)},${["Anna", "Bernd", "Cem"][row % 3]}`)].join("\n") + "\n"], name);
    const { log, header } = await opened(numbered("north.csv"), numbered("southern.csv"));
    expect(header).toBe("Ticket,Step,Date,By,File");
    const read = await fileWithPartsApart(log, ",", "Ticket", "File", log), rows = (await read.text()).trim().split("\n").slice(1);
    expect(new Set(rows.map((row) => row.split(",")[0])).size).toBe(40);
    expect(stepsReadTogether(read)!.text).toBe("The cases of each file are kept apart: 40 cases from 20 with rows in several.");
  });
  it("nor where the files hold rows of each other", async () => {
    expect((await opened(file("repairs_north.csv", 100), file("repairs_south.csv", 105))).header).toBe("Ticket,Step,Date,By,File");
    const same = file("repairs_north.csv", 100), text = await same.text();
    expect((await opened(same, new File([text, "R-900,Reported,2026-03-01 08:00:00,Anna\n"], "repairs_south.csv"))).header).toBe("Ticket,Step,Date,By");
  });
});
