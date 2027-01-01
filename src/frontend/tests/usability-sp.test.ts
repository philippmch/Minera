// Round SP: what stands out in one process of a log alone, and an hour that only says what a case had been through.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { besidesAll, eachProcessSlices, ownLines, processesSection, processLogSlices, type EachProcess } from "../src/each-process";
import { ProcessLines } from "../src/components/EachProcess";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type SummaryItem } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
import { withSection } from "../src/usual-way";
import { cameToItBefore } from "../src/way-before";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 without an order, the same each time. */
const noise = (id: number, salt: number) => { let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b); x = Math.imul(x ^ x >>> 15, 0x2c1b3c6d); x = Math.imul(x ^ x >>> 12, 0x297a2d39); return ((x ^ x >>> 15) >>> 0) / 4_294_967_296; };
const NAMES = ["Registration", "Surgery", "Moved to ward", "Physio", "Discharged", "Back within 30 days", "Triage", "Diagnosis", "Infusion", "Invoice sent"];
type Way = readonly (readonly [name: string, hours: number])[];
const trace = (id: number, start: number, way: Way, attributes: Record<string, string>): Trace => { let time = start; return { case_id: `s${id}`, attributes, events: way.map(([name, hours]) => ({ activity: NAMES.indexOf(name), timestamp: new Date(time += hours * HOUR).toISOString(), attributes: {} })) } as unknown as Trace; };
/** Stays in a hospital: who had surgery and no physiotherapy is back four times as often. Of emergencies hardly any have it, and as few are back with it as without. Invoices of ward “North” go out late, whatever the stay was for. */
const stays = Array.from({ length: 2400 }, (_, id) => {
  const kind = ["Surgery", "Emergency", "Emergency", "Day clinic", "Surgery", "Emergency"][id % 6], ward = ["North", "South", "East", "West"][Math.floor(noise(id, 2) * 4)], hours = (salt: number, most: number) => 0.2 + noise(id, salt) * most;
  const physio = kind !== "Day clinic" && noise(id, 3) < (kind === "Surgery" ? 0.7 : 0.05), back = kind !== "Day clinic" && noise(id, 4) < (kind === "Surgery" && !physio ? 0.24 : 0.05);
  const end: Way = [...physio ? [["Physio", hours(8, 5)] as const] : [], ["Discharged", 20 + hours(9, 60)], ["Invoice sent", (ward === "North" ? 300 : 60) + hours(10, 40)], ...back ? [["Back within 30 days", 100 + hours(11, 200)] as const] : []];
  const way: Way = kind === "Day clinic" ? [["Registration", 0], ["Infusion", hours(4, 3)], ...end] : kind === "Emergency" ? [["Triage", 0], ["Diagnosis", hours(5, 4)], ["Moved to ward", hours(6, 3)], ...end] : [["Registration", 0], ["Surgery", hours(5, 30)], ["Moved to ward", hours(6, 3)], ...end];
  return trace(id, START + noise(id, 1) * 200 * DAY, way, { "Kind of stay": kind, Ward: ward });
});
const words = ({ text }: Pick<SummaryItem, "text">) => text.map((run) => typeof run === "string" ? run : run.b).join("");
const requestOf = (traces: readonly Trace[]): ReportRequest => ({ data: countedLog({ type: "stays", names: NAMES, traces: [...traces] }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest);
const request = requestOf(stays), told = inShort(wholly(reportFindingSlices(request))).shown, heard: number[] = [], found = wholly(eachProcessSlices(request, (now) => heard.push(now.each.length)))!;
const line = (text: string, more: Partial<SummaryItem["at"]> = {}): SummaryItem => ({ at: { view: "log", kind: "longer", ...more } as SummaryItem["at"], text: [text] });

describe("round SP: what stands out in each process of a log", () => {
  it("is found in each by itself, one after the other, as it is when that one is picked", () => {
    expect(found).toMatchObject({ label: "Kind of stay", key: "case:Kind of stay" });
    expect(found.each.map(({ value, cases }) => [value, cases])).toEqual([["Emergency", 1200], ["Surgery", 800], ["Day clinic", 400]]);
    expect(heard).toEqual([0, 1, 2, 3]);
    const surgery = found.each[1].lines.map(words);
    expect(surgery.some((text) => text.includes("“Physio”") && text.includes("“Back within 30 days”"))).toBe(true);
    expect(wholly(eachProcessSlices(requestOf(stays.filter((_, id) => id % 6 === 0))))).toBeNull();
  });
  it("says what the lines of all of them together do not, and nothing twice", () => {
    expect(told.map(words).some((text) => text.includes("“Back within 30 days”") && text.includes("“Physio”"))).toBe(false);
    expect(told.map(words).some((text) => text.includes("North"))).toBe(true);
    const shown = besidesAll(found, told), all = shown.flatMap(({ lines }) => lines.map(words));
    expect(shown.map(({ value }) => value)).toContain("Surgery");
    expect(all.some((text) => text.includes("North"))).toBe(false);
    expect(shown.every(({ lines }) => lines.length > 0 && lines.length <= 3)).toBe(true);
    expect(besidesAll({ ...found, each: [{ value: "Surgery", cases: 800, lines: ["A", "B", "C", "D", "E"].map((name) => line(`“${name}” is late.`)) }] }, []).map(({ lines }) => lines.length)).toEqual([3]);
  });
  it("takes a line for told where another one names the same steps and values", () => {
    const own = (text: string, before: SummaryItem) => ownLines([line(text)], [before], "Surgery").length === 1;
    expect(own("5% of the cases with Team “C” go through “Redo”, 1% of the others.", line("“Redo” is done by C more often: “C” 5%"))).toBe(false);
    expect(own("5% of the cases with Team “C” go through “Redo”, 1% of the others.", line("5% of the cases with Team “C” go through “Refund”."))).toBe(true);
    // The usual path names every step.
    expect(own("Where “A” is left out before “B”, 30% go on to “C”.", line("60% take the most common path (“A” → “B” → “C”).", { kind: "path" }))).toBe(true);
    expect(own("Cases with Cost of 500 or more take longer: typically 14 days, the others 2 days.", line("Cases with Cost of 500 or more typically wait 6.9 days from “Checked” to “Approved”, the others 5 hours."))).toBe(false);
    expect(own("Cases with Cost of 500 or more go on to “Refused” in 40%.", line("Cases with Cost of 500 or more typically wait 6.9 days from “Checked” to “Approved”, the others 5 hours."))).toBe(true);
    expect(own("Cases with Doctor “Weiss” take longer: typically 34 days. Most of that is the wait from “Discharged” to “Letter sent”: 9 days.", line("“Letter sent” waits longer for Weiss (typically 9.3 days) than for the others."))).toBe(false);
    // Before which step one is left out is no further news.
    expect(own("Where “Risk assessed” is left out before “Approved”, 31% of the cases go on to “Rolled back”, otherwise 8%.", line("31% of the cases with Kind “Change” and without “Risk assessed” go through “Rolled back”, 8% of the others."))).toBe(false);
    expect(own("Cases with Cost of 500 or more take longer: typically 14 days, the others 2 days.", line("Cases with Cost of 500 or more go on to “Refused” in 40%."))).toBe(true);
    // That a step comes twice, of nobody in particular, is how the process goes.
    expect(ownLines([line("8% of the cases do a step more than once, most often “Work”.", { view: "dfg", kind: undefined })], [], "Surgery")).toEqual([]);
  });
  it("counts a process as the log of its cases alone is counted", () => {
    const its = stays.filter((_, id) => id % 6 === 3), own = wholly(processLogSlices(request.data, its)), same = countedLog({ type: "stays", names: NAMES, traces: its });
    const plain = (log: MineraExport) => ({ cases: log.trace_count, events: log.event_count, activities: log.activities, edges: [...log.edges].sort((a, b) => a.source - b.source || a.target - b.target), variants: log.variants.map(({ activities, count }) => `${activities.join()}:${count}`).sort() });
    expect(plain(own)).toEqual(plain(same));
    expect(own.activities.some(({ rework_cases }) => (rework_cases ?? 0) > 0)).toBe(false);
    expect(wholly(processLogSlices(request.data, [trace(1, START, [["Triage", 0], ["Physio", 1], ["Triage", 2], ["Triage", 3]], {})])).activities.filter(({ rework_cases }) => rework_cases).map(({ name, rework_cases }) => [name, rework_cases])).toEqual([["Triage", 1]]);
    expect(own.performance!.case_duration.median).toBeCloseTo(same.performance!.case_duration.median, 3);
  });
  it("stands under the name of its process, with a button that keeps it", () => {
    const one: EachProcess = { label: "Kind", key: "case:Kind", each: [{ value: "Surgery", cases: 800, lines: [line("18% are back.")] }, { value: "Emergency", cases: 1200, lines: [] }] };
    const html = (done: boolean, keep?: () => void) => renderToStaticMarkup(createElement(ProcessLines, { now: { found: one, done }, told: [], total: 2400, keep, busy: false }));
    expect(html(true, () => undefined)).toMatch(/Surgery<\/strong> <span>800 cases<\/span><button[^>]*>Look at these alone/);
    expect(html(true)).not.toContain("<button");
    expect(html(true)).not.toContain("Emergency");
    expect(html(false)).toContain("Looking at the next process");
    expect(renderToStaticMarkup(createElement(ProcessLines, { now: { found: { ...one, each: [one.each[1]] }, done: true }, told: [], total: 2400, busy: false }))).toBe("");
  });
});

describe("round SP: the report", () => {
  it("says the same below its first lines, under the name of each process", () => {
    const findings = wholly(reportFindingSlices(request)), { shown, besides } = inShort(findings), section = processesSection(found, [...shown, ...besides])!;
    expect(withSection(reportSections(findings), section).slice(0, 2).map(({ id }) => id)).toEqual(["summary", "processes"]);
    expect(section.blocks.filter(({ kind }) => kind === "subheading").map((block) => "text" in block && block.text)).toContain("Surgery: 800 cases");
    expect(JSON.stringify(section.blocks)).toContain("by Kind of stay");
    expect(processesSection({ ...found, each: found.each.map((one) => ({ ...one, lines: [] })) }, [])).toBeNull();
  });
  it("does not say of two processes alone that they have a step, which is how they are laid out", () => {
    const names = ["Opened", "Solved", "Planned", "Built", "Noticed", "Looked into", "Closed", "Delivered"], ways: Record<string, number[]> = { Incident: [0, 1, 6], Request: [0, 7, 6], Change: [2, 3], Problem: [4, 5] };
    const tickets = Array.from({ length: 1600 }, (_, id) => { const kind = Object.keys(ways)[[0, 0, 0, 0, 1, 1, 1, 2, 2, 3][id % 10]]; let time = START + id * HOUR; return { case_id: `t${id}`, attributes: { Kind: kind }, events: ways[kind].map((activity, at) => ({ activity, timestamp: new Date(time += HOUR * (at + noise(id, at))).toISOString(), lifecycle: null, attributes: {} })) } as unknown as Trace; });
    const findings = wholly(reportFindingSlices({ data: countedLog({ type: "t", names, traces: tickets }), traces: tickets, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
    const row = (value: string, cases: number) => ({ label: value, value, cases, events: 3 * cases, median: null, mean: null });
    const closed = (held: number) => { const { shown, besides } = inShort({ ...findings, outcomes: [{ key: "Kind", level: "case", label: "Kind “Incident”", row: row("Incident", 640), step: 6, cases: 640, held, others: 480, othersHeld: 0, twin: 0, last: true, more: [{ row: row("Request", 480), label: "“Request”", cases: 480, held: 480 }] }] }); return [...shown, ...besides].map(words).some((text) => text.includes("with Kind “Incident” go through")); };
    expect(findings.kindWays?.label).toBe("Kind");
    expect(closed(640)).toBe(false);
    // What only some of them come to is no matter of how they are laid out.
    expect(closed(400)).toBe(true);
  });
});

describe("round SP: a step somebody had come to before", () => {
  it("is not one the cases left out", () => {
    // Signed (0) by day and then moved (1); signed in the evening, after it.
    const offsets = Int32Array.from({ length: 41 }, (_, index) => index * 2), steps = Int32Array.from({ length: 80 }, (_, at) => at < 40 ? at % 2 : 1 - at % 2), cases = Array.from({ length: 40 }, (_, index) => index);
    const at = cases.map((index) => 2 * index + (index < 20 ? 0 : 1)), beside = cases.map((index) => Number(index >= 20)), does = cases.map((index) => Number(index < 20));
    expect(cameToItBefore({ offsets, steps }, cases, at, beside, does, 1)).toBe(true);
    expect(cameToItBefore({ offsets, steps: steps.map((step, place) => place < 40 || step === 0 ? step : 2) }, cases, at, beside, does, 1)).toBe(false);
  });
});

describe("round SP: two things together, counted once for all their ranges", () => {
  it("leaves out those a kind of case is behind, and tells the next that none is behind", () => {
    const names = ["Opened", "Checked", "Refunded", "Done again", "Closed"], kindOf = (id: number) => noise(id, 31) < (noise(id, 32) < 0.25 && noise(id, 33) >= 0.4 ? 0.9 : 0.06) ? "Warranty" : "Order";
    const all = Array.from({ length: 3000 }, (_, id) => {
      const region = ["N", "S", "E", "W"][Math.floor(noise(id, 32) * 4)], urgent = noise(id, 34) < 0.3 ? "yes" : "no", kind = kindOf(id); let time = START + noise(id, 35) * 250 * DAY;
      const way = [0, 1, ...noise(id, 36) < (kind === "Warranty" ? 0.5 : 0.04) ? [2] : [], ...noise(id, 37) < (region === "S" && urgent === "yes" ? 0.3 : 0.05) ? [3] : [], 4];
      return { case_id: `o${id}`, attributes: { Region: region, Urgent: urgent, Kind: kind, Amount: String(Math.round(1000 * noise(id, 33))) }, events: way.map((activity, at) => ({ activity, timestamp: new Date(time += HOUR * (1 + 3 * noise(id, 40 + at))).toISOString(), lifecycle: null, attributes: {} })) } as unknown as Trace;
    });
    const { combined } = wholly(reportFindingSlices({ data: countedLog({ type: "orders", names, traces: all }), traces: all, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
    const told = (combined ?? []).map(({ causes, comes }) => `${causes.map((cause) => "key" in cause ? cause.key : cause.kind).sort().join(" and ")}: ${comes ? names[comes.step] : "waits"}`);
    expect(told).toContain("Region and Urgent: Done again");
    expect(told).not.toContain("Amount and Region: Refunded");
  });
});
