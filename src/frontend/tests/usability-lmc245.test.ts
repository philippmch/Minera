import { describe, expect, it } from "vitest";
import { rolesByFile } from "../src/components/CsvColumnPicker";
import type { CrossChart } from "../src/cross-chart";
import type { CrossBars } from "../src/cross-bars";
import type { Figure } from "../src/cross-table";
import { milestoneColumns, stepByColumns, timesOfRows } from "../src/csv-milestones";
import type { GroupOverview } from "../src/group-overview";
import type { EndBoard } from "../src/how-they-end";
import { OBJECT_TYPE_COLORS } from "../src/object-type-colors";
import { chartsHeight, chartSheet, chartXml, type ChartLook } from "../src/office-chart";
import { chartScale, type ReportChart } from "../src/report-charts";
import type { Report } from "../src/report";
import { reportDocx } from "../src/report-docx";
import { barsPicture, bucketsPicture, changePicture, crossPicture, endsPicture, periodsPicture, workPicture, type ReportPicture } from "../src/report-pictures";
import { reportPptx, reportSlides } from "../src/report-pptx";
import { chartPaint, documentColours } from "../src/template-colours";
import { parseXml } from "../src/office-template";
import { longDuration, workingWords } from "../src/timing-overview";
import type { WorkOverTime } from "../src/work-over-time";
import { archiveEntries, extractEntry } from "../src/zip-archive";

// Round LM-C245: the report's charts are PowerPoint's and Word's own, with their figures; who did a step, in one word.

const DAY = 86_400, MONTHS = ["Jan 2025", "Feb 2025", "Mar 2025"];
const cell = (value: number, of = 40) => ({ value, of, cases: of });
const count = { id: "cases", label: "Cases", title: "Cases", how: "cases", kind: "count" } as Figure, median = { id: "median", label: "Typical duration", title: "Typical duration", how: "middle", kind: "time" } as Figure;
const board = { ends: [{ id: "a", name: "Paid", step: 2 }, { id: "b", name: "Other", step: null }], periods: MONTHS.map((name, i) => ({ name, over: 10, cases: [10 - i, i], unfinished: i === 2 })) } as unknown as EndBoard;
const overview = (targets: number) => ({
  names: ["Received", "Checked", "Paid"], times: [{ from: 0, to: 1 }, { from: 1, to: 2 }], change: null, targets: Array.from({ length: targets }, () => ({ amount: "5", unit: "days", seconds: 5 * DAY })),
  rows: MONTHS.map((month, i) => ({ name: { short: month, words: month }, cases: 9, mean: (3 + i) * DAY, median: (2 + i) * DAY, perCase: Float64Array.from([DAY, (2 + i) * DAY]), unfinished: i === 2, targets: Array.from({ length: targets }, () => ({ met: 9 - i, missed: i })) })),
}) as unknown as GroupOverview;
const PLAIN: ChartLook = { ink: `<a:schemeClr val="tx1"/>`, soft: `<a:schemeClr val="tx2"/>`, rule: `<a:srgbClr val="D9D4C8"/>`, size: 11, colours: null, themed: true };
const only = (picture: ReportPicture | null) => { expect(picture!.charts).toHaveLength(1); return picture!.charts![0]; };
const report = (...pictures: ReportPicture[]) => ({ title: "Claims", about: [["Of 9 cases"]], notes: "", sections: [{ id: "durations", title: "Durations", blocks: pictures.map((picture) => ({ kind: "picture", ...picture })) }] }) as unknown as Report;
const unzipped = async (blob: Blob) => { const file = new File([blob], "x.zip"), parts = new Map<string, Blob>(); for (const entry of await archiveEntries(file)) parts.set(entry.path, await extractEntry(file, entry)); return parts; };
const never = async (): Promise<Uint8Array> => { throw new Error("a chart was drawn as a picture"); };

describe("round LM-C245: a picture's figures", () => {
  it("are in the unit that fits them, a working day as long as it is", () => {
    expect(chartScale("time", 40 * DAY)).toMatchObject({ by: DAY, label: `[=1]0" day";#,##0" days"` }); expect(chartScale("time", 3 * 3600)).toMatchObject({ by: 3600, label: `[=1]0" hour";0.0" hours"` });
    expect(chartScale("time", 40 * 3600, 8)).toMatchObject({ by: 8 * 3600, label: `[=1]0" working day";0.0" working days"` }); expect(chartScale("time", 0.2)).toMatchObject({ by: 0.001, label: `#,##0" ms"` });
    expect(chartScale("share", 1).axis).toBe("0%");
  });
  it("say which cases are late, and which leave off", () => {
    const late = only(bucketsPicture([{ label: "1 day early", count: 3, late: false }, { label: "1 day late", count: 2, late: true }]));
    expect(late).toMatchObject({ lying: true, labels: true, names: ["1 day early", "1 day late"] }); expect(late.series[0]).toMatchObject({ values: [3, 2], colors: ["#3f7d4f", "#b04a1e"] });
    expect(only(bucketsPicture([{ label: "1 day", count: 5, left: 2 }]))).toMatchObject({ piled: "sum", series: [{ values: [3] }, { values: [2] }] });
  });
  it("hold what periods are made of, their typical duration and the targets kept", () => {
    const [times, kept] = periodsPicture(overview(1), workingWords(8))!.charts!;
    expect(times.series.map(({ as, values }) => [as, values])).toEqual([["bar", [3, 3, 3]], ["bar", [6, 9, 12]], ["line", [6, 9, 12]]]);
    expect(times.series[0].pale).toEqual([false, false, true]); expect(times.label).toContain("working days");
    expect(kept).toMatchObject({ kind: "share", most: 1 }); expect(kept.series[0].values[1]).toBeCloseTo(8 / 9, 4);
    expect(times.place!.height + kept.place!.height).toBeCloseTo(1);
  });
  it("hold how cases ended, what changed, and work over time", () => {
    expect(only(endsPicture(board))).toMatchObject({ piled: "share", series: [{ name: "Paid", values: [10, 9, 8] }, { name: "Other", values: [0, 1, 2] }] });
    const change = only(changePicture(MONTHS.map((name, i) => ({ name, value: i / 4, words: i ? "x" : "–", counted: i < 2 })), 1, "Share", "share"));
    expect(change.series[0]).toMatchObject({ values: [null, 0.25, 0.5], colors: [null, "#b04a1e", "#b04a1e"], pale: [false, false, true] });
    expect(only(changePicture([{ name: "Jan", value: 3 * DAY, words: "3 days", counted: true }], 1, "Time", longDuration)).series[0].values).toEqual([3]);
    const work = { period: "month", first: 0, last: 90 * DAY * 1000, buckets: [0, 31, 59].map((day, i) => ({ start: Date.UTC(2025, 0, 1 + day), events: i + 1, open: 5 - i })) } as unknown as WorkOverTime;
    expect(only(workPicture(work, "events", "Events per month"))).toMatchObject({ head: "Month", names: MONTHS, series: [{ as: "bar", values: [1, 2, 3] }] }); expect(only(workPicture(work, "open", "Cases in progress")).series[0]).toMatchObject({ as: "area", values: [5, 4, 3] });
  });
  it("name weeks by their first day", () => {
    const weeks = only(changePicture([6, 13].map((day) => ({ name: `Week of ${day} Jan 2025`, value: day, words: "x", counted: true })), 1, "Cases", "count"));
    expect([weeks.head, ...weeks.names]).toEqual(["Week of", "6 Jan 2025", "13 Jan 2025"]);
  });
  it("hold a table of one's own, over time and by group", () => {
    const chart = (stacked: boolean): CrossChart => ({ stacked, low: 0, top: 9, left: 0, periods: MONTHS.map((name, line) => ({ name, line, short: false })), series: ["North", "South"].map((name, s) => ({ name, color: OBJECT_TYPE_COLORS[s], line: s, points: [cell((s + 1) * DAY), null, cell(3 * DAY, 2)] })) });
    const lines = only(crossPicture(chart(false), median, "Typical duration", longDuration));
    expect(lines.series[1]).toMatchObject({ name: "South", as: "line", values: [2, null, 3], pale: [false, false, true] }); expect(only(crossPicture(chart(true), count, "Cases", longDuration)).piled).toBe("sum");
    const rows = ["North", "South"].map((name, line) => ({ name, line })), field = (figure: Figure, values: number[]) => ({ figure, dots: false, low: 0, top: Math.max(...values), words: values.map(String), marks: values.map((to, row) => ({ row, column: 0, color: OBJECT_TYPE_COLORS[0], from: 0, to, cell: cell(to), few: false })) });
    const beside = barsPicture({ rows, fields: [field(count, [5, 9]), field(median, [2 * DAY, 4 * DAY])], series: [], left: 0 } as CrossBars, "By region", longDuration).charts!;
    expect(beside.map(({ title, series }) => [title, series[0].values])).toEqual([["Cases", [5, 9]], ["Typical duration", [2, 4]]]); expect(beside[0].forNames).toBeGreaterThan(0); expect(beside[1].forNames).toBe(0);
    // Dots of many rows and columns could not be told apart as bars.
    const dots = (many: number) => barsPicture({ rows: Array.from({ length: many }, (_, line) => ({ name: `R${line}`, line })), fields: [{ figure: median, dots: true, low: 0, top: 9, words: Array(many).fill(null), marks: Array.from({ length: many * 3 }, (_, i) => ({ row: Math.floor(i / 3), column: i % 3, color: OBJECT_TYPE_COLORS[i % 3], from: 5, to: 5, cell: cell(5), few: false })) }], series: [0, 1, 2].map((i) => ({ name: `S${i}`, color: OBJECT_TYPE_COLORS[i] })), left: 0 } as CrossBars, "Dots", longDuration).charts;
    expect(dots(4)![0].series.map(({ name }) => name)).toEqual(["S0", "S1", "S2"]); expect(dots(20)).toBeUndefined();
  });
});

describe("round LM-C245: a chart in the file", () => {
  const chart: ReportChart = { ...only(endsPicture(board)), names: ["A & B", "Feb", "Mar"] };
  it("names its cells, and has them in a sheet", async () => {
    const xml = chartXml(chart, PLAIN, 800, 200);
    parseXml(xml);
    expect(xml).toContain("<c:v>A &amp; B</c:v>"); expect(xml).toContain("<c:f>Figures!$C$2:$C$4</c:f>"); expect(xml).toContain(`<c:grouping val="percentStacked"/>`);
    const parts = await unzipped(new Blob([await chartSheet(chart) as Uint8Array<ArrayBuffer>]));
    expect(await parts.get("xl/workbook.xml")!.text()).toContain(`name="Figures"`); expect(await parts.get("xl/worksheets/sheet1.xml")!.text()).toMatch(/B4" s="2"><v>8<\/v>.*C4" s="2"><v>2<\/v>/);
  });
  it("takes the theme's colours, but for what is late or in time", () => {
    const xml = chartXml(chart, PLAIN, 800, 200);
    expect(xml).toContain(`<a:schemeClr val="accent2">`); expect(xml).toContain(`<a:alpha val="40000"/>`);
    const judged = chartPaint(null, ["#3f7d4f", "#b04a1e"], true); expect(judged("#b04a1e")).toBe(`<a:srgbClr val="B04A1E"></a:srgbClr>`);
    expect(chartPaint(null, ["#b04a1e"], true)("#b04a1e")).toContain("accent1"); expect(chartPaint(null, ["#b04a1e"], false)("#b04a1e")).toContain("srgbClr");
    const teal = documentColours(parseXml(`<a:theme><a:themeElements><a:clrScheme><a:dk1><a:srgbClr val="000000"/></a:dk1><a:accent1><a:srgbClr val="00695C"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`), "");
    expect(chartPaint(teal, ["#b04a1e"], true)("#b04a1e")).toContain(`schemeClr val="accent1"`);
  });
  it("names as many periods as fit, and asks for the height its rows and legend need", () => {
    const days: ReportChart = { ...chart, piled: undefined, series: [{ name: "Events", values: Array(150).fill(1), color: "#c98a63", as: "bar" }], names: Array.from({ length: 150 }, (_, i) => `${i % 28 + 1} Jan 2025`) };
    expect(Number(/tickLblSkip val="(\d+)"/.exec(chartXml(days, PLAIN, 800, 200))![1])).toBeGreaterThan(8); expect(chartXml(chart, PLAIN, 800, 200)).toContain(`tickLblSkip val="1"`);
    const lying = (rows: number): ReportChart => ({ ...days, lying: true, labels: true, names: Array(rows).fill("x"), series: [{ ...days.series[0], values: Array(rows).fill(1) }] });
    expect(chartsHeight([lying(12)], 11, 800)).toBeGreaterThan(12 * 11 * 1.5); expect(chartsHeight([lying(12)], 11, 800)).toBeGreaterThan(chartsHeight([lying(3)], 11, 800));
  });
  it("is a part of the presentation and of the document, and no picture", async () => {
    const own = report(bucketsPicture([{ label: "1 day", count: 3 }])!, endsPicture(board)!);
    for (const [folder, blob] of [["ppt", await reportPptx(own, never)], ["word", await reportDocx(own, never)]] as const) {
      const parts = await unzipped(blob), text = (name: string) => parts.get(name)!.text(), main = folder === "ppt" ? "ppt/slides/slide2.xml" : "word/document.xml", rels = main.replace(/([^/]+)$/, "_rels/$1.rels");
      expect([...parts.keys()].filter((name) => /charts\/[^_]|embeddings/.test(name)).sort()).toEqual([`${folder}/charts/reportChart1.xml`, `${folder}/charts/reportChart2.xml`, `${folder}/embeddings/reportFigures1.xlsx`, `${folder}/embeddings/reportFigures2.xlsx`]);
      expect((await text(main)).match(/<c:chart [^>]*r:id="chart\d"/g)).toHaveLength(2); expect(await text(rels)).toContain(`Id="chart2"`); expect(await text(`${folder}/charts/_rels/reportChart1.xml.rels`)).toContain(`/${folder}/embeddings/reportFigures1.xlsx`);
      const types = await text("[Content_Types].xml"); expect(types).toContain(`/${folder}/charts/reportChart2.xml`); expect(types).toContain(`/${folder}/embeddings/reportFigures2.xlsx`);
    }
  });
  it("goes on a slide of its own where several have no room on one", () => {
    expect(reportSlides(report(periodsPicture(overview(1), longDuration)!)).charted).toEqual([[], [1, 2]]);
    const { charted, charts } = reportSlides(report(periodsPicture(overview(4), longDuration)!));
    expect(charts).toHaveLength(5); expect(charted.length).toBeGreaterThan(2); expect(charted.flat()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("round LM-C245: a slide's room", () => {
  const high = (slide: string) => [...slide.matchAll(/<p:graphicFrame>.*?<a:ext cx="\d+" cy="(\d+)"/gs)].map(([, tall]) => Number(tall) / 12_700);
  const chart = bucketsPicture([{ label: "1 day", count: 3 }, { label: "2 days", count: 5 }])!;
  it("is taken by the one chart a slide ends with", () => {
    const [, one] = reportSlides(report(chart)).slides, [, two] = reportSlides(report(chart, chart)).slides;
    expect(high(two)).toHaveLength(2); expect(high(one)[0]).toBeGreaterThan(high(two)[0] * 1.5); expect(high(one)[0]).toBeLessThan(400);
    const { charts } = reportSlides(report(chart)); expect(charts[0].height).toBeCloseTo(high(one)[0], 0);
  });
});

describe("round LM-C245: appointments", () => {
  it("go by the times each of them has, not by the time it was planned for", () => {
    const names = ["Appointment ID", "Patient ID", "Appt Date", "Appt Start Time", "Check-In Time", "Exam Start", "Check-Out Time", "Appt Type"], at = (i: number, minutes: number) => new Date(Date.UTC(2025, 0, 2 + i, 9, minutes)).toISOString().slice(0, 19).replace("T", " ");
    const table = (times: number) => milestoneColumns(names, Array.from({ length: 30 }, (_, i) => [`${9000 + i}`, `${300 + i * 7 % 11}`, at(i, 0).slice(0, 10), "09:00 AM", ...[5, 20, 50].map((minutes, k) => k < times ? at(i, minutes) : ""), ["New patient", "Follow up"][i % 2]]));
    expect(table(3)!.caseColumn).toBe("Appointment ID"); expect(timesOfRows(table(3)!)).toBe(true); expect(timesOfRows({ caseColumn: "Order", dates: ["Ordered", "Paid", "Shipped"].map((name) => ({ name, filled: 9, step: true, days: true })), dayFirst: false })).toBe(false);
  });
});

describe("round LM-C245: who did a step", () => {
  const rows = (row: (i: number) => string[]) => Array.from({ length: 20 }, (_, i) => row(i)), day = (i: number, more: number) => new Date(Date.UTC(2025, 0, 2 + i + more, 9, i)).toISOString().slice(0, 19).replace("T", " ");
  it("is told in one word", () => {
    const names = ["Expense ID", "Employee", "Submitted At", "Approved At", "Approver", "Reimbursed At", "Receiver"];
    expect(stepByColumns(names, rows((i) => [`E${i}`, "Finn West", day(i, 0), day(i, 1), "Anna Kurz", day(i, 5), "Acme"]), ["Submitted At", "Approved At", "Reimbursed At"])).toEqual([null, "Approver", null]);
  });
  it("is told in capitals without a gap (Cityworks)", () => {
    const names = ["REQUESTID", "DATETIMEINIT", "INITIATEDBY", "DATEDISPATCHTO", "DISPATCHTO", "DATETIMECLOSED"];
    expect(stepByColumns(names, rows((i) => [`${i}`, day(i, 0), "Finn West", day(i, 1), "Anna Kurz", day(i, 5)]), ["DATETIMEINIT", "DATEDISPATCHTO", "DATETIMECLOSED"])).toEqual(["INITIATEDBY", "DISPATCHTO", null]);
  });
  it("is Nuxeo's principalName", () => {
    const names = ["id", "eventDate", "eventId", "docUUID", "principalName"];
    expect(rolesByFile(names, Array.from({ length: 60 }, (_, i) => [`${i}`, day(Math.floor(i / 3), i % 3), ["documentCreated", "documentModified", "documentLocked"][i % 3], `d-${Math.floor(i / 3)}`, ["jdoe", "mlee"][i % 2]]), undefined)).toMatchObject({ caseColumn: "docUUID", resourceColumn: "principalName" });
  });
});
