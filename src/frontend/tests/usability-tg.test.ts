// Round TG: the days of a set time left out with a click, no set times that are only how cases were picked, a team that is closed, one change told once, and the step a reminder is counted from.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KeepCommonStepsContext } from "../src/components/CommonStepsOffer";
import { SetTimes } from "../src/components/SetTimes";
import { casesPickedByTime } from "../src/filter-parts";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, standstillSlices } from "../src/standstills";
import type { Trace } from "../src/types";
import { endsWithPeriod, lastingPeriodSlices, waitingPeriodSlices } from "../src/waiting-period";
import { withoutSaidOfDay, type WeekFinding } from "../src/week-times";
import type { CombinedCause } from "../src/combined-causes";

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
const setTimes = (log: Log) => wholly(waitingPeriodSlices(tableOf(log), UTC_CLOCK, calendar));

/** Tickets that close by themselves seven days after they were solved; with `then` a survey is sent after that. */
function tickets(then = false): Log {
  const draw = draws(3);
  return logOf(600, () => {
    let time = START + draw() * (END - START);
    const rows: Row[] = [["Opened", time]];
    rows.push(["Solved", time += 2 * DAY * draw() + HOUR], ["Closed", time += 7 * DAY]);
    if (then) rows.push(["Survey sent", time += 3 * DAY * draw()]);
    return { rows };
  });
}

describe("round TG: the days of a set time are left out with a click", () => {
  const shown = (log: Log, drop?: (names: readonly string[]) => void) => { const items = setTimes(log); return renderToStaticMarkup(createElement(KeepCommonStepsContext.Provider, { value: drop ? { keep: () => {}, drop, busy: false } : null }, createElement(SetTimes, { items, ids: [], names: log.names, duration: days }))); };
  it("where the step that ends them is the last one", () => {
    const log = tickets(), [item, ...others] = setTimes(log);
    expect(others).toEqual([]);
    expect([log.names[item.from], log.names[item.to], item.days, item.last]).toEqual(["Solved", "Closed", 7, item.cases]);
    expect(endsWithPeriod(item)).toBe(true);
    expect(shown(log, () => {})).toContain("Leave out these 7 days</button>");
    expect(inShort(findings(log)).shown.flatMap(({ period }) => period ?? [])).toEqual([{ step: "Closed", before: "Solved", days: 7 }]);
  });
  it("but not where work goes on after it, nor where the log cannot be filtered", () => {
    const log = tickets(true), item = setTimes(log).find(({ from, to }) => log.names[from] === "Solved" && log.names[to] === "Closed")!;
    expect(item.days).toBe(7);
    expect(endsWithPeriod(item)).toBe(false);
    expect(shown(log, () => {})).not.toContain("Leave out");
    expect(shown(tickets())).not.toContain("Leave out");
  });
  it("nor where they are little of the time", () => {
    const [item] = setTimes(tickets());
    expect(endsWithPeriod({ ...item, took: 10 * item.each })).toBe(false);
  });
});

describe("round TG: cases picked by how long they waited have set times of their own", () => {
  /** Most go on within two days; those begun just before 14 August lay until 7 September. */
  const log = (() => { const draw = draws(9); return logOf(2400, (at) => {
    const lies = at % 10 === 0, began = lies ? Date.UTC(2026, 7, 11) + 3 * DAY * draw() : START + draw() * (END - START), rows: Row[] = [["Received", began], ["Screened", began + 4 * HOUR]];
    rows.push(["Rejected", lies ? Date.UTC(2026, 8, 7, 8) + 20 * HOUR * draw() : began + 4 * HOUR + 2 * DAY * draw()]);
    return { rows };
  }); })();
  const kept: Log = { names: log.names, traces: log.traces.filter((_, at) => at % 10 === 0) };
  it("that are none in the whole log", () => {
    const table = tableOf(kept), told = (whole: FlatCases | null) => wholly(lastingPeriodSlices(table, UTC_CLOCK, calendar, whole)).map(({ from, to }) => `${log.names[from]} > ${log.names[to]}`);
    expect(told(null).length).toBeGreaterThan(0);
    expect(told(tableOf(log))).toEqual([]);
  });
  it("and those of the whole log stay", () => {
    const all = tickets(), some: Log = { names: all.names, traces: all.traces.slice(0, 200) };
    expect(wholly(lastingPeriodSlices(tableOf(some), UTC_CLOCK, calendar, tableOf(all))).map(({ days }) => days)).toEqual([7]);
  });
  it("is asked of filters by id, by duration and by the time between steps only", () => {
    expect([{ keepCaseIds: ["1"], keepCaseIdsText: "cases that lay after Elena Fuchs did nothing any more" }, { caseDurationMin: 3 }, { caseDurationMax: 0 }, { stepSpan: { from: "a", to: "b" } }].map((filters) => casesPickedByTime(filters))).toEqual([true, true, true, true]);
    expect([null, {}, { removeActivities: ["a"] }, { attributeKey: "Region", keepAttributeValues: ["North"] }, { keepCaseIds: ["1"], keepCaseIdsText: "cases with Region “North” that go on to “Refused”" }].map((filters) => casesPickedByTime(filters))).toEqual([false, false, false, false, false]);
  });
});

describe("round TG: nor does it say since when such cases take longer", () => {
  /** Since August cases take three days longer, in the north only. */
  const log = (() => { const draw = draws(41); return logOf(4000, () => {
    const began = START + draw() * (END - START), north = draw() < 0.4;
    return { columns: { Region: north ? "North" : "South" }, rows: [["Received", began], ["Checked", began + 20 * HOUR * draw()], ["Done", began + 20 * HOUR + 2 * DAY * draw() + (north && began > Date.UTC(2026, 7, 1) ? 3 * DAY : 0)]] as Row[] };
  }); })();
  it("though it does of all others", () => {
    const longer = (lines: readonly string[]) => lines.filter((line) => /^Since .* longer/u.test(line));
    expect(longer(firstPage(findings(log))).length).toBeGreaterThan(0);
    expect(longer(firstPage(findings(log, { byTime: true, whole: tableOf(log) })))).toEqual([]);
  });
});

describe("round TG: a team that is closed", () => {
  const CLOSED = Date.UTC(2026, 5, 30, 18), TAKEN = Date.UTC(2026, 6, 20, 8);
  /** Three teams of eight; the cases of one lie for three weeks when its office is closed. */
  const offices = (() => { const draw = draws(17), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)], TEAMS = ["Lisbon", "Porto", "Cork"]; return logOf(12000, () => {
    const began = START + draw() * (END - START), rows: Row[] = [["Submitted", began, "Customer"]];
    let team = pick(began < CLOSED ? TEAMS : TEAMS.slice(1)), agent = `${team} ${Math.floor(8 * draw())}`, time = began;
    for (const name of ["Checked", "Approved", "Card sent"]) {
      time += (10 + 25 * draw()) * HOUR;
      if (team === "Lisbon" && time > CLOSED) { time = TAKEN + 30 * HOUR * draw(); team = pick(["Porto", "Cork"]); agent = `${team} ${Math.floor(8 * draw())}`; }
      rows.push([name, time, `agent ${agent.length * 1000 + [...agent].reduce((sum, letter) => sum * 7 % 997 + letter.charCodeAt(0), 0)}`, { Team: team }]);
    }
    return { rows };
  }); })();
  it("is told as one, with the two who went on with its cases", () => {
    const left = wholly(standstillSlices({ table: tableOf(offices) }, UTC_CLOCK, calendar)).filter(({ whose }) => whose?.left);
    expect(left).toHaveLength(1);
    expect(plainText(standstillSentence(left[0], offices.names, UTC_CLOCK, days))).toMatch(/^Team “Lisbon” did nothing after 30 Jun 2026: \d+ cases waited until (“Porto” and “Cork”|“Cork” and “Porto”) went on with them, most from 20 Jul on, typically \d\d(\.\d)? days instead of \d(\.\d)? days?\.$/u);
    expect(standstillCases(left[0], offices.names, UTC_CLOCK)).toBe("cases that lay after Team “Lisbon” did nothing any more");
  });
  it("and that none of the cases is its any more is not said beside it", () => {
    const lines = firstPage(findings(offices));
    expect(lines.filter((line) => line.includes("“Lisbon”"))).toHaveLength(1);
  });
});

describe("round TG: one change is one line", () => {
  it("where two values of a column take longer by the same new step", () => {
    const RULE = Date.UTC(2026, 7, 1), log = (() => { const draw = draws(23); return logOf(9000, () => {
      const began = START + draw() * (END - START), land = draw() < 0.1 ? "Cyprus" : draw() < 0.1 ? "Malta" : draw() < 0.5 ? "Spain" : "Poland", rows: Row[] = [["Submitted", began]];
      let time = began + (20 + 30 * draw()) * HOUR;
      rows.push(["Checked", time]);
      if (began >= RULE && ["Cyprus", "Malta"].includes(land)) rows.push(["Extra check", time += (80 + 40 * draw()) * HOUR]);
      rows.push(["Approved", time += (20 + 30 * draw()) * HOUR]);
      return { columns: { "Tax residence": land }, rows };
    }); })();
    const lines = firstPage(findings(log)), told = lines.filter((line) => /“(Cyprus|Malta)”/u.test(line) && /longer/u.test(line));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^Since Aug 2026 cases with Tax residence “(Cyprus|Malta)” take .+ longer: .+ Those with “(Cyprus|Malta)” take [\d.]+ days longer\.$/u);
  });
  it("and the weekday cases start on is no news where their step is done on two days only", () => {
    const pair = { causes: [{ kind: "value", key: "Type", words: "“Premium”" }, { kind: "day", day: 3 }], ids: new Int32Array(0), waits: { from: null, to: null, cases: 60, median: 7, others: 900, othersMedian: 5 } } as unknown as CombinedCause;
    const only = (value: string) => [{ kind: "days", step: 2, days: [1, 3], where: { label: "Type", value } }] as unknown as WeekFinding[];
    expect(withoutSaidOfDay([pair], only("Premium"))).toEqual([]);
    expect(withoutSaidOfDay([pair], only("Basic"))).toEqual([pair]);
    expect(withoutSaidOfDay([{ ...pair, waits: { ...pair.waits!, from: 0, to: 1 } }], only("Premium"))).toHaveLength(1);
  });
});

describe("round TG: a reminder", () => {
  it("is counted from the papers asked for, though these are looked at again once they are there", () => {
    const log = (() => { const draw = draws(31); return logOf(3000, () => {
      let time = START + draw() * (END - START);
      const rows: Row[] = [["Submitted", time], ["Checked", time += 20 * HOUR * draw() + HOUR]];
      if (draw() < 0.3) {
        rows.push(["Papers asked for", time += HOUR / 4]);
        if (draw() < 0.7) rows.push(["Papers there", time += (1 + 7 * draw()) * DAY], ["Checked", time += 20 * HOUR * draw()]);
        else { rows.push(["Reminder sent", time + 10 * DAY]); if (draw() < 0.5) rows.push(["Papers there", time += (11 + 5 * draw()) * DAY], ["Checked", time += 20 * HOUR * draw()]); else return { rows }; }
      }
      rows.push(["Approved", time += 20 * HOUR * draw()]);
      return { rows };
    }); })();
    const item = setTimes(log).find(({ to }) => log.names[to] === "Reminder sent")!;
    expect([log.names[item.from], item.days]).toEqual(["Papers asked for", 10]);
  });
});
