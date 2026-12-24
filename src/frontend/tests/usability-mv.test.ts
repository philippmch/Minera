import { afterEach, describe, expect, it, vi } from "vitest";
import { attributeBreakdowns, attributeBreakdownSlices, type AttributeBreakdown } from "../src/attribute-breakdown";
import { partGroupingSlices, startGrouping, startGroupingSlices, type CaseSpans } from "../src/case-groups";
import { repeatsEvents, repeatsEventSlices } from "../src/csv-doubled-rows";
import { dottedColorColumnSlices } from "../src/dotted-chart";
import { casesOfLogSlices } from "../src/flat-cases";
import { jsonRecordsTable, parsedInPieces } from "../src/json-table";
import { UTC_CLOCK } from "../src/log-clock";
import { logPartSlices } from "../src/log-parts";
import { caseEndings, caseEndingSlices } from "../src/open-cases";
import { fileWithPick, openableLogFile } from "../src/opened-log-file";
import { resourceWork, resourceWorkSlices } from "../src/resource-work";
import { xlsxBlob } from "../src/sheet-export";
import { inSlices, known, nextTurn, sharedSlices, turnTaker, wholly, type Slices } from "../src/slices";
import type { Trace } from "../src/types";
import { workingSchedule } from "../src/working-hours";
import { readThrough, SharedStringReader, SheetReader } from "../src/xlsx-cells";
import { excelDate, rowsCsv, rowsCsvSlices, sheetRows, shownNumber, workbookSheets, xlsxCsv } from "../src/xlsx-table";
import { zippedParts } from "./zipped-parts";

afterEach(() => vi.restoreAllMocks());

const bytes = (text: string) => new TextEncoder().encode(text);
/** Numbers that look random and are the same in every run. */
const randoms = (seed: number) => (below: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * below); };

const SHEET = `<?xml version="1.0"?><worksheet xmlns="x"><!-- it's a row: <row> --><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><r><t>Team </t></r><r><t>&amp; é</t></r><rPh sb="0" eb="1"><t>hint</t></rPh></is></c></row>
<row r="2" spans="1:3"><c r="A2"><v>4500001</v></c><c r="B2" s="1"><v>45000.5</v></c><c r="C2" t="str"><f>IF(A2&gt;1,"a>b","")</f><v>a&gt;b</v></c></row>
<row r="3"/>
<row r='4'><c r='AB4' t='b'><v>1</v></c><c t="n"><v>7</v></c></row>
<row r="5"><c r="A5"/><c r="B5" t="e"><v>#N/A</v></c></row>
<row r="6"><c r="A6" s="1"/></row></sheetData><extLst><row r="9"><c r="A9"><v>9</v></c></row></extLst></worksheet>`;
const ROWS = [["Case", "When <", "Team & é"], ["4500001", "2023-03-15 12:00:00", "a>b"], [], [...Array<string>(27).fill(""), "TRUE", "7"], ["", "#N/A"]];
const reader = () => new SheetReader(["Case", "When <"], [false, "date"], shownNumber);

describe("a worksheet read from its bytes", () => {
  it("has the same rows wherever the pieces end", () => {
    expect(sheetRows(SHEET, ["Case", "When <"], [false, "date"])).toEqual(ROWS);
    // As many rows as make several reads of it, cut at odd places.
    const body = SHEET.slice(SHEET.indexOf("<row r=\"1\""), SHEET.indexOf("</sheetData>"));
    const long = SHEET.replace(body, () => body.repeat(400)), data = bytes(long), expected = Array.from({ length: 400 }, () => [...ROWS, [""]]).flat();
    expected.pop();
    for (const size of [997, 65_536, 131_072, data.length]) {
      const read = reader();
      for (let at = 0; at < data.length; at += size) read.push(data.subarray(at, at + size));
      expect(read.end()).toEqual(expected);
    }
  });

  it("reads one row larger than what is held at a time", () => {
    const text = "x".repeat(700_000), read = reader(), data = bytes(`<sheetData><row><c t="inlineStr"><is><t>${text}</t></is></c><c><v>1</v></c></row><row><c><v>2</v></c></row></sheetData>`);
    for (let at = 0; at < data.length; at += 50_000) read.push(data.subarray(at, at + 50_000));
    expect(read.end()).toEqual([[text, "1"], ["2"]]);
  });

  it("knows elements with a prefix, and shared texts of several runs", async () => {
    const prefixed = SHEET.replace(/<(\/?)([a-z])/gi, "<$1x:$2").replace("<x:?xml", "<?xml");
    expect(sheetRows(prefixed, ["Case", "When <"], [false, "date"])).toEqual(ROWS);
    const texts = new SharedStringReader();
    await readThrough(new Blob([`<sst><si><t>Case</t></si><si/><si><r><t xml:space="preserve">a </t></r><r><t>&lt;b&#233;</t></r><rPh><t>no</t></rPh></si><si><t/></si></sst>`]).stream(), texts);
    expect(texts.end()).toEqual(["Case", "", "a <bé", ""]);
  });

  it("stops when the file is no longer wanted", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(readThrough(new Blob([SHEET]).stream(), reader(), stop.signal)).rejects.toThrow();
  });
});

describe("a workbook", () => {
  const table = { name: "Log", columns: [{ header: "case" }, { header: "activity" }, { header: "note" }], rows: Array.from({ length: 300 }, (_, row) => [`c${row}`, row % 2 ? "Pay, by card" : "Ship", `said "${row}"`]) };

  it("reads as it was written, also as Zip64 and with a prefix on every element", async () => {
    const csv = await xlsxCsv(await (await xlsxBlob([table])).arrayBuffer());
    expect(csv.split("\n").slice(0, 3)).toEqual(["case,activity,note", 'c0,Ship,"said ""0"""', 'c1,"Pay, by card","said ""1"""']);
    const parts = (prefix: string): [string, string][] => {
      const e = (text: string) => text.replace(/<(\/?)(?=[a-zA-Z])/g, `<$1${prefix}`), space = prefix ? `xmlns:x="m"` : `xmlns="m"`;
      return [
        ["xl/workbook.xml", e(`<workbook ${space} xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>`)],
        ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Type="t/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
        ["xl/sharedStrings.xml", e(`<sst ${space}><si><t>case</t></si><si><t>step</t></si></sst>`)],
        ["xl/worksheets/sheet1.xml", e(`<worksheet ${space}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2" t="str"><v>go</v></c></row></sheetData></worksheet>`)],
      ];
    };
    for (const zip64 of [false, true]) for (const prefix of ["", "x:"]) {
      const [sheet, ...others] = await workbookSheets(new Blob([zippedParts(parts(prefix), zip64) as BlobPart]));
      expect(others).toEqual([]);
      expect(sheet).toEqual({ name: "A", hidden: false, rows: [["case", "step"], ["1", "go"]] });
    }
  });

  it("is read once for its columns and for being opened, and again for another sheet", async () => {
    const other = { ...table, name: "Other", rows: table.rows.map((row) => [...row].reverse()) };
    const file = new File([await xlsxBlob([table, other])], "log.xlsx"), first = await openableLogFile(file);
    expect(await openableLogFile(file)).toBe(first);
    const picked = await openableLogFile(fileWithPick(file, { sheet: "Other" }));
    expect(picked).not.toBe(first);
    expect((await picked.text()).split("\n")[1]).toBe('"said ""0""",Ship,c0');
    const plain = new File(["case,activity\n1,a\n"], "log.csv");
    expect(await openableLogFile(plain)).toBe(plain);
  });

  it("is written as CSV in pieces that make the same text", () => {
    const rows = [["", ""], ["a", "b", "c"], ...Array.from({ length: 30_000 }, (_, row) => [`${row}`, `x,${"y".repeat(60)}`])];
    const pieces = wholly(rowsCsvSlices(rows));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join("")).toBe(rowsCsv(rows));
    expect(rowsCsv(rows).split("\n").slice(0, 2)).toEqual(["a,b,c", `0,"x,${"y".repeat(60)}",`]);
  });

  it("tells the same day for every time of it", () => {
    expect([excelDate(45000), excelDate(45000.25), excelDate(45001), excelDate(45000)]).toEqual([excelDate(45000), "2023-03-15 06:00:00", excelDate(45001), excelDate(45000)]);
    expect(excelDate(45000, true)).not.toBe(excelDate(45000));
  });
});

describe("a long JSON list parsed in pieces", () => {
  it("is what it is parsed whole", async () => {
    const next = randoms(5), text = () => ["},{", "}, {\"id\": 1}", "\\", "\"", "[", "é\n", "plain"][next(7)];
    const value = (deep: number): unknown => next(4) || deep > 3 ? [text(), next(1000), null, true, -1.5][next(5)] : next(2) ? Array.from({ length: next(4) }, () => ({ id: value(deep + 1), of: text() })) : { id: text(), more: value(deep + 1) };
    for (let round = 0; round < 40; round++) {
      const list = Array.from({ length: 200 }, (_, id) => next(9) ? { id, a: value(0), b: value(0) } : { [text()]: value(0) });
      const whole = JSON.stringify(list, null, round % 3 ? undefined : 2);
      for (const size of [64, 700]) expect(await parsedInPieces(whole, undefined, size)).toEqual(list);
    }
    for (const odd of ["[]", " [1,2,3]", `{"a":[{"b":1},{"b":2}]}`, `[${Array(200).fill("[{\"a\":1},{\"a\":2}]").join(",")}]`]) expect(await parsedInPieces(odd, undefined, 8)).toEqual(JSON.parse(odd));
    for (const broken of [`[${'{"a":1},'.repeat(100)}]`, `[${'{"a":1},'.repeat(100)}{"a":2}`, `[${'{"a":1},'.repeat(50)}{"a":2}] x`]) await expect(parsedInPieces(broken, undefined, 32)).rejects.toThrow(SyntaxError);
  });

  it("opens as the table it was", async () => {
    const records = Array.from({ length: 900 }, (_, id) => ({ id: `o${id % 90}`, step: ["a", "b"][id % 2], at: `2024-01-01T00:${String(id % 60).padStart(2, "0")}:00Z`, ...(id > 500 ? { late: "x" } : {}) }));
    const table = await jsonRecordsTable(new File([JSON.stringify(records)], "r.json"));
    const lines = (await table!.text()).trim().split("\n");
    expect(lines[0]).toBe("id,step,at,late");
    expect(lines).toHaveLength(901);
    expect([lines[1], lines[900]]).toEqual(["o0,a,2024-01-01T00:00:00Z,", "o89,b,2024-01-01T00:59:00Z,x"]);
  });
});

describe("work over a big log's cases", () => {
  const steps = (count: number, done: string[], name = "") => function* (): Slices<string> { for (let at = 0; at < count; at++) { done.push(`${name}${at}`); yield; } return `${name}done`; };

  it("is done once for the views that ask for it, together when at the same time", () => {
    const share = sharedSlices<string>(), log = [{}], done: string[] = [], make = vi.fn(steps(4, done));
    const one = share(log, [1], make), two = share(log, [1], make);
    one.next(); two.next(); one.next();
    expect(done).toEqual(["0", "1", "2"]);
    expect([wholly(two), wholly(one), wholly(share(log, [1], make))]).toEqual(["done", "done", "done"]);
    expect(done).toEqual(["0", "1", "2", "3"]);
    expect(make).toHaveBeenCalledTimes(1);
    // Other options, or another log, are another question.
    wholly(share(log, [2], make)); wholly(share([{}], [1], make));
    expect(make).toHaveBeenCalledTimes(3);
  });

  it("goes on where a view that left stopped, and starts again after an error", () => {
    const share = sharedSlices<string>(), log = {}, done: string[] = [];
    const left = share(log, [], steps(3, done));
    left.next(); left.return("");
    expect(wholly(share(log, [], steps(3, done, "again ")))).toBe("done");
    expect(done).toEqual(["0", "1", "2"]);
    let calls = 0;
    const failing = function* (): Slices<string> { yield; if (++calls === 1) throw new Error("no"); return "well"; };
    expect(() => wholly(share(log, ["f"], failing))).toThrow("no");
    expect(wholly(share(log, ["f"], failing))).toBe("well");
  });

  it("shares one task's time among everything begun in it", async () => {
    await nextTurn();
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const before: number[] = [];
    let first = true;
    const slow = function* (): Slices<number> { for (let at = 0; at < 3; at++) { if (first) before.push(at); now += 20; yield; } return 1; };
    const all = Array.from({ length: 10 }, () => inSlices(slow()));
    first = false;
    // Ten of them took 24 ms each before the page had its turn.
    expect(before).toHaveLength(2);
    expect(await Promise.all(all)).toEqual(Array(10).fill(1));
    expect(await inSlices(known(3))).toBe(3);
    const turn = turnTaker(undefined, 24);
    expect(turn()).toBeUndefined();
    now += 24;
    expect(turn()).toBeInstanceOf(Promise);
  });
});

describe("what the views read of the cases", () => {
  const next = randoms(7), names = ["a", "b", "c", "d", "e"];
  const logOf = (size: number) => Array.from({ length: size }, (_, id): Trace => ({
    case_id: `c${id}`, attributes: next(5) ? { region: ["N", "S", "W"][next(3)], amount: String(next(5000)), due: `2024-0${1 + next(9)}-11` } : {},
    events: Array.from({ length: 1 + next(6) }, (_, at) => ({ activity: next(5), resource: next(4) ? `p${next(6)}` : undefined, timestamp: new Date(Date.UTC(2024, next(9), 1 + next(20), at)).toISOString(),
      attributes: (next(6) ? { team: ["x", "y", ""][next(3)], tags: ["a, b", "b, c", "a", "b", "c", "a, c"][next(6)], cost: String(next(900)) } : {}) as Record<string, string> })),
  } as unknown as Trace));

  it("finds each part's cases in one look at a case as when each part is asked", () => {
    let compared = 0;
    for (let round = 0; round < 6; round++) {
      const traces = logOf(400), groupings = wholly(partGroupingSlices(traces, wholly(casesOfLogSlices(traces, names)), attributeBreakdowns(traces)));
      expect(groupings.every((grouping) => grouping.placesOf)).toBe(true);
      const parts = wholly(logPartSlices(groupings, traces.length));
      expect(parts).toEqual(wholly(logPartSlices(groupings.map(({ placesOf: _, ...grouping }) => grouping), traces.length)));
      compared += parts.length;
    }
    expect(compared).toBeGreaterThan(60);
  });

  it("counts the columns and the unfinished cases once a log", () => {
    const traces = logOf(300), one = wholly(attributeBreakdownSlices(traces)), two = wholly(attributeBreakdownSlices(traces, { measure: undefined }));
    expect(two[0]).toBe(one[0]);
    // The list is each view's own to order.
    two.reverse();
    expect(wholly(attributeBreakdownSlices(traces)).map((entry: AttributeBreakdown) => entry.key)).toEqual(one.map((entry) => entry.key));
    expect(attributeBreakdowns(traces, { measure: () => 5 }).find((entry) => entry.key === "region")!.values[0].median).toBe(5);
    expect(wholly(caseEndingSlices(traces, names))).toBe(caseEndings(traces, names));
    expect(wholly(caseEndingSlices(traces, [...names].reverse()))).not.toBe(caseEndings(traces, names));
    const hours = { on: true, text: "mon-fri 09:00-17:00" };
    expect(workingSchedule(hours, UTC_CLOCK)).toBe(workingSchedule({ ...hours }, UTC_CLOCK));
    expect(workingSchedule({ ...hours, text: "mon-fri 09:00-16:00" }, UTC_CLOCK)!.dayHours).toBe(7);
  });

  it("parts cases by when they started, at the day with half of them before it", () => {
    for (let round = 0; round < 30; round++) {
      const days = Array.from({ length: 1 + next(40) }, () => next(8) ? Date.UTC(2024, 0, 1 + next([3, 12, 25, 300][round % 4]), next(24)) : NaN);
      const spans = { first: Float64Array.from(days) } as unknown as CaseSpans, grouping = startGrouping(spans, UTC_CLOCK, null);
      const known = days.filter((day) => !Number.isNaN(day)).map((day) => new Date(day).toISOString().slice(0, 10)).sort();
      if (new Set(known).size < 2) continue;
      const middle = known[Math.floor(known.length / 2)], from = middle > known[0] ? middle : known.find((day) => day > middle)!;
      const [since, before, ...periods] = grouping!.groups;
      expect(since.from).toBe(from);
      expect([since.cases, before.cases]).toEqual([known.filter((day) => day >= from).length, known.filter((day) => day < from).length]);
      for (const group of grouping!.groups) expect(days.filter((_, index) => group.holds(index))).toHaveLength(group.cases!);
      // Round LM-C149: the months (or weeks) to pick and the periods side by side each hold every case once.
      for (const held of [periods.filter((group) => group.whole), periods.filter((group) => !group.whole)]) if (held.length) expect(held.reduce((sum, group) => sum + group.cases!, 0)).toBe(known.length);
    }
    expect(startGrouping({ first: Float64Array.of(NaN) } as unknown as CaseSpans, UTC_CLOCK, null)).toBeNull();
  });

  it("lets the page have turns", () => {
    const traces = logOf(1200), turns = (work: Slices<unknown>) => { let count = 0; while (!work.next().done) count++; return count; };
    expect(turns(resourceWorkSlices(traces, names))).toBeGreaterThan(15);
    expect(turns(repeatsEventSlices(traces))).toBeGreaterThan(5);
    expect(turns(startGroupingSlices({ first: Float64Array.from(traces, (_, at) => Date.UTC(2024, at % 9, 1)) } as unknown as CaseSpans, UTC_CLOCK, null))).toBeGreaterThan(15);
    expect([...resourceWork(traces, names).keys()].sort()).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
    expect(repeatsEvents(traces)).toBe(false);
    expect(repeatsEvents(traces.map(({ events }) => ({ events: [...events, ...events] })))).toBe(true);
    expect(wholly(dottedColorColumnSlices(traces)).map(({ by, values }) => [by.kind === "case" || by.kind === "event" ? by.key : by.kind, values])).toEqual([["step", 0], ["resource", 6], ["region", 3], ["team", 2], ["tags", 6]]);
  });
});
