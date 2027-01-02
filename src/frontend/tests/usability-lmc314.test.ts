// Round LM-C314: an object-centric log's lines lead to their cases, are told of the orders and not of each of their items, and go into a document.
import { describe, expect, it } from "vitest";
import { linesBetween, linesOfType, originsOf, readFlatLog, type OcelLine } from "../src/ocel-in-short";
import { attributeBreakdownSlices, stepsNamedLike, stepsNamedSo } from "../src/attribute-breakdown";
import { saysInTime } from "../src/case-columns";
import { causeSentence, combinedCauseSlices } from "../src/combined-causes";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { fileWithHandTimes, handTimes, handTimesText, yearlessDate } from "../src/csv-hand-times";
import { milestoneColumns, stepNames } from "../src/csv-milestones";
import { fileWithVersionsApart, partsColumn, versionsText } from "../src/csv-versions";
import { casesOfLogSlices } from "../src/flat-cases";
import { fileWithKindCodes, KIND_STEP, kindCodes, kindCodesText } from "../src/kind-codes";
import { onPlanSlices } from "../src/on-plan";
import { calledOffSlices } from "../src/overdue";
import { codedSteps } from "../src/sap-codes";
import { fileWithLimitsKept, limitColumns, limitsText } from "../src/sla-kept";
import { logCasesSlices } from "../src/over-time";
import { UTC_CLOCK } from "../src/log-clock";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import { ocelOverview } from "../src/ocel-overview";
import { ocelFlowPicture, ocelReport } from "../src/ocel-report";
import { reportDocument } from "../src/report-docx";
import { reportHtml } from "../src/report-html";
import type { OcelDiscoveryResult } from "../src/types";

const HOUR = 3_600_000, BEGIN = Date.parse("2024-01-01T08:00:00Z");
const at = (hours: number) => new Date(BEGIN + hours * HOUR).toISOString();
const said = (line: OcelLine) => line.map((run) => typeof run === "string" ? run : run.b).join("");

interface Step { id: string; step: string; hours: number }
const xes = (cases: readonly { id: string; attributes?: Record<string, string>; steps: readonly Step[] }[]) => `<log>${cases.map(({ id, attributes = {}, steps }) =>
  `<trace><string key="concept:name" value="${id}"/>${Object.entries(attributes).map(([key, value]) => `<string key="${key}" value="${value}"/>`).join("")}${steps.map((one) =>
    `<event><string key="ocel:eid" value="${one.id}"/><string key="concept:name" value="${one.step}"/><date key="time:timestamp" value="${at(one.hours)}"/></event>`).join("")}</trace>`).join("")}</log>`;

const orders = Array.from({ length: 60 }, (_, k) => ({ k, from: k * 10, phone: k % 5 === 0 }));
const orderLog = readFlatLog("orders", xes(orders.map(({ k, from, phone }) => ({ id: `o${k}`, attributes: { channel: phone ? "Phone" : "Web" }, steps: [{ id: `p${k}`, step: "place order", hours: from }, { id: `k${k}`, step: "pack", hours: from + 10 }] }))));
const invoiceLog = readFlatLog("invoices", xes(orders.filter(({ phone }) => !phone).map(({ k, from }) => ({ id: `v${k}`, steps: [{ id: `k${k}`, step: "pack", hours: from + 10 }, { id: `y${k}`, step: "pay", hours: from + 20 }] }))));

describe("round LM-C314: from a line of an object-centric log to its cases", () => {
  it("keeps the objects without another by their ids", () => {
    const line = linesBetween([orderLog, invoiceLog]).find(({ text }) => said(text).startsWith("20% of the orders have none of the invoices"));
    expect(line?.cases).toMatchObject({ type: "orders", count: 12, words: "cases with none of the invoices" });
    expect(line?.cases?.filters).toEqual({ keepCaseIds: orders.filter(({ phone }) => phone).map(({ k }) => `o${k}`), keepCaseIdsText: "cases with none of the invoices" });
  });
  it("gives a type's lines their view or the filters that keep their cases, as plain data", () => {
    const many = Array.from({ length: 300 }, (_, k) => ({ k, phone: k % 4 === 0 }));
    const log = readFlatLog("orders", xes(many.map(({ k, phone }) => ({ id: `o${k}`, attributes: { channel: phone ? "Phone" : "Web" }, steps: ["order", "pack", ...(phone && k % 8 ? ["ask back"] : []), "bill"].map((step, place) => ({ id: `${step}${k}`, step, hours: k * 3 + place * 5 })) }))));
    const found = linesOfType(log), withCases = found.lines.filter(({ cases }) => cases);
    expect(found.took).toBe(10 * 3600);
    expect(withCases.length).toBeGreaterThan(0);
    for (const { cases } of withCases) expect(Object.keys(cases!.filters).length).toBeGreaterThan(0);
    expect(found.lines.some(({ at: place }) => place?.view)).toBe(true);
    expect(structuredClone(found)).toEqual(found);
  });
});

/** Orders of ten items each, or as many that come one by one (round SZ: what came at the same minute for the same customer counts as one, too). The items of three of customer c-1's four orders are asked back about, and of few others. */
const itemsOf = (together: boolean) => readFlatLog("items", xes(Array.from({ length: 40 }, (_, order) => Array.from({ length: 10 }, (__, item) => ({ id: `i${order}-${item}`, attributes: { customer: `c-${order % 10}` }, steps: [
  { id: together ? `p${order}` : `p${order}-${item}`, step: "place order", hours: order * 7 + (together ? 0 : item / 20) },
  ...([1, 11, 21, 34].includes(order) ? [{ id: `a${order}-${item}`, step: "ask back", hours: order * 7 + 3 }] : []),
  { id: `s${order}-${item}`, step: "send", hours: order * 7 + 9 + item % 3 }] }))).flat()));

/** An order of eight items each half a day; those of two orders in the ninth week come by one late lorry. */
const weeksOf = (together: boolean) => readFlatLog("items", xes(Array.from({ length: 200 }, (_, order) => Array.from({ length: 8 }, (__, item) => ({ id: `i${order}-${item}`, steps: [
  { id: together ? `p${order}` : `p${order}-${item}`, step: "place order", hours: order * 12 }, { id: `s${order}-${item}`, step: "send", hours: order * 12 + 20 + (order * 7 + item) % 9 },
  { id: `d${order}-${item}`, step: "deliver", hours: order * 12 + 40 + (order * 5 + item) % 11 + (order >= 150 && order % 9 === 0 ? 200 : 0) }] }))).flat()));

describe("round LM-C314: the items of an order are not cases of their own", () => {
  it("counts the orders that items come from", () => {
    const log = itemsOf(true), origins = originsOf(log.traces, log.ids)!;
    expect(origins(["i1-0", "i1-9", "i11-3"])).toBe(2);
    const alone = itemsOf(false);
    expect(originsOf(alone.traces, alone.ids)).toBeNull();
  });
  it("tells a change of the items only where the orders have it", () => {
    const news = (together: boolean) => linesOfType(weeksOf(together)).lines.map(({ text }) => said(text)).filter((text) => /^(?:Since|Cases started)/.test(text));
    expect(news(false)).not.toEqual([]);
    expect(news(true)).toEqual([]);
  });
  it("draws no rule from the items of four orders", () => {
    const about = (together: boolean) => linesOfType(itemsOf(together)).lines.map(({ text }) => said(text)).filter((text) => text.includes("c-1"));
    expect(about(false)).not.toEqual([]);
    expect(about(true)).toEqual([]);
  });
});

const csv = (name: string, text: string) => new File([text], name, { type: "text/csv", lastModified: Date.UTC(2025, 5, 1) });
const table = (rows: readonly (readonly (string | number)[])[]) => rows.map((row) => row.join(",")).join("\n") + "\n";
const cellsOf = async (file: File) => (await file.text()).trim().split("\n").map((line) => line.split(","));

describe("round LM-C314: air cargo's times", () => {
  const codes = ["BKD", "RCS", "DEP", "DLV"], glued = (hours: number) => { const day = new Date(Date.UTC(2025, 2, 9) + hours * HOUR); return `${String(day.getUTCDate()).padStart(2, "0")}${["JAN", "FEB", "MAR", "APR"][day.getUTCMonth()]}${day.toISOString().slice(11, 16).replace(":", "")}`; };
  const rows = Array.from({ length: 40 }, (_, k) => [`020-${41681838 + (k >> 2)}`, codes[k % 4], glued(k * 7.25)]);
  it("reads the day, the month and the clock, and takes the year of the file", async () => {
    expect(yearlessDate("12MAR1435")).toMatchObject({ month: 3, day: 12, clock: "14:35", sure: true });
    const text = table([["AWB No", "Status", "Date/Time"], ...rows]), opened = await fileWithHandTimes(csv("fsu.csv", text), text, false);
    expect((await cellsOf(opened!)).slice(1, 3).map((row) => row[2])).toEqual(["2025-03-09 00:00", "2025-03-09 07:15"]);
    expect(handTimesText(opened)).toContain("name no year: 2025 is taken");
  });
  it("offers the words of its codes", () => {
    const coded = codedSteps(["BKD", "RCS", "DEP", "DLV", "XYZ"], "Status")!;
    expect(coded.groups.map(({ target }) => target)).toEqual(["Booked", "Received from shipper", "Departed", "Delivered"]);
    expect(coded.unknown).toEqual(["XYZ"]);
    expect(codedSteps(["ARR", "DEP"], "Status")).toBeNull();
  });
  it("leaves days with their year alone", () => {
    expect(handTimes(["id", "date"], Array.from({ length: 30 }, (_, k) => [`${k}`, `${10 + k % 9}MAR${2010 + k % 14}`]))).toBeNull();
  });
});

describe("round LM-C314: events of several kinds with a column of codes each", () => {
  const NAMES = ["eventID", "eventType", "eventCreatedDateTime", "eventClassifierCode", "eventDateTime", "equipmentEventTypeCode", "emptyIndicatorCode", "transportEventTypeCode", "equipmentReference", "documentReferenceValue"];
  const way: [string, string, string][] = [["EQUIPMENT", "GTOT", "EMPTY"], ["EQUIPMENT", "GTIN", "LADEN"], ["EQUIPMENT", "LOAD", "LADEN"], ["TRANSPORT", "DEPA", ""], ["TRANSPORT", "ARRI", ""], ["EQUIPMENT", "GTOT", "LADEN"]];
  const rows = Array.from({ length: 20 }, (_, box) => way.map(([kind, code, empty], step) => [`e${box}-${step}`, kind, at(box * 5 + step * 30 + 1), box === 3 && step === 5 ? "PLN" : "ACT", at(box * 5 + step * 30), kind === "EQUIPMENT" ? code : "", empty, kind === "TRANSPORT" ? code : "", kind === "EQUIPMENT" ? `MSKU${1000 + box}` : "", `BK${box}`])).flat();
  it("reads one step for each row, in words, and the booking as the case", async () => {
    const text = table([NAMES, ...rows]), opened = await fileWithKindCodes(csv("events.csv", text), text, false), [names, ...cells] = await cellsOf(opened!);
    expect(cells.slice(0, 6).map((row) => row.at(-1))).toEqual(["Gate out (empty)", "Gate in", "Loaded", "Departed", "Arrived", "Gate out"]);
    // The one that was only planned is no event.
    expect(cells).toHaveLength(rows.length - 1);
    expect(kindCodesText(opened)).toMatch(/“equipmentEventTypeCode”, “transportEventTypeCode”.*“Event step”, with the carriers' codes in words\. Events that are only planned .*“eventClassifierCode”/);
    expect(guessedCsvRoles(names, cells)).toMatchObject({ caseColumn: "documentReferenceValue", activityColumn: KIND_STEP, timestampColumn: "eventDateTime" });
    expect(milestoneColumns(names, cells)).toBeNull();
  });
  it("leaves a table alone whose rows have both codes, or one for all", () => {
    expect(kindCodes(NAMES, rows.map((row, line) => row.map((value, place) => place === 7 && !value && line % 2 ? "DEPA" : value)))).toBeNull();
    expect(kindCodes(NAMES.filter((_, place) => place !== 7), rows.map((row) => row.filter((_, place) => place !== 7)))).toBeNull();
  });
});

describe("round LM-C314: labels that get a further number", () => {
  const rows = Array.from({ length: 30 }, (_, block) => ["In", "Cut", "Stain", "Read"].map((station, step) => [`S25-${1000 + block};A1${step > 1 ? ";1" : ""}`, station, at(block * 3 + step * 5)])).flat();
  it("keeps a block and its slides in one case", async () => {
    expect(partsColumn(["Barcode", "Station", "Time"], rows)).toEqual({ at: 0, mark: ";", marks: 2 });
    const text = table([["Barcode", "Station", "Time"], ...rows]), opened = await fileWithVersionsApart(csv("scans.csv", text), text, false), cells = await cellsOf(opened!);
    expect(cells[0]).toEqual(["Barcode", "Station", "Time", "Barcode (part)"]);
    expect([cells[1][0], cells[1][3], cells[3][0], cells[3][3]]).toEqual(["S25-1000;A1", "", "S25-1000;A1", "1"]);
    expect(versionsText(opened)).toContain("“S25-1000;A1;1” belongs to “S25-1000;A1”");
  });
  it("leaves numbers alone that have no whole beside them", () => {
    expect(partsColumn(["Barcode", "Station", "Time"], rows.map(([label, ...rest]) => [label.endsWith(";1") ? label.replace("S25", "S24") : label, ...rest]))).toBeNull();
    expect(partsColumn(["Station", "Barcode text", "Time"], rows.map(([label, ...rest]) => [label.replace(/;1$/, ""), ...rest]))).toBeNull();
  });
});

describe("round LM-C314: a plan and what was done", () => {
  const steps = ["Exchange (actual)", "Completion (actual)", "Enquiries raised (actual)"];
  it("names the steps without the word that they were done", () => {
    expect(stepNames(steps)).toEqual(["Exchange", "Completion", "Enquiries raised"]);
    expect(stepNames(["Exchange (actual)", "Completed"])).toEqual(["Exchange (actual)", "Completed"]);
  });
  it("holds a plan to the step of its name", () => {
    const names = ["Enquiries raised", "Enquiries answered", "Exchange"];
    expect(stepsNamedLike("Enquiries answered (target)", names)).toEqual([false, true, false]);
    expect(stepsNamedLike("Enquiries (target)", names)).toEqual([true, true, false]);
    expect(stepsNamedSo("Exchange (target)", names)).toEqual([false, false, true]);
    expect(stepsNamedSo("Enquiries (target)", names)).toBeNull();
  });
  const day = (hours: number) => at(hours).slice(0, 10);
  /** Sales of houses: the enquiries are answered long after their day, about when the searches come in; the offer is planned where there is a mortgage. */
  const sales = Array.from({ length: 240 }, (_, k) => ({ k, from: k * 20, mortgage: k % 5 < 3 })), sale = (end: string) => readFlatLog("sales", xes(sales.map(({ k, from, mortgage }) => ({ id: `s${k}`, attributes: {
    [`Answered (${end})`]: day(from + 240 + 24 * (k % 7)), ...(mortgage ? { "Mortgage offer (target)": day(from + 600) } : {}) }, steps: [{ id: `a${k}`, step: "Instructed", hours: from }, { id: `b${k}`, step: "Searches received", hours: from + 192 + 24 * (k % 4 + k % 7) },
    ...(k % 11 < 8 ? [{ id: `c${k}`, step: "Answered", hours: from + 240 + 24 * (60 + k * 7 % 90) }] : []), ...(mortgage && k % 11 < 8 && k % 7 ? [{ id: `d${k}`, step: "Mortgage offer", hours: from + 4000 }] : []), { id: `e${k}`, step: "Completion", hours: from + 4100 }] }))));
  it("holds a planned day to no other step where the one of its name is far from it", () => {
    const held = (end: string) => { const { traces, names } = sale(end); return wholly(onPlanSlices(wholly(casesOfLogSlices(traces, names)))).filter(({ label }) => label.startsWith("Answered")).map(({ step }) => names[step]); };
    expect(held("target")).toEqual([]);
    expect(held("target end")).toEqual(["Searches received"]);
  });
  it("does not tell that what was not planned never comes", () => {
    const { traces, names } = sale("target"), cases = wholly(logCasesSlices(traces, names)), measure = calendarSeconds;
    const told = wholly(combinedCauseSlices(traces, cases, wholly(attributeBreakdownSlices(traces)), UTC_CLOCK, measure)).map((item) => causeSentence(item, names, longDuration).map((run) => typeof run === "string" ? run : run.b).join(""));
    expect(told.filter((line) => line.includes("“Mortgage offer”"))).toEqual([]);
  });
  it("counts no case as overdue that nobody goes on with", () => {
    const traces = ["Open", "Fallen through", "Completed", "Cancelled by buyer"].map((value, place) => ({ case_id: `${place}`, attributes: { Outcome: value }, events: [] }));
    const entry = { level: "case", key: "Outcome", values: traces.map(({ attributes }) => ({ value: attributes.Outcome })) };
    expect([...wholly(calledOffSlices(traces as never, [entry] as never))!]).toEqual([0, 1, 0, 1]);
    expect(wholly(calledOffSlices(traces as never, [{ ...entry, key: "Note" }] as never))).toBeNull();
  });
});

describe("round LM-C314: what was left of a time limit", () => {
  const rows = Array.from({ length: 12 }, (_, k) => [`IT-${k}`, k % 3 ? `${k}:12` : `-${k}:52`, k === 5 ? "" : k % 4 ? "2h 5m" : "-1h", `${k}:10`]);
  it("says whether each was kept", async () => {
    const names = ["Issue key", "Time to resolution", "Time to first response", "Time to close"], text = table([names, ...rows]), opened = await fileWithLimitsKept(csv("jira.csv", text), text, false), cells = await cellsOf(opened!);
    expect(cells[0].slice(4)).toEqual(["SLA met (Time to resolution)", "SLA met (Time to first response)"]);
    expect([cells[1], cells[2], cells[6]].map((row) => row.slice(4))).toEqual([["no", "no"], ["yes", "yes"], ["yes", ""]]);
    expect(limitsText(opened)).toContain("say how much of a limit was left");
    expect(limitColumns(["Issue key", "Balance", "Time to first response"], rows)).toEqual([2]);
    expect(saysInTime("SLA met (Time to resolution)")).toBe(true);
  });
});

const act = (events: number, objects: number) => ({ events, unique_objects: objects, total_objects: objects, links: objects });
const flow = (source: string, target: string, count: number, median: number) => ({ source_activity: source, target_activity: target, event_couples: count, unique_objects: count, total_objects: count, performance: { count, total: count * median, median, mean: median, min: median, max: median } });
const graph = { family: "OCEL_DISCOVERY", variant: "ocdfg", result: {
  activities: ["place order", "pick", "pack"], object_types: ["orders", "items"], type_totals: { orders: { objects: 60, events: 120, links: 120 }, items: { objects: 120, events: 120, links: 240 } },
  activities_indep: { "place order": act(60, 180), pack: act(60, 180), pick: act(0, 0) },
  activities_ot: { orders: { "place order": act(60, 60), pack: act(60, 60) }, items: { "place order": act(60, 120), pack: act(60, 120) } },
  start_activities: { orders: { "place order": act(60, 60) }, items: { "place order": act(60, 120) } }, end_activities: { orders: { pack: act(60, 60) }, items: { pack: act(60, 120) } },
  edges: { orders: { a: flow("place order", "pack", 60, 36_000) }, items: { b: flow("place order", "pick", 120, 7200), c: flow("pick", "pack", 120, 3600) } },
} } as unknown as OcelDiscoveryResult;

describe("round LM-C314: an object-centric log as a document", () => {
  const overview = ocelOverview(graph)!, found = { between: [{ text: [{ b: "20% of the orders have none of the invoices" }, " (12 of 60)."] }], types: [{ type: "orders", objects: 60, took: 36_000, lines: [{ text: ["They take ", { b: "10 hours" }], usual: true }], more: 0 }] };
  const report = ocelReport({ name: "shop", overview, found, picture: ocelFlowPicture(graph), written: new Date(2026, 0, 5) });
  it("holds the lines, the kinds of objects, the picture and the waits", () => {
    expect(report.title).toBe("shop: object-centric report");
    expect(report.about.flat()).toEqual(["Object-centric log with 120 events and 180 objects of 2 kinds", "Written on 5 January 2026"]);
    expect(report.sections.map(({ title }) => title)).toEqual(["In short", "Kinds of objects", "How the objects move", "Where objects wait"]);
    const html = reportHtml(report), { xml } = reportDocument(report);
    expect(html).toContain("<h3>Where objects come together</h3><ul><li><b>20% of the orders have none of the invoices</b> (12 of 60).</li></ul><h3>orders (60)</h3>");
    expect(html).toContain('<td>orders</td><td class="right">60</td><td class="right">2</td><td class="right">10 hours</td><td>place order (100%)</td><td>pack (100%)</td>');
    expect(html).toContain('<td>items</td><td class="right">120</td><td class="right">2</td><td class="right">–</td>');
    expect(html).toContain('<td>orders</td><td>place order</td><td>pack</td><td class="right">60</td><td class="right">10 hours</td>');
    for (const words of ["Kinds of objects", "How the objects move", "Where objects wait"]) expect(xml).toContain(words);
  });
  it("draws the flows of each kind in its colour and says which is which", () => {
    const svg = ocelFlowPicture(graph)!.svg;
    expect(svg).toMatch(/fill="#0072B2"\/><text[^>]*>items</);
    expect(svg).toMatch(/fill="#D55E00"\/><text[^>]*>orders</);
    expect(svg.match(/stroke="#0072B2"/g)).toHaveLength(2);
    expect(svg).toContain(">place order</text>");
  });
  it("has no picture of another model", () => { expect(ocelFlowPicture({ ...graph, variant: "ocpn" } as OcelDiscoveryResult)).toBeNull(); });
});
