// Round ST: one odd month of everybody's does not hide what one part of a log does since then; months in which cases waited longer at one place; a laboratory's samples.
import { beforeAll, describe, expect, it } from "vitest";
import { handsNextSentence } from "../src/hands-next";
import { kindSkipSlices } from "../src/kind-skips";
import { plainText } from "../src/log-parts";
import { besideOddPeriod, type PeriodRow } from "../src/odd-period";
import { countedLog } from "../src/ocel-in-short";
import { logCasesSlices } from "../src/over-time";
import { changePoint } from "../src/group-overview";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5);

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll(), after: (mean: number) => -mean * Math.log(1 - roll()) };
}
interface Log { names: string[]; traces: Trace[]; }
function building() {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  return { names, event: (name: string, time: number, resource: string | undefined, attributes: Record<string, string | null>) => ({ activity: step(name), timestamp: new Date(Math.round(time / 1000) * 1000).toISOString(), resource, attributes }) };
}

/**
 * Repairs of 200 days at three workshops, paid weeks later. In March everybody's take nine days, else three, and half the cars wait for parts, else one in twelve. `slow`: Carfix's
 * take twelve days since June; `parts`: 35% of its cars wait for parts since then. `quicker`: all others take a day and a half since June instead, and Carfix what it did.
 */
function repairs(size: number, { slow = false, parts = false, quicker = false, odd = true, seed = 5 }: { slow?: boolean; parts?: boolean; quicker?: boolean; odd?: boolean; seed?: number } = {}): Log {
  const { roll, pick, between, after } = rolls(seed), { names, event } = building(), DAYS = 200, END = START + DAYS * DAY, MARCH = Date.UTC(2026, 2, 1), APRIL = Date.UTC(2026, 3, 1), JUNE = Date.UTC(2026, 5, 1);
  const traces = Array.from({ length: size }, (_, id) => {
    const columns = { Workshop: pick(["Carfix", "Lang", "Meier"]), "Car make": pick(["VW", "Ford", "Opel", "Fiat"]) }, events: ReturnType<typeof event>[] = [], row = (name: string, time: number, who: string) => { if (time < END) events.push(event(name, time, who, columns)); };
    let time = START + roll() * DAYS * DAY;
    const storm = odd && time >= MARCH && time < APRIL, own = columns.Workshop === "Carfix" && time >= JUNE;
    row("Car reported", time, "Portal"); time += after(10) * HOUR; row("Repair started", time, "Workshop");
    if (roll() < (storm ? 0.5 : own && parts ? 0.35 : 0.08)) { time += between(0.1, 2) * HOUR; row("Parts ordered", time, "Workshop"); }
    time += (quicker && time >= JUNE && columns.Workshop !== "Carfix" ? between(1, 2) : own && slow ? between(11, 13) : storm ? between(8, 10) : between(2, 4)) * DAY; row("Repair finished", time, "Workshop");
    time += between(1, 60) * DAY; row("Paid", time, "Payment run");
    return { case_id: `R-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

/**
 * A laboratory's samples of 200 days: chemistry and blood counts take an hour or two, a culture one to four days, so that the average says little of a month. Planted: a centrifuge broke in March (`broken`), and every sample waits there for
 * two hours, else half an hour; since June normal results of chemistry and blood counts are released by themselves; the ward is called about a critical result, which Dr. Pohl leaves out in half of them (`called`: nobody does).
 */
function samples(size: number, { broken = true, called = false, only = false, seed = 3 }: { broken?: boolean; called?: boolean; /** Only the samples of one ward wait. */ only?: boolean; seed?: number } = {}): Log {
  const { roll, pick, between, after } = rolls(seed), { names, event } = building(), END = START + 200 * DAY;
  const traces = Array.from({ length: size }, (_, id) => {
    const draw = roll(), columns = { Panel: draw < 0.5 ? "Chemistry" : draw < 0.85 ? "Haematology" : "Microbiology", Ward: pick(["Surgery", "Oncology", "Maternity"]) }, events: ReturnType<typeof event>[] = [], row = (name: string, time: number, who: string, result: string | null = null) => { if (time < END) events.push(event(name, time, who, { ...columns, Result: result })); };
    let time = START + roll() * 200 * DAY;
    row("Sample received", time, pick(["T01", "T02", "T03"])); time += (5 + after(25)) * MINUTE;
    if (broken && time >= Date.UTC(2026, 2, 1) && time < Date.UTC(2026, 3, 1) && (!only || columns.Ward === "Surgery")) time += 95 * MINUTE;
    row("Centrifuged", time, pick(["T01", "T02", "T03"])); time += between(10, 20) * MINUTE; row("Analysis started", time, pick(["T04", "T05"]));
    time += columns.Panel === "Microbiology" ? between(6, 96) * HOUR : between(8, 20) * MINUTE; row("Analysis done", time, "Analyser");
    const critical = roll() < 0.15, result = critical ? "Critical" : roll() < 0.7 ? "Normal" : "Abnormal";
    if (time >= Date.UTC(2026, 5, 1) && result === "Normal" && columns.Panel !== "Microbiology") { time += MINUTE; row("Released automatically", time, "LIS", result); }
    else { time += (5 + after(30)) * MINUTE; const who = pick(["Dr. Nagel", "Dr. Otte", "Dr. Pohl", "Dr. Rabe"]); row("Result validated", time, who, result); if (critical && !(who === "Dr. Pohl" && !called && roll() < 0.5)) { time += between(1, 12) * MINUTE; row("Ward called", time, who); } }
    row("Report sent", time + MINUTE, "LIS", result);
    return { case_id: `S-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));

describe("round ST: a row of periods beside the others", () => {
  const row = (means: readonly number[]) => ({ timed: means.map(() => 100), sums: means.map((mean) => 100 * mean), squares: means.map((mean) => 100 * (mean * mean + 1)) });
  const find = ({ timed, sums, squares }: PeriodRow) => changePoint(timed, sums, squares);
  it("parts where the part went its own way, with its figures as they are", () => {
    const own = row([3, 9, 3, 9, 9]);
    expect(find(own)).toBeNull();
    const found = besideOddPeriod(own, [3, 9, 3, 3, 3], () => 1, 0.5, find);
    expect(found?.at).toBe(3);
    expect(found?.mean[0]).toBeCloseTo(5);
    expect(found?.mean[1]).toBeCloseTo(9);
  });
  it("is not asked where the others had no odd period, nor told where they are otherwise for good", () => {
    expect(besideOddPeriod(row([3, 3, 9, 3, 3, 9, 9]), [3, 3, 3, 3, 3, 3, 3], () => 1, 0.5, find)).toBeNull();
    expect(besideOddPeriod(row([9, 9, 9, 9, 9, 9, 9]), [9, 9, 9, 9, 9, 3, 3], () => 1, 0.5, find)).toBeNull();
    expect(besideOddPeriod(row([9, 9, 9, 9, 9, 16, 16]), [9, 9, 9, 9, 9, 3, 3], () => 1, 0.5, find)).toBeNull();
    expect(besideOddPeriod(row([9, 9, 9, 9, 9, 9, 9]), [9, 9, 3, 3, 3, 3, 3], () => 1, 0.5, find)).toBeNull();
  });
});

describe("round ST: what one workshop does since June, after a March that was odd for all", () => {
  it("is told of its wait", () => {
    const told = firstPage(findings(repairs(6000, { slow: true })));
    expect(told).toContainEqual(expect.stringMatching(/^Since Jun 2026 cases with Workshop “Carfix” (typically spend 12 days between “Repair started” and “Repair finished”|take [\d.]+ days longer)/));
    expect(told.filter((line) => /^Since Jun 2026 cases with Car make/.test(line))).toEqual([]);
  }, 60_000);
  it("is told of what its cases do", () => {
    expect(lines(findings(repairs(6000, { parts: true })))).toContainEqual(expect.stringMatching(/^Since Jun 2026 (at least )?3\d% of the cases with Workshop “Carfix” go through “Parts ordered”/));
  }, 60_000);
  it("is not told where nothing is its own", () => {
    for (const log of [repairs(6000), repairs(6000, { seed: 8 }), repairs(6000, { quicker: true })]) expect(lines(findings(log)).filter((line) => /^Since .*Carfix.* (longer|typically spend|go through)/.test(line))).toEqual([]);
  }, 90_000);
});

describe("round ST: a laboratory", () => {
  let log: Log, found: ReportFindings;
  beforeAll(() => { log = samples(9000); found = findings(log); }, 60_000);
  it("says in which month samples waited at the centrifuge", () => {
    expect(lines(found)).toContainEqual(expect.stringMatching(/^Cases started in Mar 2026 typically spent (2|1\.\d) hours between “Sample received” and “Centrifuged”, 2\d minutes before and after\.$/));
    expect(lines(findings(samples(6000, { broken: false }))).filter((line) => /started in .* typically spent/.test(line))).toEqual([]);
  }, 60_000);
  it("says of which samples, where the others did not wait", () => {
    expect(lines(findings(samples(9000, { only: true })))).toContainEqual(expect.stringMatching(/^Cases with Ward “Surgery” started in Mar 2026 typically spent .* before and after\. The other cases spent 2\d minutes/));
  }, 60_000);
  it("does not call it time saved that cultures are not released by themselves", () => {
    const told = lines(found).filter((line) => line.includes("“Released automatically”"));
    expect(told.length).toBeGreaterThan(0);
    for (const line of told) expect(line).not.toMatch(/Those with “Released automatically” take/);
  });
  it("blames no doctor for the cultures that are most of what is left to them", () => {
    expect(lines(found).filter((line) => /^Since Jun 2026 cases “Dr\. \w+” worked on take/.test(line))).toEqual([]);
  });
  it("names who leaves out the call about a critical result", () => {
    const skips = (own: Log) => { const { table, running } = wholly(logCasesSlices(own.traces, own.names))!; return wholly(kindSkipSlices(table, running, new Set(["lis", "analyser"]))).map((item) => plainText(handsNextSentence(item, [], own.names))); };
    expect(skips(log)).toEqual([expect.stringMatching(/^With Result “Critical”, “Ward called” usually comes before “Report sent”: dr\. pohl leaves it out in [45]\d% of the cases, the others in none\.$/i)]);
    expect(skips(samples(6000, { called: true }))).toEqual([]);
    expect(firstPage(found)).toContainEqual(expect.stringContaining("Dr. Pohl leaves it out"));
  }, 60_000);
});
