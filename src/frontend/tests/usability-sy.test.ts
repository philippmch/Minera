// Round SY: building permits: a set time neighbours have to object, an office that was slow for a summer, a board that meets every second week, and what is no wait at all.
import { beforeAll, describe, expect, it } from "vitest";
import { eitherSteps } from "../src/either-step";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { lastOfSeveralSentence, lastOfSeveralSlices } from "../src/last-of-several";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { onwardChangeSlices } from "../src/onward-changes";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import type { ShareChange } from "../src/share-changes";
import { stepsInTurn } from "../src/side-by-side";
import { wholly } from "../src/slices";
import { stepPairSlices } from "../src/step-spans";
import type { Trace } from "../src/types";
import { firstDay, waitingPeriodCases, waitingPeriodSentence, waitingPeriodSlices, waitingPeriodTable, type WaitingPeriod } from "../src/waiting-period";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 9, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string | null, own?: Record<string, string>];

/** A log of cases given as rows; what stands on the case stands on each of its events. */
function logOf(size: number, rowsOf: (at: number) => { columns: Record<string, string>; rows: Row[] }): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < START + DAYS * DAY).sort((a, b) => a[1] - b[1]).map(([name, at, resource, own]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), ...(resource === null ? {} : { resource }), attributes: { ...columns, ...own } }));
    return { case_id: `P-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
/** From seven to three on a working day, `days` later. */
const office = (time: number, days: number, roll: () => number) => { let day = Math.floor((time + days * DAY) / DAY); while ([0, 6].includes(new Date(day * DAY).getUTCDay())) day++; const at = day * DAY + (7 + 8 * roll()) * HOUR; return at > time ? at : time + HOUR; };
/** Some take long: twice as likely near the least as near the most. */
const some = (least: number, most: number, roll: () => number) => least + (most - least) * roll() * roll();

/** Permits to build: neighbours have three weeks; the coast's surveyor was slow in May and June; the board meets every second Tuesday; what somebody objects to goes to it and is refused more often. */
function permits(size: number, seed = 21, { slow: [since, until] = [Date.UTC(2026, 4, 1), Date.UTC(2026, 6, 1)], lab = false }: { slow?: readonly [since: number, until: number]; /** Homes wait for the soil test, far longer than the others. */ lab?: boolean } = {}): Log {
  const { roll, pick } = rolls(seed);
  return logOf(size, () => {
    const columns = { Kind: pick(["Home", "Home", "Annex", "Hall", "Shed"]), Area: pick(["Coast", "Hills", "Town", "Woods"]) }, rows: Row[] = [], row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    const clerk = pick(["Abel", "Bode", "Curt", "Dahl", "Ernst"]), begun = row("Handed in", START + Math.floor(roll() * DAYS) * DAY + (7 + 12 * roll()) * HOUR, "Counter"), checked = row("Papers checked", office(begun, some(1, 6, roll), roll), clerk), waits: number[] = [];
    if (columns.Kind !== "Shed") { const slow = columns.Area === "Coast" && checked >= since && checked < until; row("Surveyor asked", checked + HOUR / 4, clerk); waits.push(row("Surveyor answered", office(checked, slow ? some(14, 40, roll) : some(3, 30, roll), roll), `Surveyor ${columns.Area}`)); }
    row("Neighbours told", checked + HOUR / 2, clerk); waits.push(checked + 21 * DAY);
    waits.push(row("Soil tested", office(checked, lab && columns.Kind === "Home" ? some(8, 20, roll) : some(2, lab ? 8 : 20, roll), roll), pick(["Lab 1", "Lab 2"])));
    const objected = roll() < 0.15 ? row("Objection", checked + (3 + 17 * roll()) * DAY, "Neighbour") : 0, drafted = row("Decision drafted", office(Math.max(...waits), some(0, 5, roll), roll), clerk);
    let on = drafted;
    if (objected || columns.Kind === "Hall") { let day = Math.floor(drafted / DAY) + 2; while ((day - Math.floor(Date.UTC(2025, 9, 7) / DAY)) % 14) day++; on = row("Board decided", day * DAY + (13 + 2 * roll()) * HOUR, "Board"); }
    if (roll() < (objected ? 0.25 : 0.04)) row("Refused", office(on, some(1, 4, roll), roll), clerk);
    else row("Papers sent", office(row("Granted", office(on, some(1, 4, roll), roll), clerk), 1, roll), "Post");
    return { columns, rows };
  });
}

describe("round SY: what is said of building permits", () => {
  let first: string[], all: string[], found: ReportFindings;
  beforeAll(() => { found = findings(permits(9_000)); first = firstPage(found); all = lines(found); }, 180_000);
  const notes = (part: string) => all.filter((line) => line.includes(part));
  it("says that they wait for the neighbours' three weeks and for nothing else", () => {
    expect(first.filter((line) => line.startsWith("“Decision drafted” comes"))).toEqual([expect.stringMatching(/^“Decision drafted” comes 21 days after “Neighbours told” at the earliest\. In 9\d% of the cases all else was done by then, typically 1\d(?:\.\d)? days before: they waited for nothing but these days\. Without waiting for them cases would take 2\d(?:\.\d)? days on average instead of 3\d(?:\.\d)? days\.$/)]);
  });
  it("and not that they come 22 days after the start, nor that a surveyor's three days are a set time", () => {
    expect([...new Set(notes("at the earliest"))]).toHaveLength(1);
    expect(first.filter((line) => line.includes("if it were there as soon"))).toEqual([]);
  });
  it("names the surveyor who was slow for two months by these, and nobody who made up for it", () => {
    expect(first[0]).toMatch(/^Cases with Area “Coast” started in (?:Apr|May) to Jun 2026 typically spent \d\d(?:\.\d)? days between “Surveyor asked” and “Surveyor answered”, [78](?:\.\d)? days before and after\.$/);
    expect(notes("The other cases spent")).toEqual([expect.stringMatching(/The other cases spent [78](?:\.\d)? days as ever\.$/)]);
    expect(all.filter((line) => /^Since .*Coast/.test(line))).toEqual([]);
  });
  it("says whose permits are refused, not that objections go to the board", () => {
    expect(first.find((line) => line.includes("“Objection” before"))).toMatch(/^2\d% of the cases with “Objection” before “Decision drafted” go on to “Refused”, [345]% of those without it\.$/);
    expect(notes("go on to “Board decided”")).toEqual([]);
  });
  it("has the board meet every second Tuesday, once", () => {
    expect(first.filter((line) => line.startsWith("“Board decided” is done"))).toEqual([expect.stringMatching(/^“Board decided” is done every second Tuesday only: cases typically wait \d(?:\.\d)? days for it/)]);
    expect(notes("Steps that all cases take on a few set days")).toEqual([]);
    expect(notes("“Refused” comes instead")).toEqual([]);
  });
  it("tells no waits between what goes on side by side", () => {
    expect(all.filter((line) => /(?:from|From|between) “(?:Surveyor answered|Soil tested)” (?:to|and) “(?:Surveyor answered|Soil tested)”/.test(line))).toEqual([]);
    expect(notes("instead of “Surveyor asked”")).toEqual([]);
  });
});

describe("round SY: other years of the same office", { timeout: 120_000 }, () => {
  const spent = (since: number, until = Infinity) => lines(findings(permits(9_000, 21, { slow: [since, until] }))).filter((line) => line.includes("“Coast”") && /^Since|started in/.test(line));
  it("a surveyor as quick as ever again in the last month was slow for two, though some cases are still with them", () => {
    const told = spent(Date.UTC(2026, 6, 1), Date.UTC(2026, 8, 1));
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((line) => !/^Cases with Area “Coast” started in Jul to Aug 2026 typically spent 1[89](?:\.\d)? days between “Surveyor asked” and “Surveyor answered”, 8\.\d days before and after\./.test(line))).toEqual([]);
  });
  it("and who is slow since then is told, not that what comes after takes less time", () => {
    const told = spent(Date.UTC(2026, 3, 1));
    expect(told.length).toBeGreaterThan(0);
    expect(told.filter((line) => !/^Since Apr 2026 cases with Area “Coast” typically spend \d\d(?:\.\d)? days between “Surveyor asked” and “Surveyor answered”, 8\.\d days before\./.test(line))).toEqual([]);
  });
  it("a wait by a column is none between what goes on side by side", () => {
    const told = lines(findings(permits(9_000, 21, { lab: true })));
    expect(told.some((line) => line.startsWith("Kind “Home”, from “Neighbours told” to “Soil tested”: typically 10"))).toBe(true);
    expect(told.filter((line) => /“Surveyor answered” (?:to|and) “Soil tested”|“Soil tested” (?:to|and) “Surveyor answered”/.test(line))).toEqual([]);
  });
  it("nor from a delivery's arrival to a message that goes out at its own hour, before or after that", () => {
    const { roll, pick } = rolls(12), own = logOf(4000, (one) => { const day = START + (one % 300) * DAY, Origin = pick(["Here", "Here", "Here", "Abroad", "Far"]), came = day + DAY + (Origin === "Here" ? 11 + 8 * roll() : 15 + 8 * roll()) * HOUR; return { columns: { Origin }, rows: [["Sent", day + 9 * HOUR, "Ada"], ["Arrived", came, "Gate"], ...(roll() < 0.6 ? [["Customer told", day + DAY + (17 + 2 * roll()) * HOUR, "Mailer"] as Row] : []), ["Out", day + 2 * DAY + (7 + 2 * roll()) * HOUR, "Cy"], ["Delivered", day + 2 * DAY + (10 + 8 * roll()) * HOUR, "Cy"]] }; });
    const told = lines(findings(own)).filter((line) => line.startsWith("Origin"));
    expect(told.length).toBeGreaterThan(0); expect(told.filter((line) => line.includes("“Customer told”"))).toEqual([]);
  });
});

describe("round SY: a change that is only other cases", { timeout: 120_000 }, () => {
  // Since May the website checks the forms: whoever is asked for more then mostly wrote by post, and that takes days to be paid. `slower`: the post takes three times as long since.
  const asked = (slower: boolean) => { const { roll, pick } = rolls(17); return lines(findings(logOf(9_000, () => {
    const Way = pick(["Web", "Web", "Web", "Post"]), begun = START + Math.floor(roll() * DAYS) * DAY + (8 + 9 * roll()) * HOUR, late = begun >= Date.UTC(2026, 4, 1), rows: Row[] = [["Handed in", begun, "Counter"]], row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    let on = row("Paid", begun + (Way === "Web" ? roll() * HOUR : (3 + 6 * roll()) * DAY * (slower && late ? 3 : 1)), "Till");
    on = row("Checked", on + (1 + 2 * roll()) * DAY, pick(["Abel", "Bode", "Dahl"]));
    if (roll() < (Way === "Post" ? 0.4 : late ? 0.06 : 0.35)) on = row("Papers brought", row("Papers asked for", on + HOUR, "Abel") + (2 + 8 * roll()) * DAY, "Applicant");
    row("Decided", on + (1 + 3 * roll()) * DAY, pick(["Abel", "Bode", "Dahl"]));
    return { columns: { Way }, rows };
  }))).filter((line) => /^Since .* typically spend .* between “Handed in” and “Paid”/.test(line)); };
  it("is none of those somebody worked on", () => { expect(asked(false)).toEqual([]); });
  it("but one where they take longer themselves", () => { const told = asked(true); expect(told.length).toBeGreaterThan(0); expect(told.filter((line) => !/^Since (?:Apr|May) 2026 cases with Way “Post” typically spend 1\d(?:\.\d)? days between “Handed in” and “Paid”, 6(?:\.\d)? days before\./.test(line))).toEqual([]); });
});

describe("round SY: a step that is new", { timeout: 120_000 }, () => {
  // Since April the large ones are signed twice, some after somebody complained how long it takes.
  const { roll, pick } = rolls(19), log = logOf(6_000, () => {
    const begun = START + Math.floor(roll() * DAYS) * DAY + 9 * HOUR, signed = begun >= Date.UTC(2026, 1, 1), objects = roll() < 0.2;
    return { columns: {}, rows: [["Handed in", begun, null], ["Checked", begun + DAY, null], ...(objects ? [["Complaint", begun + 2 * DAY, null] as Row] : []), ...(signed && roll() < 0.6 ? [["Signed again", begun + 3 * DAY, null] as Row] : []), [pick(["Called", "Seen", "Written to"]), begun + 4 * DAY, null], ["Decided", begun + 5 * DAY, null]] };
  }), table = tableOf(log), at = (name: string) => table.names.indexOf(name);
  /** What is said of where cases go on to from a complaint; `told`: that there is a new step is told already, by a month two later. */
  const onward = (told: boolean) => { const when = wholly(casePeriodSlices(table, UTC_CLOCK, (from, to) => (to - from) / 1000))!, before = { deed: { kind: "goes", step: at("Signed again") }, at: 9, periods: [] } as unknown as ShareChange; return wholly(onwardChangeSlices({ table, running: new Uint8Array(table.ids.length) }, [], when, told ? [before] : [], UTC_CLOCK)).map(({ deed }) => deed); };
  it("is told once, not again of those who come to it from a step only some do", () => {
    expect(onward(false)).toContainEqual(expect.objectContaining({ kind: "next", after: at("Complaint"), step: at("Signed again") }));
    expect(onward(true).filter((deed) => "step" in deed && deed.step === at("Signed again"))).toEqual([]);
  });
});

describe("round SY: a set time between two steps", () => {
  const days = (of: Record<number, number>) => { const counts = new Int32Array(401); for (const [day, count] of Object.entries(of)) counts[Number(day)] = count; return counts; }, sum = (counts: Int32Array) => counts.reduce((all, count) => all + count, 0);
  const firstOf = (of: Record<number, number>) => firstDay(days(of), sum(days(of)));
  it("is the day from which on many come, and hardly any before", () => {
    expect(firstOf({ 14: 300, 15: 200, 16: 120, 17: 90, 20: 60, 30: 20 })).toBe(14);
    expect(firstOf({ 2: 3, 14: 300, 15: 200, 16: 120, 17: 90, 20: 60, 30: 20 })).toBe(14);
  });
  it("and none where they come little by little, now and then sooner, or a day or two later", () => {
    expect(firstOf({ 5: 10, 6: 30, 7: 60, 8: 100, 9: 140, 10: 180, 11: 200, 12: 180, 13: 140, 14: 100 })).toBe(0);
    expect(firstOf({ 3: 50, 14: 300, 15: 200, 16: 120 })).toBe(0);
    expect(firstOf({ 1: 300, 2: 200, 3: 100 })).toBe(0);
    expect(firstOf(Object.fromEntries(Array.from({ length: 50 }, (_, day) => [14 + day, 20])))).toBe(0);
  });
  it("nor where the two are done on one weekday each", () => { expect(firstOf({ 7: 400, 14: 200, 21: 100 })).toBe(0); expect(firstOf({ 7: 400, 9: 120, 14: 200, 21: 100 })).toBe(7); });

  const seconds = (from: number, to: number) => (to - from) / 1000;
  /** Orders that may be sent back: `rows` of one, whose begin is at nine in the morning. */
  const orders = (rows: (begun: number, roll: () => number) => Row[], size = 600) => { const { roll } = rolls(3); return tableOf(logOf(size, (one) => ({ columns: {}, rows: rows(START + (one % 300) * DAY + 9 * HOUR, roll) }))); };
  const periods = (table: FlatCases) => wholly(waitingPeriodSlices(table, UTC_CLOCK, seconds)), named = (table: FlatCases) => periods(table).map(({ from, to, days }) => [table.names[from], table.names[to], days]);
  const paid = (begun: number, roll: () => number): Row[] => [["Ordered", begun, null], ["Sent", begun + DAY, null], ["Arrived", begun + (2 + 3 * roll()) * DAY, null], ["Money passed on", begun + (31 + 4 * roll() * roll()) * DAY, null]];
  it("is counted from the step it goes by, where another one is done before that", () => { expect(named(orders(paid))).toEqual([["Sent", "Money passed on", 30]]); });
  it("is waited for where all else was done a day before at least", () => {
    const [item] = periods(orders((begun, roll) => [["Ordered", begun, null], ["Sent", begun + DAY, null], ["Arrived", begun + (roll() < 0.5 ? 5 : 30.5) * DAY, null], ["Money passed on", begun + (31.1 + 4 * roll() * roll()) * DAY, null]]));
    expect(item.idle / item.cases).toBeGreaterThan(0.4); expect(item.idle / item.cases).toBeLessThan(0.6);
  });
  it("is not told where cases take far longer, where the two often come the other way round, or where the one comes every month", () => {
    const told = (rows: (begun: number, roll: () => number) => Row[], days = 300) => { const { roll } = rolls(3); return named(tableOf(logOf(600, (one) => ({ columns: {}, rows: rows(START + (one % days) * DAY / 2 + 9 * HOUR, roll) })))); };
    // Round TD: their other steps come after a time of their own each: what always comes 25 days later waits for these days.
    expect(told((begun, roll) => [["Ordered", begun, null], ["Sent", begun + DAY, null], ["Arrived", begun + (30 - 22 * roll() ** 4) * DAY, null], ["Money passed on", begun + (31 + 4 * roll() * roll()) * DAY, null], ["Warranty over", begun + (200 + 130 * roll()) * DAY, null]], 60)).toEqual([]);
    expect(told((begun, roll) => roll() < 0.1 ? [["Ordered", begun, null], ["Money passed on", begun + DAY / 2, null], ["Arrived", begun + 3 * DAY, null], ["Sent", begun + 40 * DAY, null]] : paid(begun, roll))).toEqual([]);
    expect(told((begun, roll) => [["Opened", begun, null], ...[30, 60, 90, 120].map((day): Row => ["Billed", begun + day * DAY, null]), ["Closed", begun + (121 + 60 * roll()) * DAY, null]])).toEqual([]);
  });
  it("is none that few go on to: who calls after nine days calls for the time it takes", () => {
    const calls = (share: number) => named(orders((begun, roll) => [["Ordered", begun, null], ["Sent", begun + DAY, null], ...(roll() < share ? [["Called", begun + (10 + 3 * roll()) * DAY, null] as Row] : []), ["Closed", begun + (20 + 5 * roll()) * DAY, null]])).filter(([, to]) => to === "Called");
    expect(calls(0.3)).toEqual([]); expect(calls(0.9)).toHaveLength(1);
  });
  it("is no set time where somebody was asked and needs some days", () => {
    const answers = (least: number) => named(orders((begun, roll) => [["Ordered", begun, null], ["Quote asked", begun + HOUR, null], ["Quote received", begun + HOUR + (least + 5 * roll() * roll()) * DAY, null], ["Closed", begun + (least + 7 + 9 * roll()) * DAY, null]])).filter(([, to]) => to === "Quote received");
    expect(answers(4)).toEqual([]); expect(answers(10)).toHaveLength(1);
    // Nor where other things are done meanwhile.
    expect(named(orders((begun, roll) => { const often = (name: string): Row[] => roll() < 0.5 ? [[name, begun + (1 + 6 * roll()) * DAY, null]] : []; return [["Ordered", begun, null], ["Quote asked", begun + HOUR, null], ...often("Called"), ...often("Seen"), ...often("Measured"), ["Quote received", begun + HOUR + (4 + 5 * roll() * roll()) * DAY, null], ["Closed", begun + (12 + 9 * roll()) * DAY, null]]; })).filter(([, to]) => to === "Quote received")).toEqual([]);
  });
  it("says so, and lists and counts them", () => {
    const table = orders(paid), [item] = periods(table);
    expect(item.ids.length).toBe(item.idle);
    expect(item.idle).toBeGreaterThan(590);
    expect(waitingPeriodCases(item, table.names)).toBe("cases that waited only for the 30 days after “Sent” to be over");
    expect(plainText(waitingPeriodSentence(item, table.names, (time) => `${Math.round(time / 86_400)} days`) as never)).toMatch(/^“Money passed on” comes 30 days after “Sent” at the earliest\. In (?:100|99)% of the cases all else was done by then, typically \d\d days before/);
    const sooner: WaitingPeriod = { ...item, sooner: 1 };
    expect(plainText(waitingPeriodSentence(sooner, table.names, String) as never)).toContain("at the earliest, in all but one case. In ");
    expect(plainText(waitingPeriodSentence({ ...sooner, sooner: 3 }, table.names, String) as never)).toContain("at the earliest, in all but 3 cases. In ");
    expect(Array.from(waitingPeriodTable([item], table.names).rows as unknown[][])[0].slice(0, 6)).toEqual(["Money passed on", "Sent", 30, 600, 0, item.idle]);
  });
  it("is named with the steps a case waits for as well, and what comes before it is over is not waited for", () => {
    const waited = (days: number) => { const table = orders((begun, roll) => { const warden = (2 + 16 * roll()) * DAY, lab = (2 + 16 * roll()) * DAY; return [["Checked", begun, null], ["Letter sent", begun + HOUR, null], ["Warden answered", begun + warden, null], ["Lab answered", begun + lab, null], ["Written", begun + Math.max(warden, lab, days * DAY + HOUR) + 12 * HOUR * roll(), null], ["Sent off", begun + 30 * DAY, null]]; }); return wholly(lastOfSeveralSlices(table, seconds, UTC_CLOCK)).map((item) => plainText(lastOfSeveralSentence(item, table.names, (time) => `${(time / 86_400).toFixed(1)} days`) as never)); };
    expect(waited(0)).toEqual([expect.stringMatching(/^“Written” waits for “Lab answered” and “Warden answered”, which go on side by side\. .* is the last of them in 5\d% of the cases, typically 5\.\d days after the others: .* 2\.\d days sooner on average\.$/)]);
    expect(waited(11)).toEqual([expect.stringMatching(/^“Written” waits for “Lab answered” and “Warden answered”, which go on side by side, and until 11 days after “Letter sent” are over\. .* is the last of them in 3\d% of the cases, typically 2\.\d days after the others: .* 1\.\d days sooner on average\.$/)]);
    const words = plainText(lastOfSeveralSentence({ to: 3, cases: 100, took: 1, all: 100, from: [{ step: 1, cases: 60, median: 5, each: 2 }, { step: 2, cases: 40, median: 3, each: 1 }], period: { from: 0, days: 14 } } as never, ["A", "B", "C", "D"], String) as never);
    expect(words).toMatch(/^“D” waits for “B” and “C”, which go on side by side, and until 14 days after “A” are over\. /);
  });
});

describe("round SY: steps that belong together, and that do not", () => {
  const pairs = (rows: (begun: number, roll: () => number) => Row[]) => { const { roll } = rolls(6), table = tableOf(logOf(1500, (one) => ({ columns: {}, rows: rows(START + (one % 300) * DAY, roll) }))); return wholly(stepPairSlices(table)).map(({ from, to }) => `${table.names[from]} > ${table.names[to]}`); };
  it("an answer belongs to its question, though something is always done right after that", () => {
    const asked = (later: number) => pairs((begun, roll) => [["Opened", begun, null], ["Warden asked", begun + DAY, null], ["Letter sent", begun + DAY + later, null], ["Soil tested", begun + (2 + 9 * roll()) * DAY, null], ["Warden answered", begun + (2 + 9 * roll()) * DAY, null], ["Written", begun + 12 * DAY, null]]);
    expect(asked(HOUR / 4)).toContain("Warden asked > Warden answered");
  });
  it("a word alone makes no pair of the start and what comes to one in ten", () => {
    const received = (share: number) => pairs((begun, roll) => [["Request received", begun, null], ["Checked", begun + DAY * (1 + roll()), null], ["Told", begun + DAY * (2 + roll()), null], ...(roll() < share ? [["Protest received", begun + DAY * (4 + 3 * roll()), null] as Row] : []), ["Decided", begun + 9 * DAY, null]]);
    expect(received(0.1).filter((pair) => pair.includes("Protest"))).toEqual([]);
  });
});

describe("round SY: one step instead of another", () => {
  // The clerks ask the warden and tell the neighbours; for sheds nobody is asked.
  const both = (ask: number) => { const { roll, pick } = rolls(8), log = logOf(3000, (one) => { const begun = START + one * HOUR, clerk = pick(["Ada", "Bo", "Cy"]), done = begun + (1.1 + 0.9 * roll()) * HOUR; return { columns: {}, rows: [["Opened", begun, "Desk"], ["Checked", begun + HOUR, clerk], ...(roll() < ask ? [["Warden asked", done, clerk] as Row] : []), ["Letter sent", done + 0.2 * HOUR, clerk], ["Written", begun + 50 * HOUR, clerk]] as Row[] }; }); return wholly(eitherSteps(log.traces, tableOf(log), [])); };
  it("is none where the second is done after the first as well", () => { expect(both(0.8)).toEqual([]); });
});

describe("round SY: two steps in turn", () => {
  /** `first`: how often a comes before b; `c` lies between them in `between` of the cases. */
  const turns = (first: number, between = 0) => { const { roll } = rolls(5), table = tableOf(logOf(2000, (one) => { const begun = START + one * HOUR, ahead = roll() < first; return { columns: {}, rows: [["o", begun, null], [ahead ? "a" : "b", begun + HOUR, null], ...(roll() < between ? [["c", begun + 2 * HOUR, null] as Row] : []), [ahead ? "b" : "a", begun + 3 * HOUR, null]] }; })), at = (name: string) => table.names.indexOf(name), { beside, hardly } = wholly(stepsInTurn(table, [{ from: at("a"), to: at("b") }])); return [beside(at("a"), at("b")), hardly(at("a"), at("b"))]; };
  it("go on side by side where now one, now the other is first", () => { expect(turns(0.6)).toEqual([true, false]); expect(turns(0.95)).toEqual([false, false]); });
  it("and hardly a case goes from one to the other where something nearly always lies between", () => { expect(turns(1, 0.95)).toEqual([false, true]); expect(turns(1, 0.8)).toEqual([false, false]); });
  it("says nothing of two it was not asked about", () => { const table = tableOf(permits(50)), { beside, hardly } = wholly(stepsInTurn(table, [])); expect([beside(0, 1), hardly(0, 1)]).toEqual([false, false]); });
});
