// Round TF: who leaves and whose cases then lie, what is only the log's end or the hour, and a set time told in one line.
import { describe, expect, it } from "vitest";
import { casesOfLogSlices, type FlatCases } from "../src/flat-cases";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { countedLog } from "../src/ocel-in-short";
import { inShort, reportSections, type ReportFindings } from "../src/report";
import { reportFindingSlices, type ReportRequest } from "../src/report-findings";
import { wholly } from "../src/slices";
import { standstillCases, standstillSentence, withoutStandstillSpells } from "../src/standstills";
import type { Trace } from "../src/types";
import { givenAsTheyEnd } from "../src/values-of-an-end";
import { waitingPeriodSlices } from "../src/waiting-period";
import { whoLeftSlices } from "../src/who-left";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5);
/** Numbers from 0 to 1 that look drawn, the same each time. */
const draws = (seed: number) => () => { seed = seed + 0x6d2b79f5 | 0; let x = Math.imul(seed ^ seed >>> 15, 1 | seed); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4_294_967_296; };
interface Log { names: string[]; traces: Trace[]; }
type Row = [name: string, time: number, who: string];
function logOf(size: number, rowsOf: (at: number) => { columns?: Record<string, string>; rows: Row[] }, end = Infinity): Log {
  const names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; };
  const traces = Array.from({ length: size }, (_, id) => {
    const { columns = {}, rows } = rowsOf(id);
    const events = rows.filter(([, at]) => at < end).sort((a, b) => a[1] - b[1]).map(([name, at, resource]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), resource, attributes: { ...columns } }));
    return { case_id: `C-${id}`, attributes: {}, events } as unknown as Trace;
  }).filter(({ events }) => events.length);
  return { names, traces };
}
const findings = ({ names, traces }: Log): ReportFindings => wholly(reportFindingSlices({ data: countedLog({ type: "cases", names, traces }), traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as ReportRequest));
const firstPage = (found: ReportFindings): string[] => inShort(found).shown.map(({ text }) => plainText(text as never));
const reported = (found: ReportFindings): string[] => reportSections(found).flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(Array.isArray(item) ? item : [item] as never)) : []));
const tableOf = ({ names, traces }: Log): FlatCases => wholly(casesOfLogSlices(traces, names));
const calendar = (from: number, to: number) => (to - from) / 1000;
const days = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;

const LEFT = Date.UTC(2026, 7, 28, 18), TAKEN = Date.UTC(2026, 8, 21, 8), END = Date.UTC(2026, 11, 1);
/** The next time from 8:00 to 17:00 on a weekday. */
function atWork(time: number): number {
  let day = Math.floor(time / DAY) * DAY, hour = (time - day) / HOUR;
  if (hour >= 17) { day += DAY; hour = 8 + hour % 1; }
  while ([0, 6].includes(new Date(day).getUTCDay())) { day += DAY; hour = 8 + hour % 1; }
  return day + Math.max(hour, 8 + hour % 1) * HOUR;
}
/** Six reps who see their own deals through, a step every day or two. Ines leaves; `after`: what becomes of the steps due to be done by somebody who left. */
function deals({ size = 9000, gone = ["Ines"], after = "lie", leads = false, strays = 0, end = END }: { size?: number; gone?: string[]; after?: "lie" | "handed" | "never"; leads?: boolean; strays?: number; end?: number } = {}): Log {
  const draw = draws(5), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)], reps = ["Ines", "Ravi", "Marcus", "Jana", "Liv", "Tom"];
  let strayed = 0;
  return logOf(size, () => {
    const began = START + draw() * (END - START), rep = pick(reps), rows: Row[] = [], away = gone.includes(rep);
    if (away && began > LEFT && !leads) return { rows: [] };
    rows.push(["Lead created", atWork(began), rep]);
    let time = atWork(began), who = rep;
    if (away && began > LEFT) who = "Ravi";
    for (const name of ["Contacted", "Offer written", "Offer sent", "Followed up", "Signed"]) {
      time = atWork(time + (18 + 20 * draw()) * HOUR);
      if (who === rep && away && time > LEFT) {
        if (strays > strayed) { time = atWork(LEFT + 5 * DAY * ++strayed); rows.push([name, time, rep]); continue; }
        if (after === "never") break;
        who = after === "handed" ? pick(["Ravi", "Jana", "Liv"].filter((name) => !gone.includes(name))) : "Ravi";
        if (after === "lie") time = atWork(TAKEN + 40 * HOUR * draw());
      }
      rows.push([name, time, who]);
    }
    return { rows };
  }, end);
}
const leftOf = (log: Log) => wholly(whoLeftSlices(tableOf(log), UTC_CLOCK, calendar));
const saidOf = (log: Log) => leftOf(log).map((item) => plainText(standstillSentence(item, log.names, UTC_CLOCK, days)));

describe("round TF: who left, and whose cases then lie", () => {
  it("is told with who went on with them, since when, and how long they waited", () => {
    const log = deals(), [said, ...others] = saidOf(log);
    expect(others).toEqual([]);
    expect(said).toMatch(/^Ines did nothing after 28 Aug 2026: \d+ cases waited until Ravi went on with them, most from 21 Sep on, typically 2\d(\.\d)? days instead of \d(\.\d)? days\.$/u);
    expect(standstillCases(leftOf(log)[0], log.names, UTC_CLOCK)).toMatch(/^cases that lay after Ines did nothing/u);
  });
  it("also where cases still begin in that name, or a step or two is written down later", () => {
    expect(saidOf(deals({ leads: true }))[0]).toMatch(/^Ines did nothing but “Lead created” after 28 Aug 2026/u);
    expect(saidOf(deals({ strays: 2 }))[0]).toMatch(/^Ines did hardly anything after 28 Aug 2026/u);
  });
  it("and where nobody has gone on with them so far", () => {
    expect(saidOf(deals({ after: "never", end: Date.UTC(2026, 9, 10) }))[0]).toMatch(/^Ines has done nothing since 28 Aug 2026: \d+ cases that were Ines’s still wait, typically for \d+(\.\d)? days so far/u);
  });
  it("but not of whoever hands the cases over in time, nor where many leave at once", () => {
    expect(leftOf(deals({ after: "handed" }))).toEqual([]);
    // Round TH: where many leave at once and their cases lie, that is one line; where these are handed over it is work organised anew.
    expect(leftOf(deals({ gone: ["Ines", "Marcus", "Jana"], after: "handed" }))).toEqual([]);
    expect(leftOf(deals({ gone: ["Ines", "Marcus", "Jana"] })).map(({ whose }) => whose?.left?.people)).toEqual([3]);
    expect(leftOf(deals({ gone: [] }))).toEqual([]);
  });
  it("explains why the cases of whoever took over take longer, if that is most of it", () => {
    const log = deals(), left = leftOf(log), held = new Set(left[0].ids), part = (more: number) => ({ group: { holds: (index: number) => held.has(index) }, mean: [10 * 86_400, (10 + more) * 86_400] as const, cases: [500, 100] as const });
    expect(withoutStandstillSpells({ parts: [part(6), part(40)] }, left).parts).toHaveLength(1);
    expect(withoutStandstillSpells({ parts: [part(6)] }, []).parts).toHaveLength(1);
  });
  it("stands on the first page, and in place of the colleague whose cases take longer since", () => {
    const found = findings(deals()), all = reported(found);
    expect(firstPage(found).filter((line) => line.startsWith("Ines did nothing after 28 Aug 2026"))).toHaveLength(1);
    expect(all.filter((line) => /“Ravi” worked on take/u.test(line))).toEqual([]);
  });
});

describe("round TF: a set time that is over only after the log's end", () => {
  /** Two thirds of the applicants are refused, and their data is deleted half a year later, for `kept` of them never. */
  const applicants = (kept = 0, span = 430) => {
    const draw = draws(9);
    return logOf(4000, () => {
      const came = START + draw() * span * DAY, seen = came + (1 + 4 * draw()) * DAY, rows: Row[] = [["Received", came, "Portal"], ["Screened", seen, draw() < 0.5 ? "Abel" : "Bode"]];
      if (draw() < 0.35) { const met = seen + (3 + 9 * draw()) * DAY; rows.push(["Interview", met, "Abel"], ["Hired", met + (4 + 20 * draw()) * DAY, "Bode"]); return { rows }; }
      const refused = seen + 2 * HOUR * draw();
      rows.push(["Refused", refused, "Abel"]);
      if (draw() >= kept) rows.push(["Data deleted", (Math.floor(refused / DAY) + 180) * DAY + 2 * HOUR, "Job"]);
      return { rows };
    }, START + span * DAY);
  };
  const periodsOf = (log: Log) => wholly(waitingPeriodSlices(tableOf(log), UTC_CLOCK, calendar));
  it("counts nobody whose days are not over, and is one line with where cases wait longest", () => {
    const log = applicants(), [item] = periodsOf(log);
    expect(item).toMatchObject({ days: 180 }); expect(item.unanswered).toBeUndefined();
    const found = findings(log), told = firstPage(found).filter((line) => line.includes("180 days"));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(/^Cases spend most time between “Refused” and “Data deleted”.*“Data deleted” comes 180 days after “Refused” at the earliest, and nothing else is done in that time\. Without these 180 days/u);
    expect(reported(found).filter((line) => /going through “Refused” take longer/u.test(line))).toEqual([]);
  });
  it("is no end of the unanswered though most are not that far when the log ends", () => {
    const [item] = periodsOf(applicants(0, 320));
    expect(item).toMatchObject({ days: 180 }); expect(item.unanswered).toBeUndefined();
  });
  it("says in how many of the cases it comes where it does not in all", () => {
    const log = applicants(0.12, 320), [item] = periodsOf(log);
    expect(item.unanswered!.of).toBeLessThan(1500); expect(item.cases / item.unanswered!.of).toBeGreaterThan(0.84);
    const told = firstPage(findings(log)).filter((line) => line.includes("180 days"));
    expect(told).toHaveLength(1); expect(told[0]).toMatch(/exactly 180 days after “Refused”, in 8\d% of the cases that come to it\. Without these 180 days such cases would take/u);
  });
});

describe("round TF: the hour and the weekday of one of two steps", () => {
  it("say when each is done, and not what one of them comes to", () => {
    // Refusals go out at any hour of the day after; interviews are held then from 8 to 10, on a Monday where they can be.
    const draw = draws(4), log = logOf(6000, () => {
      const came = atWork(START + draw() * 300 * DAY), who = draw() < 0.5 ? "Abel" : "Bode", other = draw() < 0.5 ? "Abel" : "Bode", day = Math.floor(came / DAY + 1 + 4 * draw()), monday = new Date(day * DAY).getUTCDay() === 1;
      const rows: Row[] = [["Received", came - HOUR, "Portal"], ["Screened", came, who]], meets = draw() < 0.41;
      const then = meets ? (monday || draw() < 0.5 ? 8 + 2 * draw() : 8 + 10 * draw()) : 8 + 10 * draw();
      rows.push([meets ? "Interview" : "Refused", day * DAY + then * HOUR, other], ["Filed", day * DAY + (then + 3) * HOUR, who]);
      return { rows };
    });
    expect(reported(findings(log)).filter((line) => /instead of “(Refused|Interview)” in .* between \d+:00 and \d+:00/u.test(line))).toEqual([]);
  }, 60_000);
});

describe("round TF: values given as cases end", () => {
  it("are found as before where the first of many cases say nothing else", () => {
    const names = ["Came", "Done", "Cancelled"], size = 20_000, off = (at: number) => at % 10 === 0;
    // Some have the reason from the start: one in `often`.
    const table = (often: number) => logOf(size, (at) => ({ rows: [["Came", START + at * HOUR, "A"], [off(at) ? "Cancelled" : "Done", START + at * HOUR + DAY, "A"]] })).traces.map((trace, at) => { const own = trace as unknown as { events: { attributes: Record<string, string> }[] }; if (off(at)) { own.events[1].attributes.Reason = "Slow"; if (at % (10 * often) === 0) own.events[0].attributes.Reason = "Slow"; } return trace; });
    const given = (often: number) => { const traces = table(often), flat = wholly(casesOfLogSlices(traces, ["Came", "Cancelled", "Done"])); expect(names).toHaveLength(3); return wholly(givenAsTheyEnd([{ key: "Reason", cases: Int32Array.from({ length: size / 10 }, (_, at) => at * 10) }], traces, flat)); };
    expect(given(20)).toEqual([true]);
    expect(given(10)).toEqual([true]);
    expect(given(5)).toEqual([false]);
  });
});

describe("round TF: what is only the time a case has had", () => {
  /** Applications over a year, refused within a month or two with a reason that stands in the case from then on, their data deleted after half a year; Tim begins in July. */
  const log = (() => {
    const draw = draws(12), pick = <T,>(from: readonly T[]): T => from[Math.floor(draw() * from.length)], names: string[] = [], step = (name: string) => { const at = names.indexOf(name); return at < 0 ? names.push(name) - 1 : at; }, end = START + 365 * DAY;
    const traces = Array.from({ length: 8000 }, (_, id) => {
      const came = START + draw() * 365 * DAY, who = pick(came > Date.UTC(2026, 6, 1) ? ["Abel", "Bode", "Curt", "Tim"] : ["Abel", "Bode", "Curt"]), Department = pick(["Engineering", "Sales", "Finance"]), refused = draw() < 0.6, Reason = refused ? pick(["Another candidate", "Salary", "No fit"]) : "";
      const rows: [string, number, string][] = [["Received", came, "Portal"], ["Screened", came + 2 * DAY * draw(), who]], decided = came + (5 + (Department === "Engineering" ? 75 : 35) * draw()) * DAY;
      rows.push([refused ? "Refused" : "Hired", decided, pick(["Dora", "Emil"])]);
      if (refused) rows.push(["Data deleted", (Math.floor(decided / DAY) + 180) * DAY + 2 * HOUR, "Job"]);
      return { case_id: `A-${id}`, attributes: {}, events: rows.filter(([, at]) => at < end).map(([name, at, resource]) => ({ activity: step(name), timestamp: new Date(Math.round(at / 1000) * 1000).toISOString(), resource, attributes: { Department, Reason: at >= decided ? Reason || null : null } })) } as unknown as Trace;
    }).filter(({ events }) => events.length);
    return { names, traces };
  })();
  it("is neither told of who began later, nor of a reason that comes with a later step", () => {
    const all = reported(findings(log));
    expect(all.length).toBeGreaterThan(5);
    expect(all.filter((line) => /Tim.*“Data deleted”/u.test(line))).toEqual([]);
    expect(all.filter((line) => /^Since .* have Reason/u.test(line))).toEqual([]);
  });
});
