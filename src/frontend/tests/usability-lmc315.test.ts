// Round LM-C315: codes known the world over are read in words from the start, joined SAP tables, public tenders and a parliament's bills open by the right columns.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { bookedSentence } from "../src/booked-hours";
import { amountsOfLogSlices, chosenAmount } from "../src/case-amounts";
import { codeWords, codeWordsText, fileWithCodeWords, stepInWords, wordsColumn } from "../src/code-words";
import { guessedCsvRoles, nameOfId } from "../src/components/CsvColumnPicker";
import { machineBeside } from "../src/csv-column-guess";
import { fileWithPlainNames, plainNames } from "../src/csv-headerless";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { stepsAreResults } from "../src/results-by";
import { codedSteps, surelyCoded, wordsKnownAs } from "../src/sap-codes";
import { numbersPeople } from "../src/column-doubles";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const csv = (name: string, text: string) => new File([text], name, { type: "text/csv" });
const table = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.join(",")).join("\n") + "\n";
const cellsOf = async (file: File) => (await file.text()).trim().split("\n").map((line) => line.split(","));
const HOUR = 3_600_000, BEGIN = Date.parse("2025-03-03T08:00:00Z");
const when = (hours: number) => new Date(BEGIN + hours * HOUR);
const day = (hours: number) => when(hours).toISOString().slice(0, 10), clock = (hours: number) => when(hours).toISOString().slice(11, 19);

/** Goods movements of orders as SAP's MB51 lists them: issued, received, released, moved. */
const MB51 = ["Material Description", "Plnt", "MvT", "Mat. Doc.", "Pstng Date", "Time", "Order", "User Name"];
const movements = Array.from({ length: 30 }, (_, order) => ["261", "101", "321", "311"].map((code, step) => [step ? "Pump" : "Steel sheet", `1${order % 2}00`, code, 4900 + order * 4 + step, day(order * 7 + step * 30), clock(order * 7 + step * 30.3), 1000400 + order, ["KSCHULZ", "MWEBER", "TNOWAK"][(order + step) % 3]].map(String))).flat();

describe("round LM-C315: codes in words from the start", () => {
  it("writes SAP's movement types in words beside the codes, and takes them for the step", async () => {
    const text = table([MB51, ...movements]), opened = await fileWithCodeWords(csv("MB51.csv", text), text, false), [names, ...cells] = await cellsOf(opened!);
    expect(names.at(-1)).toBe("MvT (in words)");
    expect(cells.slice(0, 4).map((row) => row.at(-1))).toEqual(["Goods issue for order", "Goods receipt", "Quality inspection to unrestricted stock", "Transfer between storage locations"]);
    expect(cells[0][2]).toBe("261");
    expect(codeWordsText(opened)).toBe("“MvT” holds SAP movement types. They are read in words, as “MvT (in words)” (“261” is “Goods issue for order”, “101” is “Goods receipt” …). To see the codes instead, choose “MvT” as the activity.");
    // The kind of goods was the step, and the clock was lost with the other columns that differ on every row.
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "Order", activityColumn: "MvT (in words)", timestampColumn: "\u0000date+time", resourceColumn: "User Name" });
    // A file that has the words is not read again.
    expect(codeWords(names, cells)).toBeNull();
  });
  it("takes the kind of history before the movement types, which its goods alone have", () => {
    const history = Array.from({ length: 20 }, (_, order) => [["1", "101"], ["2", ""]].map(([kind, moved], step) => [`45000${order}`, kind, moved, day(order * 9 + step * 40)])).flat();
    const found = codeWords(["EBELN", "VGABE", "BWART", "BUDAT"], history)!;
    expect(found).toMatchObject({ at: 1, named: [["1", "Goods receipt"], ["2", "Invoice receipt"]] });
    expect(codeWords(["EBELN", "BWART", "VGABE", "BUDAT"], history.map(([order, kind, , date], at) => [order, at % 2 ? "101" : "122", kind, date]))!.at).toBe(2);
  });
  it("leaves a table alone that says the steps in words, or whose numbers are not surely codes", () => {
    const texts: Record<string, string> = { 261: "GI for order", 101: "GR goods receipt", 321: "TF quality to unrestr.", 311: "TF tfr. within plant" };
    expect(codeWords([...MB51, "Movement Type Text"], movements.map((row) => [...row, texts[row[2]]]))).toBeNull();
    expect(codeWords([...MB51, "Activity"], movements.map((row) => [...row, "Posted"]))).toBeNull();
    expect(codeWords([...MB51.slice(0, 2), "Batch", ...MB51.slice(3)], movements)).toBeNull();
    expect(codeWords(MB51, movements.map((row, at) => at % 3 ? [...row.slice(0, 2), `9${at % 9}7`, ...row.slice(3)] : row))).toBeNull();
    expect(codeWords(MB51, movements.slice(0, 12))).toBeNull();
    expect(surelyCoded("MvT", ["101", "101", ""])).toBeNull();
    expect(surelyCoded("Status", ["ARR", "DEP", "ARR"])).toBeNull();
    expect(surelyCoded("Status", ["RCS", "DEP", "ARR"])?.what).toBe("air cargo's status codes");
    // What a user called up in SAP is told where it is the step, as before.
    expect(surelyCoded("TCODE", ["ME21N", "MIRO"])).toBeNull();
    expect(codedSteps(["ME21N", "MIRO"], "TCODE")?.what).toBe("SAP transactions");
  });
  it("says of a payment in process what the bank waits for", async () => {
    const way = [["RCVD", ""], ["ACSP", "G000"], ["ACSP", "G002"], ["ACSP", ""], ["ACCC", ""]], rows = Array.from({ length: 12 }, (_, pay) => way.map(([status, reason], step) => [`E2E${pay}`, status, reason, when(pay * 3 + step).toISOString(), ["COBADEFF", "DEUTDEFF"][step % 2]])).flat();
    const text = table([["EndToEndId", "TxSts", "StsRsn", "StatusDateTime", "AgentBIC"], ...rows]), opened = await fileWithCodeWords(csv("gpi.csv", text), text, false), [names, ...cells] = await cellsOf(opened!);
    expect(cells.slice(0, 5).map((row) => row.at(-1))).toEqual(["Received", "Passed to the next bank", "Held for a check by the bank", "Settlement in process", "Credited to the payee"]);
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "EndToEndId", activityColumn: "TxSts (in words)", timestampColumn: "StatusDateTime" });
    expect(stepInWords(wordsKnownAs("the banks' status codes (ISO 20022)"), "RJCT", "G002")).toBe("Rejected");
  });
  it("reads the stages of public tenders by their id, and the buyer by name", async () => {
    const tags = ["[planning]", "[tender]", "[award]", "[contract]"], rows = Array.from({ length: 24 }, (_, lot) => tags.map((tag, step) => [`ocds-213czf-${lot}`, `ocds-213czf-${lot}-${step}`, when(lot * 20 + step * 300).toISOString(), tag, `GB-${lot % 3}`, ["Ministry of Health", "City of Leeds", "Highways Agency"][lot % 3], `T${lot}`])).flat();
    const text = table([["ocid", "id", "date", "tag", "buyer.id", "buyer.name", "tender.id"], ...rows]), opened = await fileWithCodeWords(csv("releases.csv", text), text, false), [names, ...cells] = await cellsOf(opened!);
    expect(cells.slice(0, 4).map((row) => row.at(-1))).toEqual(["Planned", "Tender published", "Awarded", "Contract signed"]);
    expect(codeWordsText(opened)).toContain("(“planning” is “Planned”, “tender” is “Tender published” …)");
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "ocid", activityColumn: wordsColumn("tag"), timestampColumn: "date", resourceColumn: "buyer.name" });
    expect(surelyCoded("tag", ["[tender]", "[award, contract]"])!.words("[award, contract]")).toBe("Awarded, Contract signed");
    expect(surelyCoded("tag", ["urgent", "later"])).toBeNull();
  });
});

describe("round LM-C315: columns by the right names", () => {
  it("drops SAP's table names from the fields of joined tables, unless two would be called the same", async () => {
    expect(plainNames(["MBLNR", "BUDAT_MKPF", "CPUTM_MKPF", "EKKO-EBELN", "MSEG~BWART", "Order_no"])).toEqual(["MBLNR", "BUDAT", "CPUTM", "EBELN", "BWART", "Order_no"]);
    expect(plainNames(["EKKO-AEDAT", "EKPO-AEDAT", "EKPO-MATNR"])).toEqual(["EKKO-AEDAT", "EKPO-AEDAT", "MATNR"]);
    expect(plainNames(["Date_MKPF", "EKKO", "EKKO_2"])).toEqual(["Date_MKPF", "EKKO", "EKKO_2"]);
    const text = "EBELN;BUDAT_MKPF\n4500000001;20250204\n", opened = await fileWithPlainNames(csv("m.csv", text), text);
    expect(await opened!.text()).toBe("EBELN;BUDAT\n4500000001;20250204\n");
  });
  it("names who did a step by name where each number has one", () => {
    const names = ["ticket", "agent_id", "agent_name"], rows = [["1", "a7", "Ines"], ["2", "a8", "Tom"], ["3", "a7", "Ines"], ["4", "", ""]];
    expect(nameOfId(names, rows, { caseColumn: "ticket", resourceColumn: "agent_id" })).toBe("agent_name");
    expect(nameOfId(names, [...rows, ["5", "a9", "Ines"]], { resourceColumn: "agent_id" })).toBeUndefined();
    expect(nameOfId(names, [...rows, ["5", "a7", "Ina"]], { resourceColumn: "agent_id" })).toBeUndefined();
    expect(nameOfId(names, [...rows, ["5", "a9", ""]], { resourceColumn: "agent_id" })).toBeUndefined();
    expect(nameOfId(names, rows, { activityColumn: "agent_name", resourceColumn: "agent_id" })).toBeUndefined();
    expect(nameOfId(["id", "name"], [["1", "Ines"]], { resourceColumn: "id" })).toBeUndefined();
  });
  it("takes the robot for who worked on a queue's items, most of which are done in one go", () => {
    const rows = Array.from({ length: 60 }, (_, item) => [`INV-${item % 50}`, item % 9 ? "Successful" : "Failed", `RPA-VM0${item % 50 % 3}`]), roles = { caseColumn: "Reference", activityColumn: "Status" };
    expect(machineBeside(["Reference", "Status", "Robot"], rows, roles)).toBe("Robot");
    expect(machineBeside(["Reference", "Status", "Machine"], rows, roles)).toBeNull();
  });
});

describe("round LM-C315: texts whose values only come later in a file", () => {
  // Sorted by date: all bills are introduced first, the votes come at the end.
  const bills = Array.from({ length: 420 }, (_, k) => k), pad = "x".repeat(60);
  const rows = [...bills.map((k) => [`HB ${k}`, "Introduced in House", day(k), pad]), ...bills.map((k) => [`HB ${k}`, "Read second time", day(500 + k), pad]), ...bills.map((k) => [`HB ${k}`, `Read third time; passed House; Ayes ${50 + k % 47}; Nays ${k % 41}`, day(1000 + k), pad])];
  const text = table([["bill", "description", "date", "note"], ...rows]);
  it("reads them without the values", async () => {
    const opened = await fileWithStepTexts(csv("bills.csv", text), text.slice(0, 1 << 16), true), read = stepTexts(opened)!;
    expect(read).toMatchObject({ name: "description", steps: 3 });
    expect(read.example[1]).toBe("Read third time; passed House");
  });
  it("leaves steps alone that say the same everywhere", async () => {
    const plain = table([["bill", "description", "date", "note"], ...rows.map((row, k) => [row[0], k % 2 ? "Introduced in House" : "Read second time", row[2], row[3]])]);
    expect(await fileWithStepTexts(csv("bills.csv", plain), plain.slice(0, 1 << 16), true)).toBeNull();
  });
});

/** What the report says of a log: the lines of its sections. */
type Row = readonly [step: number, hours: number, who?: string | null, columns?: Record<string, string>];
function told(steps: readonly string[], cases: readonly (readonly Row[])[], also: (found: ReportFindings) => ReportFindings = (found) => found): { summary: string[]; differences: string[] } {
  const traces = cases.map((rows, id) => ({ case_id: `C${id}`, attributes: {}, events: rows.map(([activity, hours, who = null, attributes = {}]) => ({ activity, resource: who, timestamp: when(id * 2 + hours).toISOString(), attributes })) })) as unknown as Trace[];
  const paths = new Map<string, number>(), people = new Map<string, number>(), all = traces.flatMap(({ events }) => events), count = (test: (trace: Trace) => boolean) => traces.filter(test).length;
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); for (const { resource } of events) if (resource) people.set(resource, (people.get(resource) ?? 0) + 1); }
  const data = { dataset: "log.csv", trace_count: traces.length, event_count: all.length, traces, resources: { resources: [...people].map(([name, event_count]) => ({ name, event_count })) }, performance: { timed_traces: traces.length, edges: [] }, edges: [],
    activities: steps.map((name, step) => ({ name, count: all.filter(({ activity }) => activity === step).length, start_count: count(({ events }) => events[0].activity === step), end_count: count(({ events }) => events.at(-1)!.activity === step), rework_cases: 0 })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
  const sections = reportSections(also(wholly(reportFindingSlices({ data, traces, logSpan: null, working: { on: false, text: "" }, map: null, mapNote: null } as never)))), lines = (id: string) => sections.find((section) => section.id === id)?.blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []) ?? [];
  return { summary: lines("summary"), differences: lines("differences") };
}

describe("round LM-C315: what comes of tries", () => {
  const STATES = ["Successful", "Retried", "Failed"];
  /** 300 items of a queue, each by the robot that is free; `often`: every how many of a robot's tries go wrong. */
  const queue = (often: readonly number[]) => { const tries = often.map(() => 0);
    return Array.from({ length: 300 }, (_, item) => { const rows: Row[] = []; let step = 1;
      for (let at = 0; step === 1; at++) { const robot = (item * 7 + at * 5 + (item >> 3)) % often.length; step = ++tries[robot] % often[robot] ? 0 : at < 2 ? 1 : 2; rows.push([step, at, `VM0${robot + 1}`, { Vendor: `V${item % 4 + 1}`, Exception: step ? `${item % 9 ? "Application" : "Business"} Exception` : item % 5 ? "" : "Slow" }]); }
      return rows; }); };
  it("names the robot whose items go wrong", () => {
    const { summary, differences } = told(STATES, queue([25, 25, 3])), line = summary.find((own) => own.includes(" results by "))!;
    // Round LM-C328: a log whose column of people has no word for them says who, not "Case owner".
    expect(line).toMatch(/^3\d% of the \d+ results by “VM03” are “Retried”(?: or “Failed”)?, [45]% of the \d+ others\.$/);
    expect(differences).toContain(line);
    // The exception is only written down where something went wrong.
    expect(summary.filter((own) => / results (?:with|by) /.test(own))).toHaveLength(1);
  });
  it("names none where all do alike, and only counts where all steps are results", () => {
    expect(told(STATES, queue([9, 9, 9])).summary.filter((line) => / results (?:with|by) /.test(line))).toEqual([]);
    expect(stepsAreResults(["passed", "failed", "skipped"])).toBe(true);
    expect(stepsAreResults(["Received", "Passed", "Failed"])).toBe(false);
    expect(stepsAreResults(["Passed", "Skipped"])).toBe(false);
  });
  it("counts the hours of robots as those of systems", () => {
    const booked = (people: string[]) => plainText(bookedSentence({ people, periods: ["May"], unit: "month", whole: [true], measures: [{ total: 7200, byPerson: people.map(() => 3600), byPeriod: [7200] }] } as never));
    expect(booked(["RPA-VM01", "RPA-VM02"])).toMatch(/^2 hours by 2 systems: /);
    expect(booked(["RPA-VM01", "Lena Vogt"])).toMatch(/by 2 people and systems: /);
    expect(booked(["Ana Ruiz", "Lena Vogt"])).toMatch(/by 2 people: /);
  });
});

describe("round LM-C315: what is not added up or told twice", () => {
  const orders = (units: readonly string[], unit = "MEINS") => Array.from({ length: 60 }, (_, id) => ({ case_id: `P${id}`, attributes: {}, events: [0, 1].map((activity) => ({ activity, resource: null, timestamp: when(id * 5 + activity).toISOString(), attributes: { MENGE: String(5 + id % 7 + activity), [unit]: units[id % units.length], Amount: String(100 + id) } })) })) as unknown as Trace[];
  const amountOf = (traces: Trace[]) => chosenAmount(wholly(amountsOfLogSlices(traces, ["Issued", "Received"])), [])?.label ?? null;
  it("adds up no kilograms and pieces", () => {
    const without = (traces: Trace[]) => { for (const { events } of traces) for (const { attributes } of events) delete attributes!.Amount; return traces; };
    expect(amountOf(without(orders(["ST"])))).toBe("MENGE");
    expect(amountOf(without(orders(["ST", "KG"])))).toBeNull();
    // A hospital's units are none a quantity is counted in.
    expect(amountOf(without(orders(["Surgery", "Cardiology"], "Unit")))).toBe("MENGE");
    expect(amountOf(orders(["ST", "KG"]))).toBe("Amount");
  });
  it("tells a step once, not again by the text it was read from", () => {
    const names = ["Introduced", "Read first time, referred to Finance", "Read first time, referred to Health", "Passed"], cases = Array.from({ length: 120 }, (_, id): Row[] => { const slow = id % 4 === 0, step = slow ? 1 : 2;
      return [[0, 0, null, { description: "Introduced" }], [step, 24, null, { description: `Read first time, referred to ${slow ? "Finance" : "Health"}` }], [3, slow ? 900 + id : 120 + id, null, { description: `Passed, Ayes ${40 + id % 6}, Nays ${id % 5}` }]]; });
    const both = (text: string) => { const { summary, differences } = told(names, cases, (found) => ({ ...found, longer: [{ level: "event", key: "description", value: text, row: { value: text, label: text, values: [text], cases: 30, events: 30 }, label: `description holding “${text}”`, cases: 30, others: 90, median: 3_300_000, othersMedian: 660_000 }, ...found.longer] as never })); return [...summary, ...differences]; };
    expect(both("Ayes 40").filter((line) => line.includes("description holding"))).not.toEqual([]);
    for (const text of ["Read first time, referred to Finance", "referred to Finance"]) {
      const all = both(text);
      expect(all.some((line) => /referred to Finance”/.test(line))).toBe(true);
      expect(all.filter((line) => line.includes("description holding"))).toEqual([]);
    }
  });
  it("calls a buyer by name, not by the number beside it", () => {
    const events = (value: string, name: string, at: number) => ({ activity: at % 2, resource: name, timestamp: when(at).toISOString(), attributes: { "buyer.id": value } });
    const traces = Array.from({ length: 60 }, (_, id) => ({ case_id: `T${id}`, attributes: {}, events: [events(`GB-GOR-${id % 3 + 1}`, ["Ministry of Health", "City of Leeds", "Highways Agency"][id % 3], id * 2)] })) as unknown as Trace[];
    const restated = () => wholly(attributeBreakdownSlices(traces)).find(({ key }) => key === "buyer.id")?.restates;
    expect(restated()).toBe("code");
    expect(numbersPeople(traces, "buyer.id")).toBe(true);
    for (const { events } of traces) for (const { attributes } of events) attributes!["Department code"] = attributes!["buyer.id"];
    expect(numbersPeople(traces, "Department code")).toBe(true);
    expect(numbersPeople(traces, "machine.id")).toBe(false);
  });
});
