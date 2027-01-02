// Round TE: a sales team's quotes and a service desk's tickets: what nobody answers is closed on the day, dead days are told once, a region whose reminders stopped, a reason given at the end.
import { beforeAll, describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { givenAtTheEnd } from "../src/given-late";
import { withoutHeldUp, type HeldUp } from "../src/held-up";
import type { LogChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { shareChangeSentence, type ShareChange } from "../src/share-changes";
import type { Trace } from "../src/types";
import { theDay, waitingPeriodCases, waitingPeriodSentence, waitingPeriodSlices } from "../src/waiting-period";
import { weekTimeSlices } from "../src/week-times";
import { logCasesSlices } from "../src/over-time";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 9);
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string, own?: Record<string, string>];
function logOf(size: number, rowsOf: (at: number) => { columns: Record<string, string>; rows: Row[] }, end = Infinity): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < end).sort((a, b) => a[1] - b[1]).map(([name, at, resource, own]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), resource, attributes: { ...columns, ...own } }));
    return { case_id: `Q-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const reported = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : []));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const periodsOf = (log: Log) => wholly(waitingPeriodSlices(tableOf(log), UTC_CLOCK, (from, to) => (to - from) / 1000));
const days = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;

/** Quotes: a reminder after ten days, closed twenty days later where nobody answers; the South's get no reminder since September and wait longer; new customers' credit is checked, and the North's checks fail four times as often. */
function quotes({ size = 6000, unanswered = 0.17, seed = 7, stops = true } = {}): Log {
  const draw = draws(seed), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)], some = (hours: number) => hours * HOUR * (draw() + draw()), end = START + 330 * DAY, stopped = Date.UTC(2026, 8, 1);
  return logOf(size, () => {
    const Region = pick(["North", "South", "East", "West", "East", "West"]), Customer = pick(["New", "Known"]), columns = { Region, Customer, Product: pick(["Press", "Belt", "Kit"]) }, rows: Row[] = [], rep = pick(["Abel", "Bode", "Curt"]);
    let time = START + draw() * 330 * DAY;
    const row = (name: string, hours: number, who = rep, own?: Record<string, string>) => { time += hours * HOUR; rows.push([name, time, who, own]); };
    row("Lead created", 0); row("Contacted", some(20) / HOUR);
    if (draw() < 0.2) { row("Disqualified", some(40) / HOUR, rep, { Reason: pick(["No budget", "No need"]) }); return { columns, rows }; }
    row("Quote sent", some(60) / HOUR);
    const sent = time, reminds = !(stops && Region === "South" && sent >= stopped);
    if (draw() < unanswered * (reminds ? 1 : 2)) {
      if (reminds) row("Reminder sent", 240, "system");
      time = sent; row("Quote expired", 720, "system", { Reason: "No answer" });
      return { columns, rows };
    }
    if (reminds && draw() < 0.15) { row("Reminder sent", 240, "system"); row("Answered", some(40) / HOUR, "customer"); } else row("Answered", some(80) / HOUR, "customer");
    if (draw() < 0.3) { row("Lost", 1, "customer", { Reason: pick(["Price", "Stopped", "Competitor"]) }); return { columns, rows }; }
    row("Accepted", 1, "customer");
    if (Customer === "New") row(draw() < (Region === "North" ? 0.28 : 0.06) ? "Check failed" : "Check passed", some(20) / HOUR, "Finance");
    row("Signed", some(40) / HOUR);
    return { columns, rows };
  }, end);
}

describe("round TE: a day on which what nobody answers is closed", () => {
  const counted = (of: Record<number, number>) => { const counts = new Int32Array(402); for (const [day, count] of Object.entries(of)) counts[Number(day)] = count; return counts; };
  it("is the one nearly all come on, or on the next", () => {
    expect(theDay(counted({ 14: 300 }), 300)).toBe(14);
    expect(theDay(counted({ 14: 200, 15: 90, 17: 10 }), 300)).toBe(14);
  });
  it("and none where they come on many days, sooner, or within a week", () => {
    expect(theDay(counted({ 14: 100, 15: 60, 18: 80, 22: 60 }), 300)).toBe(0);
    expect(theDay(counted({ 9: 60, 14: 240 }), 300)).toBe(0);
    expect(theDay(counted({ 1: 300 }), 300)).toBe(0);
  });
  const offers = (least: number, most: number, { part = 0.1, reminded = false } = {}) => {
    const draw = draws(3);
    return logOf(3000, () => {
      const sent = START + draw() * 250 * DAY, rows: Row[] = [["Offer sent", sent, "Abel"]];
      if (draw() < part) { rows.push(["Closed unanswered", sent + (least + (most - least) * draw()) * DAY, "system"]); if (reminded) rows.push(["Reminder", sent + (6 + draw()) * DAY, "system"]); }
      else rows.push([draw() < 0.7 ? "Accepted" : "Declined", sent + 8 * DAY * draw() * draw(), "customer"]);
      return { columns: {}, rows };
    });
  };
  it("is told with what the others go on to and how soon", () => {
    const log = offers(14, 14), [item, ...others] = periodsOf(log);
    expect(others).toEqual([]);
    expect(item.unanswered).toMatchObject({ of: 3000, exactly: true });
    expect(plainText(waitingPeriodSentence(item, log.names, days))).toMatch(/^“Closed unanswered” comes exactly 14 days after “Offer sent”, in 1\d% of the cases that come to it\. 95% of the others go on to “Accepted” or “Declined” within \d days\.$/u);
    expect(waitingPeriodCases(item, log.names)).toBe("cases in which “Closed unanswered” came 14 days after “Offer sent”");
  });
  it("is that of the offer, not some seven or eight after the reminder", () => {
    const log = offers(14, 14, { reminded: true });
    expect(periodsOf(log).filter(({ to }) => log.names[to] === "Closed unanswered").map(({ from, days: after }) => [log.names[from], after])).toEqual([["Offer sent", 14]]);
  });
  it("stands in the report alone where one in twenty runs into it", () => {
    const pages = [0.05, 0.12].map((part) => { const found = findings(offers(14, 14, { part })), own = (lines: string[]) => lines.some((line) => line.includes("comes exactly 14 days after")); return [own(firstPage(found)), own(reported(found))]; });
    expect(pages).toEqual([[false, true], [true, true]]);
  });
  it("is told of no step that comes on any day", () => { expect(periodsOf(offers(9, 30))).toEqual([]); });
});

describe("round TE: a service desk's tickets that lie for seven days", { timeout: 120_000 }, () => {
  let desk: ReportFindings, shown: string[] = [];
  beforeAll(() => {
    const draw = draws(11), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)];
    desk = findings(logOf(4000, () => {
      const Topic = pick(["Access", "Mail", "Network", "SAP", "Printer"]), rows: Row[] = [], row = (name: string, hours: number, who: string, Team: string) => { time += hours * HOUR; rows.push([name, time, who, { Team }]); };
      let time = START + draw() * 250 * DAY;
      row("New", 0, "portal", "Service desk");
      if (Topic === "Access" ? draw() < 0.1 : true) { row("In progress", 1 + 9 * draw(), pick(["Abel", "Bode", "Curt"]), "Service desk"); row("Passed on", 1 + 5 * draw(), "Abel", "Service desk"); if (Topic === "SAP" && draw() < 0.6) row("Passed on", 9 * draw(), "Dahl", "Second line"); }
      row("In progress", 2 + 20 * draw(), pick(["Dahl", "Ernst", "Falk"]), "Second line"); row("Solved", 2 + 40 * draw(), pick(["Dahl", "Ernst", "Falk"]), "Second line"); row("Closed", 7 * 24, "system", "Second line");
      return { columns: { Topic }, rows };
    }));
    shown = firstPage(desk);
  });
  it("have one line for it, with how long they would take without these days", () => {
    const own = shown.filter((line) => line.includes("“Closed”") && line.includes("“Solved”") && /\b7 days\b/.test(line) && !line.includes("most common path"));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatch(/^Cases spend most time between “Solved” and “Closed”: typically 7 days.*“Closed” comes 7 days after “Solved” at the earliest, and nothing else is done in that time\. Without these 7 days cases would take \d.* on average instead of \d/u);
  });
  it("say of whom a step is done twice, how the work is shared out below all else, and not that only the service desk passes them on", () => {
    expect(shown[0]).toMatch(/^6\d% of the cases with Topic “SAP” do “Passed on” more than once, none of the others\.$/u);
    expect(shown.findIndex((line) => line.includes("Topic “Access” go through “Passed on”"))).toBe(shown.length - 1);
const own = { label: "Team “Service desk”", key: "Team", column: "Step", value: "Passed on", on: "In progress", next: true, cases: 3000, held: 2200, others: 4000 }, said = (othersHeld: number) => { const page = firstPage({ ...desk, said: [{ ...own, othersHeld }] } as unknown as ReportFindings), place = (words: string) => page.findIndex((line) => line.startsWith(words)); return Math.sign(place("After “In progress” with Team “Service desk”") - place("Cases spend most time")); };
    expect([said(400), said(0)]).toEqual([-1, 1]);
  });
});

describe("round TE: quotes of a region that gets no reminders any more", { timeout: 120_000 }, () => {
  const log = quotes();
  let found: ReportFindings, shown: string[] = [];
  beforeAll(() => { found = findings(log); shown = firstPage(found); });
  it("say so first, and not how long those take that still get one", () => {
    expect(shown[0]).toMatch(/^Since Sep 2026 none of the cases with Region “South” go through “Reminder sent”, \d\d% before\.$/u);
    expect(reported(found).filter((line) => line.startsWith("Since Sep 2026 none of") && line.includes("Those that do"))).toEqual([]);
  });
  it("as what has stopped, before all that only changed", () => { expect(inShort(found).shown[0].at).toMatchObject({ kind: "news", most: true }); });
  it("are said to lie there below all else, as that is what comes of it; others are near the top", () => {
    const at = log.names.indexOf("Quote sent"), lying = (value: string) => firstPage({ ...found, heldUp: [{ step: at, label: "Region", value, ids: Int32Array.from({ length: 60 }, (_, index) => index), typical: 18 * 86_400, usual: 5 * 86_400, held: 60, of: 200, others: 400, othersHeld: 0 }] } as unknown as ReportFindings).findIndex((line) => line.includes(`Region “${value}” are still at “Quote sent”`));
    expect([lying("South") > 3, lying("East")]).toEqual([true, 1]);
  });
  it("expire on a day, counted from the quote or from the reminder", () => {
    expect(shown.some((line) => /“Reminder sent” comes exactly 10 days after “Quote sent”, in \d\d% of the cases that come to it\./u.test(line))).toBe(true);
  });
  it("end for a reason, which is the end said again", () => {
    expect(shown.filter((line) => line.includes("with Reason “"))).toEqual([]);
    const columns = attributeBreakdowns(log.traces);
    expect(columns.filter(({ key }) => key === "Reason").map((entry) => givenAtTheEnd(log.traces, entry))).toEqual([true]);
    expect(columns.filter(({ key }) => key === "Region").map((entry) => givenAtTheEnd(log.traces, entry))).toEqual([false]);
  });
  it("have a check that fails in place of one that passes, and is not left out", () => {
    const lines = reported(found).filter((line) => line.includes("in place of"));
    expect(lines).toContainEqual(expect.stringMatching(/^With Customer “New”, “Check failed” comes in place of “Check passed” in \d\d% of the cases with Region “North”, in \d% of the others\.$/u));
    expect(reported(found).filter((line) => line.includes("it is left out in"))).toEqual([]);
  });
});

describe("round TE: what only says that fewer have gone on by now", () => {
  const held = (waiting: number): HeldUp[] => [{ step: 2, label: "Region", value: "South", ids: new Int32Array(waiting), typical: 1, usual: 1, held: waiting, of: 500, others: 500 } as unknown as HeldUp];
  const changes = { parts: [], steps: [{ deed: { kind: "through", step: 3 }, group: { name: { words: "cases with Region “South”" } }, held: [3000, 0], cases: [10_000, 4000] }] } as unknown as LogChanges;
  it("is left out where as many wait as are missing", () => { expect(withoutHeldUp(changes, held(900)).steps).toEqual([]); });
  it("and told where far more are missing than wait", () => { expect(withoutHeldUp(changes, held(300)).steps).toHaveLength(1); });
});

describe("round TE: times in two heaps of one size", { timeout: 120_000 }, () => {
  /** What is found in the afternoon is ordered the next day about half of the time, whatever is broken. */
  const repairs = (pump: number, others: number, seed: number): Log => {
    const draw = draws(seed);
    return logOf(4000, () => {
      const Fault = ["Pump", "Seal", "Board", "Bearing"][Math.floor(draw() * 4)], day = START - 9 * HOUR + Math.floor(draw() * 300) * DAY, found = day + (8 + 9 * draw()) * HOUR, late = found >= day + 15 * HOUR;
      const overnight = late && draw() < (Fault === "Pump" ? pump : others);
      return { columns: { Fault }, rows: [["Found", found, "Abel"], ["Ordered", overnight ? day + DAY + (8 + draw()) * HOUR : found + (0.5 + draw()) * HOUR, "Abel"], ["Repaired", found + (40 + 20 * draw()) * HOUR, "Abel"]] };
    });
  };
  const told = ({ names, traces }: Log) => wholly(weekTimeSlices(wholly(logCasesSlices(traces, names, null)), UTC_CLOCK, (from, to) => (to - from) / 1000, false)).filter((item) => JSON.stringify(item).includes("Pump"));
  it("are no news of one of them by a few in a hundred", () => { expect([17, 4, 9].map((seed) => told(repairs(0.56, 0.48, seed)).length)).toEqual([0, 0, 0]); });
  it("but where most of theirs wait overnight, and few of the others", () => { expect(told(repairs(0.8, 0.2, 17)).length).toBeGreaterThan(0); });
});

describe("round TE: a step some cases do not come to any more", () => {
  const change = (now: number) => ({ deed: { kind: "through", step: 0 }, group: null, since: { short: "Sep 2026", words: "cases started in Sep 2026" }, cases: [1000, 1000], held: [360, now], instead: null, takes: [20 * 86_400, 6 * 86_400], periods: [] }) as unknown as ShareChange;
  it("is not said to take those longer that do come to it", () => {
    expect(plainText(shareChangeSentence(change(0), ["Reminder sent"], days))).not.toContain("Those that do");
    expect(plainText(shareChangeSentence(change(100), ["Reminder sent"], days))).toContain("Those that do");
  });
});
