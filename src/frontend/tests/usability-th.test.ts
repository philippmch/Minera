// Round TH: what only the filters' pick brings about is not said of the cases kept, people who leave together are one line, a set time of some cases says so, and a step's outcome keeps those that came to it.
import { describe, expect, it } from "vitest";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { changesInWhole, handsInWhole, setDaysInWhole } from "../src/held-in-whole";
import type { LogChanges } from "../src/log-changes";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import type { ResourceWaits } from "../src/resource-waits";
import type { SetDays } from "../src/set-days";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillSlices, standstillsKeptSlices } from "../src/standstills";
import type { Trace } from "../src/types";
import { waitingPeriodSentence, waitingPeriodSlices } from "../src/waiting-period";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5), END = Date.UTC(2026, 11, 1);
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who?: string, columns?: Record<string, string>];
function logOf(size: number, rowsOf: (at: number) => { columns?: Record<string, string>; rows: Row[] }, end = END): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns = {}, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < end).sort((a, b) => a[1] - b[1]).map(([name, at, resource, own]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), ...(resource ? { resource } : {}), attributes: { ...columns, ...own } }));
    return { case_id: `C-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log, further: Partial<ReportRequest> = {}): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null, ...further } as unknown as ReportRequest));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const calendar = (from: number, to: number) => (to - from) / 1000;
const days = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;

const LEFT = Date.UTC(2026, 7, 14, 18), TAKEN = Date.UTC(2026, 8, 7, 8);
/** Applications seen through by six recruiters, a step every two or three days; those of whoever leaves lie until others go on with them. `came`: since June references are asked for. */
function hiring({ gone = ["Elena"], handed = [], came = false, size = 6000, each = 2 }: { gone?: string[]; handed?: string[]; came?: boolean; size?: number; /** Days from one step to the next, on average. */ each?: number } = {}): Log & { lay: Log } {
  const draw = draws(5), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)], all = ["Elena", "Aylin", "Peter", "Jana", "Liv", "Tom"], lay = new Set<string>();
  const log = logOf(size, (at) => {
    const began = START + draw() * (END - START), rows: Row[] = [["Received", began, "Portal"]];
    let who = pick(began < LEFT ? all : all.filter((name) => !gone.includes(name) && !handed.includes(name))), time = began;
    for (const name of ["Screened", ...(came && began > Date.UTC(2026, 5, 1) ? ["References asked"] : []), ...(draw() < 0.4 ? ["Sent to department", "Interview", "Offer sent"] : ["Rejected"])]) {
      time += (0.5 + draw()) * each * DAY;
      if (time > LEFT && (gone.includes(who) || handed.includes(who))) { if (gone.includes(who)) { time = TAKEN + 30 * HOUR * draw(); if (rows.at(-1)![2] === who) lay.add(`C-${at}`); } who = pick(all.filter((name) => !gone.includes(name) && !handed.includes(name))); }
      rows.push([name, time, who]);
    }
    return { rows };
  });
  return { ...log, lay: { names: log.names, traces: log.traces.filter(({ case_id }) => lay.has(case_id)) } };
}

describe("round TH: of cases picked by how long they waited", () => {
  const log = hiring({ size: 30_000, each: 6 }), whole = tableOf(log);
  const shares = (lines: readonly string[]) => lines.filter((line) => /^Since .*(% of the cases|go through|end with)/u.test(line));
  it("no changed share is told that the log as opened does not have", () => {
    expect(log.lay.traces.length).toBeGreaterThan(40);
    const share = (log: Log, name: string, from: string, held: readonly [number, number]) => ({ steps: [{ deed: { kind: "through", step: log.names.indexOf(name) }, group: null, from, cases: [50, 50], held }], kinds: [], parts: [], times: [], amounts: [], targets: [], whole: [] }) as unknown as LogChanges;
    const left = (log: Log, change: LogChanges) => wholly(changesInWhole(change, log.names, log.traces.map(({ case_id }) => case_id), tableOf(log), UTC_CLOCK)).steps.length, changed = hiring({ came: true });
    expect(left(log, share(log, "Sent to department", "2026-08-10", [49, 25]))).toBe(0);
    expect(left(changed, share(changed, "References asked", "2026-06-01", [0, 48]))).toBe(1);
    expect(left(changed, share(changed, "References asked", "2026-06-01", [48, 0]))).toBe(0);
    expect(shares(firstPage(findings(log.lay, { byTime: true, whole })))).toEqual([]);
  });
  it("but one it has is", () => {
    const changed = hiring({ came: true }), slow: Log = { names: changed.names, traces: changed.traces.filter(({ events }) => Date.parse(events.at(-1)!.timestamp!) - Date.parse(events[0].timestamp!) > 7 * DAY) };
    expect(shares(firstPage(findings(slow, { byTime: true, whole: tableOf(changed) }))).some((line) => line.includes("“References asked”"))).toBe(true);
  });
  it("nobody is slow for having taken them over, nor a step bound to the days on which they were", () => {
    const slow = (name: string) => ({ total: 1, nobody: 0, worked: 0, of: new Map(), next: [], slow: [{ step: log.names.indexOf("Interview"), people: [{ name, typical: 27 * DAY / 1000, times: 20 }], others: 6 * DAY / 1000 }] }) as unknown as ResourceWaits, on: SetDays[] = [{ step: log.names.indexOf("Rejected"), beside: [], days: [{ day: "2026-09-07", cases: 30 }, { day: "2026-09-08", cases: 20 }], held: 50, of: 55, typical: 20 * DAY / 1000, share: 0.5, apart: 1 }];
    expect(wholly(setDaysInWhole(on, log.names, whole, UTC_CLOCK))).toEqual([]);
    expect(wholly(handsInWhole(slow("Aylin"), log.names, whole, calendar))!.slow).toEqual([]);
  });
});

describe("round TH: people who leave together", () => {
  const leftOf = (log: Log) => wholly(standstillSlices({ table: tableOf(log) }, UTC_CLOCK, calendar)).filter(({ whose }) => whose?.left);
  const saidOf = (log: Log) => leftOf(log).map((item) => plainText(standstillSentence(item, log.names, UTC_CLOCK, days)));
  it("are told of in one line, with the cases of both", () => {
    const log = hiring({ gone: ["Elena", "Tom"] }), [said, ...others] = saidOf(log);
    expect(others).toEqual([]);
    expect(said).toMatch(/^(Elena and Tom|Tom and Elena) did nothing after 1\d Aug 2026: \d+ cases waited until 4 others went on with them, most from 7 Sep on, typically \d\d(\.\d)? days instead of \d(\.\d)? days\.$/u);
    expect(standstillCases(leftOf(log)[0], log.names, UTC_CLOCK)).toMatch(/^cases that lay after (Elena and Tom|Tom and Elena) did nothing any more$/u);
    expect(Math.abs(leftOf(log)[0].ids.length - log.lay.traces.length)).toBeLessThan(0.15 * log.lay.traces.length);
  });
  it("also three of six, which is no work organised anew where their cases lie", () => {
    expect(saidOf(hiring({ gone: ["Elena", "Tom", "Liv"] }))).toEqual([expect.stringMatching(/^(Elena|Tom|Liv), (Elena|Tom|Liv) and (Elena|Tom|Liv) did nothing after/u)]);
  });
  it("but not who handed the cases over", () => {
    expect(saidOf(hiring({ gone: ["Elena"], handed: ["Tom"] }))).toEqual([expect.stringMatching(/^Elena did nothing after/u)]);
  });
  it("and of cases kept because one of them left the others are not named again", () => {
    const log = hiring({ gone: ["Elena", "Tom"] }), whole = tableOf(log), all = new Set(Array.from(leftOf(log)[0].ids, (index) => whole.ids[index]));
    const kept: Log = { names: log.names, traces: log.traces.filter(({ case_id }) => all.has(case_id)) };
    expect(firstPage(findings(kept, { byTime: true, whole })).filter((line) => line.includes("did nothing")).length).toBeLessThanOrEqual(1);
  });
});

describe("round TH: a team that closes", () => {
  /** Three teams of three; the cases of one lie for three weeks when its office is closed. */
  const CLOSED = Date.UTC(2026, 5, 30, 18), TAKEN = Date.UTC(2026, 6, 20, 8), TEAMS = ["Lisbon", "Porto", "Cork"], PEOPLE: Record<string, string[]> = { Lisbon: ["Ana", "Rui", "Ines"], Porto: ["Joao", "Marta", "Luis"], Cork: ["Sean", "Aoife", "Niamh"] };
  const offices = (() => { const draw = draws(17), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)]; return logOf(12000, () => {
    const began = START + draw() * (END - START), rows: Row[] = [["Submitted", began, "Customer"]];
    let team = pick(began < CLOSED ? TEAMS : TEAMS.slice(1)), who = pick(PEOPLE[team]), time = began;
    for (const name of ["Checked", "Approved", "Card sent"]) {
      time += (10 + 25 * draw()) * HOUR;
      if (team === "Lisbon" && time > CLOSED) { time = TAKEN + 30 * HOUR * draw(); team = pick(TEAMS.slice(1)); who = pick(PEOPLE[team]); }
      rows.push([name, time, who, { Team: team }]);
    }
    return { rows };
  }); })();
  const whole = tableOf(offices), left = wholly(standstillSlices({ table: whole }, UTC_CLOCK, calendar)).filter(({ whose }) => whose?.left);
  it("is told as the team, not as its people", () => { expect(left.map(({ whose }) => `${whose!.label} ${whose!.value}`)).toEqual(["Team Lisbon"]); });
  it("also of some of its cases, and not at all of those kept for it", () => {
    const keep = (ids: readonly string[]) => { const own = new Set(ids); return wholly(standstillsKeptSlices(whole, tableOf({ names: offices.names, traces: offices.traces.filter(({ case_id }) => own.has(case_id)) }), UTC_CLOCK, calendar)).filter(({ whose }) => whose?.left).map(({ whose }) => whose!.value); };
    const lay = Array.from(left[0].ids, (index) => whole.ids[index]);
    expect(keep(lay)).toEqual([]);
    expect(keep([...lay.slice(5), ...whole.ids.slice(0, 200)])).toEqual(["Lisbon"]);
  });
});

describe("round TH: a set time", () => {
  const closing = (part: number) => { const draw = draws(3); return logOf(1500, () => {
    const began = START + draw() * (END - START), solved = began + 2 * DAY * draw() + HOUR;
    return { rows: draw() < part ? [["Opened", began], ["Solved", solved], ["Closed", solved + 7 * DAY]] : [["Opened", began], ["Withdrawn", began + DAY * draw()]] };
  }); };
  const said = (log: Log) => plainText(waitingPeriodSentence(wholly(waitingPeriodSlices(tableOf(log), UTC_CLOCK, calendar))[0], log.names, days));
  it("of some of the cases says that it is of such cases", () => {
    expect(said(closing(0.2))).toContain("Without these 7 days such cases would take ");
    expect(said(closing(0.95))).toContain("Without these 7 days cases would take ");
  });
});

describe("round TH: Keep below what cases come to after a step", () => {
  it("keeps those with the value that come to it", () => {
    const draw = draws(31), log = logOf(6000, () => {
      const began = START + draw() * (END - START), home = draw() < 0.5, rows: Row[] = [["Invoice sent", began], ["Due", began + 14 * DAY]];
      if (draw() < 0.3) { rows.push(["First reminder", began + 16 * DAY]); if (draw() < (home ? 0.6 : 0.1)) rows.push(["Second reminder", began + (26 + 3 * draw()) * DAY]); }
      rows.push(["Paid", began + (30 + 9 * draw()) * DAY]);
      return { columns: { Customer: home ? "Household" : "Company" }, rows };
    });
    const line = inShort(findings(log)).shown.find(({ text }) => /with Customer “\w+” that come to “First reminder” go (on|through)/u.test(plainText(text as never)))!, value = /Customer “(\w+)”/u.exec(plainText(line.text as never))![1];
    const theirs = log.traces.filter(({ events }) => events.some(({ activity }) => log.names[activity] === "First reminder") && (events[0].attributes as Record<string, string>).Customer === value).map(({ case_id }) => case_id);
    expect(line.cases!.count).toBe(theirs.length);
    expect(line.cases!.words).toBe(`cases with Customer “${value}” that come to “First reminder”`);
    expect(line.cases!.request(log.traces).row.picked?.ids).toEqual(theirs);
  });
});

describe("round TH: whose cases of a region it is that wait longer", () => {
  /** Since July the letters of the west are posted by another office and paid five days later. `all`: so are its mails. */
  const invoices = (all = false, collected = false) => { const draw = draws(53); return logOf(16000, () => {
    const began = START + draw() * (END - START), west = draw() < 0.35, letter = draw() < 0.4, late = west && (letter || all) && began > Date.UTC(2026, 6, 1);
    return { columns: { Region: west ? "West" : ["North", "South"][Math.floor(2 * draw())], "Sent by": letter ? "Letter" : "Mail" }, rows: [["Invoice created", began], ["Invoice sent", began + 5 * HOUR * draw()], ["Payment received", began + (6 + 6 * draw() + (late ? 5 : 0)) * DAY], ...(collected ? [["File closed", began + (17 + 60 * draw()) * DAY] as Row] : [])] };
  }); };
  const west = (log: Log) => firstPage(findings(log)).filter((line) => line.startsWith("Since") && line.includes("“West”"));
  it("names the value of another column where it is only those", () => {
    expect(west(invoices()).some((line) => /It is only those with Sent by “Letter”, which spend 1\d(\.\d)? days there, \d(\.\d)? days before\./u.test(line))).toBe(true);
  });
  it("also where it is one wait of many days", () => {
    const { changes } = findings(invoices(false, true)), [time] = changes!.times.filter(({ group }) => group?.name.words === "cases with Region “West”");
    expect(time.only?.group.name.words).toBe("cases with Sent by “Letter”");
  });
  it("and none where it is all of them", () => {
    const lines = west(invoices(true));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((line) => line.includes("only those"))).toBe(false);
  });
});
