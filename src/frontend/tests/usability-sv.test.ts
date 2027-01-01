// Round SV: a bank's loans, where the flat is valued, the title searched and the income looked at side by side: what the next step waits for, what only comes because a loan is late, and who waits.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { LastOfSeveralSteps } from "../src/components/LastOfSeveralSteps";
import { RUNNING } from "../src/case-target";
import { originsOf } from "../src/change-origins";
import { goesOnLater, saysItAll } from "../src/compare";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { handsNextSlices } from "../src/hands-next";
import { heldUpSlices } from "../src/held-up";
import { LAST_PART, lastOfSeveralSlices, lastOfSeveralTable, toldLast } from "../src/last-of-several";
import { lateByThen } from "../src/late-by-then";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { stepJoinSlices, stepPairSlices } from "../src/step-spans";
import type { Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 10, 1), DAYS = 365;

function rolls(seed: number) {
  const roll = () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
  return { roll, pick: <T,>(from: readonly T[]): T => from[Math.floor(roll() * from.length)], between: (low: number, high: number) => low + (high - low) * roll() };
}
interface Log { names: string[]; traces: Trace[]; }
interface Planted { /** Norwood values a flat six days later since April. */ norwood?: boolean; /** A payroll link proves the income of the employed since June: no papers, and within hours. */ link?: boolean; /** Loans of 400,000 or more wait days for an underwriter since August. */ large?: boolean; /** Who waits longest calls, and the rate is held for longer after 30 days. */ late?: boolean; /** One after the other instead of side by side. */ inRow?: boolean; seed?: number; }

function loans(size: number, { norwood = true, link = true, large = true, late = true, inRow = false, seed = 7 }: Planted = {}): Log {
  const { roll, pick, between } = rolls(seed), END = START + DAYS * DAY, names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const from = (month: number) => Date.UTC(2026, month - 1, 1);
  const traces = Array.from({ length: size }, (_, id) => {
    const columns = { Appraiser: pick(["Norwood", "Bell & Marsh", "Keystone", "Hale"]), Employment: pick(["Employed", "Employed", "Employed", "Self-employed"]), Amount: String(Math.round(between(80, 700)) * 1000) };
    const rows: [string, number, string][] = [], row = (name: string, time: number, who: string) => { rows.push([name, time, who]); return time; };
    const began = START + roll() * DAYS * DAY, credit = began + between(4, 30) * HOUR, linked = link && columns.Employment === "Employed" && began >= from(6);
    row("Application received", began, "Web"); row("Credit report received", credit, "Bureau");
    const valued = credit + between(2, 8) * HOUR, title = (inRow ? valued + 4 * DAY : credit) + between(3, 9) * HOUR, slow = norwood && columns.Appraiser === "Norwood" && began >= from(4) ? 6 * DAY : 0;
    row("Appraisal ordered", valued, "Desk");
    const there = [row("Appraisal received", valued + between(1.5, 7) * DAY * (inRow ? 0.5 : 1) + slow, columns.Appraiser)];
    const searched = inRow ? there[0] + HOUR : title; row("Title search ordered", searched, "Desk");
    there.push(row("Title report received", searched + between(2, 6.5) * DAY, "Registry"));
    const papers = inRow ? there[1] + HOUR : credit + between(1, 5) * HOUR;
    if (linked) there.push(row("Income verified", papers + between(1, 6) * HOUR, "Payroll link"));
    else { row("Income documents requested", papers, "Desk"); const sent = row("Income documents received", papers + between(1, 5) * DAY, "Customer"); there.push(row("Income verified", sent + between(4, 30) * HOUR, "Desk")); }
    const ready = Math.max(...there), since = Date.UTC(2026, 7, 1), wait = large && Number(columns.Amount) >= 400_000 && began >= since ? between(3, 6) * DAY : between(6, 30) * HOUR;
    let time = row("Underwriting started", ready + wait, `U0${1 + Math.floor(roll() * 5)}`);
    time = row("Approved", time + between(3, 30) * HOUR, "Underwriter");
    const paid = time + between(4, 12) * DAY;
    if (late && ready - began > 10 * DAY && roll() < 0.5) row("Customer called", began + between(9.5, 10) * DAY, "Service");
    if (late && paid - began > 22 * DAY) row("Rate lock extended", began + 22 * DAY, "Desk");
    row("Loan funded", paid, "Treasury");
    const events = rows.filter(([, at]) => at < END).sort((a, b) => a[1] - b[1]).map(([name, at, resource]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), resource, attributes: columns }));
    return { case_id: `L-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}

const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const lines = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : block.kind === "text" ? [plainText(block.text as never)] : []));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const seconds = (from: number, to: number) => (to - from) / 1000;

describe("round SV: what stands on a bank's first page", () => {
  let found: ReportFindings, first: string[], all: string[];
  beforeAll(() => { found = findings(loans(6000)); first = firstPage(found); all = lines(found); }, 120_000);
  const has = (words: string) => first.some((line) => line.includes(words));
  it("says who takes longer and where, and nothing of what only comes because they do", () => {
    const line = first.find((one) => one.includes("“Norwood”, which take"))!;
    expect(line).toMatch(/They spend 6 days more between “Appraisal ordered” and “Appraisal received”\.$/);
    expect(all.filter((one) => /more cases going through “(?:Rate lock extended|Customer called)”/.test(one))).toEqual([]);
    expect(all.filter((one) => one.includes("Those that do take") && /“(?:Rate lock extended|Customer called)”/.test(one))).toEqual([]);
    expect(all.some((one) => one.startsWith("Since ") && one.includes("“Norwood” go through “Rate lock extended”"))).toBe(true);
  });
  it("says that large loans wait for an underwriter, though fewer hand in papers by then", () => {
    expect(first.some((one) => /^Since Aug 2026 cases with Amount of 4\d0,000 or more/.test(one) && one.includes("between “Appraisal received” and “Underwriting started”"))).toBe(true);
  });
  it("names no wait between two steps that go on side by side", () => {
    expect(all.filter((one) => one.startsWith("Since ") && /between “(?:Income verified|Title report received)” and “(?:Title report received|Appraisal received|Customer called)”/.test(one))).toEqual([]);
    expect(all.filter((one) => one.includes("between “Approved” and “Rate lock extended”"))).toEqual([]);
  });
  it("says what the underwriter waits for", () => {
    expect(has("“Appraisal received” is the last of them in 5")).toBe(true);
    expect(reportSections(found).some(({ blocks }) => blocks.some((block) => block.kind === "subheading" && block.text === LAST_PART))).toBe(true);
  });
  it("does not say that more go on to a step all of them do", () => {
    expect(all.filter((one) => one.includes("is left out") && /go on to “(?:Income verified|Appraisal ordered|Title search ordered)”/.test(one))).toEqual([]);
  });
  it("finds nobody stuck where others of its steps came meanwhile", () => {
    expect(all.filter((one) => one.includes("are still at"))).toEqual([]);
  });
});

describe("round SV: steps that wait for the last of several", () => {
  it("are found where these go on side by side, and get no pair then", () => {
    const log = loans(1500, { norwood: false, link: false, large: false, late: false }), table = tableOf(log), at = (name: string) => log.names.indexOf(name);
    expect(wholly(stepJoinSlices(table)).map(({ to, from }) => [to, [...from].sort((a, b) => a - b)])).toEqual([[at("Underwriting started"), ["Appraisal received", "Title report received", "Income verified"].map(at).sort((a, b) => a - b)]]);
    expect(wholly(stepPairSlices(table)).some(({ to }) => to === at("Underwriting started"))).toBe(false);
    const [found] = wholly(lastOfSeveralSlices(table, seconds));
    expect(found.from.reduce((sum, { cases }) => sum + cases, 0)).toBe(found.cases);
    // Where the last one comes, and how long after the one before it, by hand.
    let sum = 0, cases = 0;
    for (const { events } of log.traces) {
      const done = events.findIndex(({ activity }) => activity === found.to);
      if (done < 0) continue;
      const times = events.slice(0, done).filter(({ activity }) => found.from.some(({ step }) => step === activity)).map(({ activity, timestamp }) => [Date.parse(timestamp!), activity]).sort((a, b) => b[0] - a[0]);
      cases++;
      if (times[0][1] === found.from[0].step) sum += (times[0][0] - times[1][0]) / 1000;
    }
    expect(found.cases).toBe(cases);
    expect(found.from[0].each).toBeCloseTo(sum / cases, 3);
    expect(toldLast([found])).toHaveLength(1);
  });
  it("leave no pair of a step and what few cases come to after it", () => {
    const { roll, between } = rolls(6), parcels = (ask: number) => logOf(["Requested", "Handed in", "Arrived", "Closed", "Asked"], Array.from({ length: 2000 }, () => {
      const begun = 300 * roll(), sent = begun + between(1, 2), there = sent + between(2, 9);
      return { kind: "A", rows: [[0, begun], [1, sent], [2, there], [3, sent + 12 + roll()], ...(roll() < ask ? [[4, sent + between(4, 7)] as const] : [])] as const };
    }), 400);
    const asked = (log: ReturnType<typeof parcels>) => wholly(stepPairSlices(log.table)).filter(({ to }) => to === 4);
    expect(asked(parcels(0.05))).toEqual([]);
    expect(asked(parcels(0.9))).toEqual([{ from: 1, to: 4 }]);
  });
  it("are not those asked for on the same morning", () => {
    const log = loans(1500, { link: false, late: false }), at = (name: string) => log.names.indexOf(name);
    expect(wholly(stepPairSlices(tableOf(log)))).toContainEqual({ from: at("Income documents requested"), to: at("Income documents received") });
  });
  it("are none where the next step comes as long after one of them whichever is last", () => {
    const { roll } = rolls(3), offsets = [0], steps: number[] = [], ends: number[] = [];
    const build = (waits: (a: number, b: number) => number) => {
      offsets.length = 1; steps.length = ends.length = 0;
      for (let at = 0; at < 600; at++) { const a = 1 + 4 * roll(), b = 1 + 4 * roll(), rows = [[0, 0], [1, a], [2, b], [3, waits(a, b)], [4, 20 + roll()]].sort((one, other) => one[1] - other[1]); for (const [step, time] of rows) { steps.push(step); ends.push(time); } offsets.push(steps.length); }
      return wholly(stepJoinSlices({ offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends), starts: null, ids: Array.from({ length: 600 }, (_, at) => String(at)), names: ["Begun", "Left", "Right", "Joined", "Over"], people: null, columns: [] } as never)).filter(({ to }) => to === 3);
    };
    expect(build((a, b) => Math.max(a, b) + 1 + roll())).toEqual([{ to: 3, from: [1, 2] }]);
    expect(build((a) => a + 4.2 + roll())).toEqual([]);
  });
  it("are none where one comes after the other", () => {
    const table = tableOf(loans(1500, { inRow: true, late: false }));
    expect(wholly(stepJoinSlices(table))).toEqual([]);
    expect(wholly(lastOfSeveralSlices(table, seconds))).toEqual([]);
  });
  it("stand on Timing with the cases to keep", () => {
    const names = ["Ordered", "Left", "Right", "Done"], items = [{ to: 3, cases: 10, took: 500_000, from: [{ step: 1, cases: 7, median: 7200, each: 5000, ids: Int32Array.of(0, 2) }, { step: 2, cases: 3, median: 3600, each: 1000, ids: Int32Array.of(1) }] }];
    const html = renderToStaticMarkup(createElement(LastOfSeveralSteps, { items, ids: ["a", "b", "c"], names, duration: (value: number) => `${value / 3600} hours`, working: false, onFilterCases: () => undefined }));
    expect(html).toContain("Keep only the 7 cases in which “Left” is the last thing “Done” waits for");
    expect(html).toContain("70%");
    expect(toldLast(items)).toEqual([]);
    expect(Array.from(Array.from(lastOfSeveralTable(items, names, false).rows)[0]).slice(0, 4)).toEqual(["Done", "Left", 10, 7]);
  });
});

describe("round SV: a step that comes only because a case is late", () => {
  const late = (time: (at: number) => [number | null, number], before = (at: number) => 1 + at % 7 / 7) => {
    const offsets = [0], steps: number[] = [], ends: number[] = [];
    for (let at = 0; at < 400; at++) { const [extra, over] = time(at); steps.push(0); ends.push(0); steps.push(1); ends.push(before(at)); if (extra !== null) { steps.push(2); ends.push(extra); } steps.push(3); ends.push(over); offsets.push(steps.length); }
    return wholly(lateByThen({ offsets: Int32Array.from(offsets), steps: Int32Array.from(steps), ends: Float64Array.from(ends) } as never, 4, 2, new Int8Array(400).fill(1)));
  };
  it("is one on a set day by when most are over", () => { expect(late((at) => at % 4 ? [null, 10 + at % 10] : [22, 25 + at % 5])).toBe(true); 
    expect(late((at) => at % 4 ? [null, 6] : [7, 11], () => 0)).toBe(false); });
  it("is one where as many others last that long", () => { expect(late((at) => at % 4 === 0 ? [14 + at % 3, 25] : [null, at % 4 === 1 ? 25 : 8])).toBe(true); });
  it("is not one that comes early and takes its time", () => { expect(late((at) => at % 4 ? [null, 10 + at % 10] : [2 + at % 3, 25 + at % 5])).toBe(false); });
});

describe("round SV: what a longer time is made up of", () => {
  it("leaves out what only comes in the place of another step", () => {
    const gaps = [{ from: 1, gap: 3 }, { from: 1, gap: -3.5 }, { from: 2, gap: 2 }, { from: null, gap: 1 }], later = goesOnLater(gaps);
    expect(gaps.map(later)).toEqual([false, false, true, true]);
    expect([saysItAll(6, 5.6), saysItAll(-6, -5.6), saysItAll(2.3, 4.2)]).toEqual([true, true, false]);
  });
});

describe("round SV: what became longer for everybody is not put down to a step that changed before", () => {
  // Loans of before and since August, those since wait five days longer; the papers are gone from half of them, or a link stands in their place.
  const of = Array.from({ length: 1200 }, (_, at) => ({ since: at >= 600, own: at % 2 === 0 })), sides = Int8Array.from(of, ({ since }) => Number(since)), wait = (longer: (since: boolean, own: boolean) => number) => { const { roll } = rolls(9); return Float64Array.from(of, ({ since, own }) => longer(since, own) + roll()); };
  const everybody = wait((since) => since ? 6 : 1), only = wait((since, own) => since && own ? 6 : 1);
  it("where a part of the log no longer does it", () => {
    const cause = [{ deed: { kind: "through" as const, step: 1 }, does: Uint8Array.from(of, ({ since, own }) => Number(!since || !own)), of: { id: "own", name: { short: "Own", words: "own cases" }, holds: (index: number) => of[index].own } }];
    expect(wholly(originsOf(everybody, sides, cause, 2))).toEqual([]);
    expect(wholly(originsOf(only, sides, cause, 2))).toHaveLength(1);
  });
  it("where another step stands in its place", () => {
    const cause = [{ deed: { kind: "through" as const, step: 2 }, does: Uint8Array.from(of, ({ since, own }) => Number(since && own)), replaces: 1, did: Uint8Array.from(of, ({ since, own }) => Number(!since || !own)) }];
    expect(wholly(originsOf(everybody, sides, cause, 2))).toEqual([]);
    expect(wholly(originsOf(only, sides, cause, 2))).toHaveLength(1);
  });
});

const logOf = (names: string[], cases: readonly { kind: string; rows: readonly (readonly [number, number, string?])[] }[], end: number) => {
  const held = cases.map(({ kind, rows }) => ({ kind, rows: rows.filter(([, day]) => day <= end).sort((a, b) => a[1] - b[1]), cut: rows.some(([, day]) => day > end) })).filter(({ rows }) => rows.length);
  const traces = held.map(({ kind, rows }, id) => ({ case_id: `C-${id}`, attributes: {}, events: rows.map(([activity, day, resource]) => ({ activity, timestamp: new Date(START + Math.round(day * 86_400) * 1000).toISOString(), resource: resource ?? "Desk", attributes: { Kind: kind } })) })) as unknown as Trace[];
  return { table: tableOf({ names, traces }), running: Uint8Array.from(held, ({ cut }) => cut ? RUNNING : 0), end: START + end * DAY };
};

describe("round SV: nobody is stuck at a step whose other end is still to come", () => {
  const stuck = (never: boolean) => {
    const { roll, between } = rolls(5);
    return wholly(heldUpSlices(logOf(["Asked", "Search ordered", "Looked at", "Search done", "Decided"], Array.from({ length: 5000 }, () => {
      const begun = 365 * roll(), kind = roll() < 0.3 ? "Linked" : "On paper", search = begun + between(1, 2), early = kind === "Linked" && begun > 352 || roll() < 0.03, late = !early && roll() < 0.12, done = search + (never && kind === "Linked" && begun > 335 ? 90 : between(3, 7));
      return { kind, rows: [[0, begun], [1, search], [2, early ? begun + between(0.3, 0.9) : late ? done + 0.3 : search + between(0.1, 1)], [3, done], [4, done + 1]] as const };
    }), 365), seconds));
  };
  it("though another step came sooner for the others", () => { expect(stuck(false)).toEqual([]); });
  it("but who waits for that end longer than the others do is", () => { expect(stuck(true).map(({ step, value }) => [step, value])).toEqual([[1, "Linked"]]); });
});

describe("round SV: what comes next after one person's work", () => {
  const next = (mine: number, others: number) => {
    const { roll } = rolls(11), log = logOf(["Asked", "Paid", "Closed", "Called", "Mailed", "Filed"], Array.from({ length: 3000 }, (_, at) => { const who = ["Abel", "Bo", "Carla", "Dora"][at % 4], usual = roll() < (who === "Abel" ? mine : others); return { kind: "A", rows: [[0, at / 10], [1, at / 10 + 1, who], [usual ? 2 : 3 + Math.floor(3 * roll()), at / 10 + 2]] as const }; }), 400);
    return wholly(handsNextSlices(log.table, log.running, new Set())).filter(({ step, then, less }) => step === 1 && then === 2 && !less).map(({ people }) => people.map(({ name }) => name));
  };
  it("is no news where nearly everybody's goes the same way", () => { expect(next(1, 0.86)).toEqual([]); });
  it("is where the others' seldom does", () => { expect(next(0.6, 0.2)).toEqual([["abel"]]); });
});
