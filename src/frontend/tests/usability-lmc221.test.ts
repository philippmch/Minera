// Round LM-C221: a court's docket read as steps, XES files of several sites, numbered plants, the numbers of items, and the
// place a value's longer waits are told by.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, waitStandOuts } from "../src/attribute-breakdown";
import { casePartSlices, countsParts } from "../src/case-parts";
import { combinedLogFile, combinedLogOf, combinedNotice } from "../src/combined-log";
import { csvHeaderNames, csvRecords } from "../src/app-logic";
import { fileWithStepTexts, stepTexts } from "../src/csv-step-texts";
import { idsAgainSlices } from "../src/ids-again";
import { sheetLayoutText } from "../src/sheet-layout";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const START = Date.UTC(2026, 0, 5, 8);
const at = (hours: number) => new Date(START + hours * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

const FIRST = ["James", "Mary", "Robert", "Linda", "David", "Susan", "Carlos", "Wei", "Priya", "Omar"], LAST = ["Hall", "Rivera", "Smith", "Garcia", "Baker", "Nguyen", "Young", "Patel", "Kim", "Lopez", "Wright", "Scott", "Green"];
const party = (n: number) => n % 5 === 0 ? `${LAST[n % 13]} ${LAST[(n * 7 + 3) % 13]} Corp.` : n % 11 === 0 ? "City of Salem" : `${FIRST[n % 10]} ${LAST[(n * 3 + (n >> 3)) % 13]}`;

async function stepsOfTexts(texts: readonly string[]): Promise<{ steps: string[]; made: ReturnType<typeof stepTexts> } | null> {
  const csv = `Case,Filed,Docket Text\n${texts.map((text, row) => `C-${row >> 3},${at(row)},"${text}"`).join("\n")}\n`, file = await fileWithStepTexts(new File([csv], "docket.csv"), csv.slice(0, 1 << 16), csv.length > 1 << 16);
  if (!file) return null;
  const rows = csvRecords(await file.text(), false, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, ",")), column = rows[0].indexOf("Docket Text (step)");
  return { steps: rows.slice(1).map((row) => row[column]), made: stepTexts(file) };
}

describe("the entries of a court's docket", () => {
  const entries = Array.from({ length: 90 }, (_, n) => {
    const a = party(n * 13 + 1), b = party(n * 17 + 2), judge = `Judge ${LAST[n % 3]}`, own = n % 3;
    return [
      `COMPLAINT against ${b} (Filing fee $405, receipt ${1000 + n}), filed by ${a}. (Attachments: # 1 Exhibit A)(${LAST[n % 13]}, Mary)`,
      `SUMMONS Issued as to ${b}. (jmr)`,
      `NOTICE of Appearance by ${party(n * 19 + 4)} on behalf of ${b}`,
      `MOTION to ${["Dismiss", "Compel Discovery", "Seal"][own]} by ${b}. (Attachments: # 1 Memorandum)`,
      `RESPONSE in Opposition re ${n + 4} MOTION to ${["Dismiss", "Compel Discovery", "Seal"][own]} filed by ${a}.`,
      `ORDER ${n % 2 ? "granting" : "denying"} ${n + 4} Motion to ${["Dismiss", "Compel Discovery", "Seal"][own]}. Signed by ${judge} on 03/${10 + n % 18}/2026.`,
      `STIPULATION of Dismissal by ${a}, ${b}.`,
      "JUDGMENT entered. Civil case terminated.",
    ];
  }).flat();
  it("are steps without the parties, the judge and what stands in brackets", async () => {
    const { steps, made } = (await stepsOfTexts(entries))!, kinds = new Set(steps);
    expect(made!.texts).toBeGreaterThan(500);
    expect(steps.slice(0, 8)).toEqual(["COMPLAINT", "SUMMONS Issued", "NOTICE of Appearance by … on behalf", "MOTION to Dismiss", "RESPONSE in Opposition re … MOTION to Dismiss", "ORDER denying … Motion to Dismiss", "STIPULATION of Dismissal", "JUDGMENT entered. Civil case terminated"]);
    // What is asked for stays: it never stands behind "by".
    expect(kinds).toContain("MOTION to Compel Discovery");
    expect(kinds).toContain("ORDER granting … Motion to Compel Discovery");
    expect(kinds.size).toBe(17);
  });
  it("and what people write in their own words stays as it is", async () => {
    const words = "asked about the delivery of parts and will call again when invoice was not right because colleague had sent wrong form yesterday".split(" ");
    expect(await stepsOfTexts(Array.from({ length: 300 }, (_, n) => `${party(n * 7)} ${Array.from({ length: 7 }, (_, at) => words[(n * (at + 3) + at * at * 5) % words.length]).join(" ")} by ${party(n * 3 + 1)}`))).toBeNull();
  });
});

const xes = (name: string, cases: readonly string[], shift: number, more = "") => new File([`<?xml version="1.0"?>\n<log xes.version="1.0">\n${cases.map((id, index) => `<trace><string key="concept:name" value="${id}"/>${more}${["Released", "Milled", "Shipped"].map((step, place) => `<event><string key="concept:name" value="${step}"/><date key="time:timestamp" value="${at(shift + index * 9 + place).replace(" ", "T")}Z"/></event>`).join("")}</trace>`).join("\n")}\n</log>`], name);
describe("XES files of several sites", () => {
  it("say on each case which one it is from", async () => {
    const log = await combinedLogFile([xes("Turin.xes", ["T1", "T2"], 1), xes("Lyon & Sud.xes", ["L1"], 0)]), text = await log.text();
    expect(text.match(/<trace><string key="File" value="[^"]*"\/><string key="concept:name" value="\w+"/g)).toEqual(['<trace><string key="File" value="Lyon &amp; Sud"/><string key="concept:name" value="L1"', '<trace><string key="File" value="Turin"/><string key="concept:name" value="T1"', '<trace><string key="File" value="Turin"/><string key="concept:name" value="T2"']);
    expect(combinedNotice(combinedLogOf(log)!)).toContain("Which file a case is from (“Lyon & Sud”, “Turin”) is in “File”.");
  });
  it("say it on each event where the sites share their numbers", async () => {
    const log = await combinedLogFile([xes("Turin.xes", ["1", "2"], 100), xes("Lyon.xes", ["1", "2"], 0)]), text = await log.text();
    expect(text.match(/<trace\b/g)).toHaveLength(2);
    expect(text.match(/<string key="File" value="Lyon"\/><\/event>/g)).toHaveLength(6);
    expect(text.match(/<string key="File" value="Turin"\/><\/event>/g)).toHaveLength(6);
    expect(combinedLogOf(log)).toMatchObject({ joinedCases: 2, from: { column: "File", events: true } });
  });
  it("and offer to keep these apart, also where one site's cases come after the other's", () => {
    const cases = (second: readonly number[]): Trace[] => Array.from({ length: 40 }, (_, index) => ({ case_id: String(index + 1), attributes: {}, events: [...[0, 1, 2].map((activity) => ({ activity, file: "Lyon", hours: index + activity })), ...second.map((activity, place) => ({ activity, file: "Turin", hours: 900 + index + place }))].map(({ activity, file, hours }) => ({ activity, timestamp: new Date(START + hours * 3_600_000).toISOString(), attributes: { File: file } })) }));
    expect(wholly(casePartSlices(cases([0, 1, 2])))).toMatchObject({ column: "File", several: 1 });
    // A case that goes on at another site is one.
    expect(wholly(casePartSlices(cases([1, 2])))).toBeNull();
    const steps = ["Released", "Milled", "Shipped"].map((name, step) => ({ name, count: 80, start_count: step ? 0 : 40, end_count: step === 2 ? 40 : 0, rework_cases: 40 }));
    expect(wholly(idsAgainSlices(cases([0, 1, 2]), steps))).toBeNull();
    expect(wholly(idsAgainSlices(cases([0, 1, 2]).map((trace) => ({ ...trace, events: trace.events.map((event) => ({ ...event, attributes: {} })) })), steps))).toMatchObject({ cases: 40 });
  });
  it("but not the months or parts of one export, nor where the cases say it", async () => {
    for (const [one, two] of [["jan 2026.xes", "feb 2026.xes"], ["log part 1.xes", "log part 2.xes"]]) expect(await (await combinedLogFile([xes(one, ["1"], 0), xes(two, ["2"], 9)])).text()).not.toContain('"File"');
    const site = (name: string) => `<string key="Site" value="${name}"/>`;
    expect(await (await combinedLogFile([xes("Lyon.xes", ["1"], 0, site("Lyon")), xes("Turin.xes", ["2"], 9, site("Turin"))])).text()).not.toContain('"File"');
  });
});

describe("numbered plants", () => {
  const table = (name: string, from: number) => new File([`Job,Operation,Time\n${Array.from({ length: 30 }, (_, row) => `J${from + Math.floor(row / 3)},${["Released", "Milled", "Shipped"][row % 3]},${at(from + row)}`).join("\n")}\n`], name);
  it("are told apart, the parts of an export are not", async () => {
    const plants = await combinedLogFile([table("plant 1.csv", 100), table("plant 2.csv", 200)]);
    expect((await plants.text()).split("\n").slice(0, 2)).toEqual(["Job,Operation,Time,File", `J100,Released,${at(100)},Plant 1`]);
    expect(sheetLayoutText(plants)).toContain("“Plant 2”");
    expect((await (await combinedLogFile([table("Lager_01 export.csv", 100), table("Lager_02 export.csv", 200)])).text()).split("\n")[1]).toMatch(/,Lager 01$/);
    for (const name of ["events", "export", "part"]) expect((await (await combinedLogFile([table(`${name} 1.csv`, 100), table(`${name} 2.csv`, 200)])).text()).split("\n")[0]).toBe("Job,Operation,Time");
  });
});

describe("the number of an item", () => {
  const orders = (parts: readonly string[]): Trace[] => Array.from({ length: 60 }, (_, order) => ({ case_id: `P${order}`, attributes: {}, events: ["Ordered", "Received"].flatMap((_, activity) => parts.map((part, place) => ({ activity, timestamp: new Date(START + (order * 50 + activity * 20 + place + (activity && place ? order % 7 : 0)) * 3_600_000).toISOString(), attributes: { Item: part, Buyer: order % 2 ? "Ann" : "Bo" } }))) }));
  it("is no kind of order, what the item is may be one", () => {
    const restates = (parts: readonly string[]) => attributeBreakdowns(orders(parts)).find(({ key }) => key === "Item")?.restates;
    expect(countsParts(wholly(casePartSlices(orders(["00010", "00020"])))!)).toBe(true);
    expect(restates(["00010", "00020"])).toBe("case");
    expect(restates(["1", "2", "3"])).toBe("case");
    expect(restates(["Bolts", "Steel plates"])).toBeUndefined();
    expect(restates(["471102", "938841"])).toBeUndefined();
  });
});

describe("the places a value's cases wait longer at", () => {
  it("begin with the one most of them come to", () => {
    const names = ["Checked", "Checked again", "Sorted"], bags: Trace[] = Array.from({ length: 1200 }, (_, bag) => {
      const slow = bag % 4 === 0, twice = bag % 24 < 2, wait = (slow ? 16 : 4) + bag % 3, again = (slow ? 20 : 4) + bag % 3, begin = START + bag * 60_000;
      return { case_id: `B${bag}`, attributes: { Belt: slow ? "B4" : `B${bag % 4}` }, events: [[0, 0], ...(twice ? [[1, again], [2, again + 60 + bag % 5]] : [[2, wait]])].map(([activity, minutes]) => ({ activity, timestamp: new Date(begin + minutes * 60_000).toISOString() })) };
    });
    const found = waitStandOuts(bags, attributeBreakdowns(bags), names).find(({ value }) => value === "B4")!;
    expect(found).toMatchObject({ step: 2, direction: "before" });
    expect(found.cases).toBeGreaterThan(200);
    expect(found.further?.some(({ cases }) => cases <= 100)).toBe(true);
  });
});
