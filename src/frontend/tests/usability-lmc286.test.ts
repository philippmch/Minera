// Round LM-C286: visits that were missed, columns filled in on the way, who is behind late starts, deadlines and objections, and fewer findings by luck.
import { describe, expect, it } from "vitest";
import { caseGapSlices } from "../src/case-columns";
import { errorsAmong, outcomeErrors } from "../src/chance";
import { milestoneColumns } from "../src/csv-milestones";
import { casesOfLogSlices } from "../src/flat-cases";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** What is found out about a log, `whole` the one it was filtered from. */
function foundIn(names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) {
  const counts = names.map(() => [0, 0, 0]), edges = new Map<string, { source: number; target: number; count: number }>(), variants = new Map<string, { count: number; activities: number[] }>();
  for (const { events } of traces) {
    const steps = events.map(({ activity }) => activity as unknown as number), key = steps.join();
    steps.forEach((step, at) => {
      counts[step][0]++; if (!at) counts[step][1]++; if (at === steps.length - 1) { counts[step][2]++; return; }
      const way = `${step},${steps[at + 1]}`, edge = edges.get(way);
      if (edge) edge.count++; else edges.set(way, { source: step, target: steps[at + 1], count: 1 });
    });
    const variant = variants.get(key);
    if (variant) variant.count++; else variants.set(key, { count: 1, activities: steps });
  }
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, whole: whole && wholly(casesOfLogSlices(whole, names)), working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[], whole?: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces, whole)));

const until = (names: readonly string[], cases: readonly { steps: readonly (readonly [string, number, string?])[]; more: Record<string, string> }[], end: number) =>
  cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at, who]) => ({ step: names.indexOf(name), at, who })); return own.length ? [trace(id, own, more)] : []; });

/** Around `middle`, now and then far longer, as waits are. */
const wait = (middle: number, luck: () => number, wide = 0.4) => middle * Math.exp(wide * Math.sqrt(-2 * Math.log(luck())) * Math.cos(2 * Math.PI * luck()));
type Made = { steps: [string, number, string?][]; more: Record<string, string> };

const pick = <T,>(list: readonly T[], luck: () => number) => list[Math.floor(list.length * luck())];

describe("round LM-C286: visits that were missed", () => {
  const two = (n: number) => String(n).padStart(2, "0");
  const called = (word: string, planned = (at: number) => `2025-${two(1 + at % 9)}-${two(1 + at % 28)} ${two(8 + at % 9)}:00`) => milestoneColumns(["Visit", "Planned start", "Actual start", "Actual end", "Status"], Array.from({ length: 400 }, (_, at) => {
    const plan = planned(at), done = at % 8 > 0, day = `2025-${two(1 + at % 9)}-${two(1 + at % 28)} ${two(8 + at % 9)}`;
    return [`V${1000 + at}`, plan, done ? `${day}:10` : "", done ? `${day}:40` : "", done ? "Completed" : word];
  }))!.calledOff;
  it("are cases, whatever the agency calls them", () => { for (const word of ["Missed", "Cancelled", "No reply at door"]) expect(called(word)?.values, word).toEqual([word]); });
  it("but not what is still to be done", () => { for (const word of ["Scheduled", "Pending", "In progress", "Not started", "Geplant"]) expect(called(word)?.values, word).toBeUndefined(); });
  it("nor what lies ahead", () => expect(called("Reserve", (at) => at % 8 ? `2025-${two(1 + at % 9)}-${two(1 + at % 28)} 08:00` : `2026-${two(1 + at % 9)}-11 08:00`)?.values).toBeUndefined());
});

describe("round LM-C286: columns whose values come with a step on the way", () => {
  const NAMES = ["Asked", "Approved", "Shipped", "Returned", "Declined"];
  it("say nothing of the cases that are not there yet", () => {
    const luck = dice(41), cases: Made[] = [];
    for (let id = 0; id < 3000; id++) {
      const start = START + luck() * 340 * DAY, approved = start + wait(12, luck) * DAY, shipped = approved + wait(55, luck) * DAY, no = luck() < 0.1;
      cases.push({ steps: no ? [["Asked", start], ["Declined", approved]] : [["Asked", start], ["Approved", approved], ["Shipped", shipped], ["Returned", shipped + wait(40, luck) * DAY]], more: { Department: pick(["Prints", "Paintings", "Maps"], luck), Courier: no ? "" : pick(["Van", "Air", "Post"], luck) } });
    }
    const end = Date.UTC(2025, 11, 14), traces = cases.flatMap(({ steps, more }, id) => { const own = steps.filter(([, at]) => at <= end).map(([name, at]) => ({ step: NAMES.indexOf(name), at, more: { Department: more.Department, ...(name === "Shipped" ? { Courier: more.Courier } : {}) } })); return own.length ? [trace(id, own)] : []; });
    const lines = report(NAMES, traces).join("\n");
    expect(lines).toMatch(/Asked|Shipped/); expect(lines).not.toMatch(/without Courier|no Courier/);
  });
  it("are no gap somebody left", () => {
    const luck = dice(42), made = (given: (no: boolean) => boolean) => {
      const traces = Array.from({ length: 900 }, (_, id) => { const no = luck() < 0.3, start = START + id * HOUR, more = given(no) ? { "Lead days": String(1 + Math.floor(20 * luck())) } : {} as Record<string, string>; return trace(id, no ? [{ step: 0, at: start }, { step: 4, at: start + DAY }] : [{ step: 0, at: start }, { step: 1, at: start + DAY }, { step: 2, at: start + 2 * DAY }], more); });
      return [...wholly(caseGapSlices(traces))].filter(([, without]) => without).length;
    };
    expect(made((no) => !no)).toBe(0); expect(made(() => luck() < 0.7)).toBe(1);
  });
  it("nor of more that never get there", () => {
    const names = ["Received", "Measured", "Reported", "Rejected"], made = (moves: boolean) => {
      const luck = dice(43), traces: Trace[] = [];
      for (let id = 0; id < 6500; id++) {
        const start = START + luck() * 330 * DAY, client = pick(["Aqua", "City", "Farm", "Lake"], luck), late = start >= Date.UTC(2025, 9, 1), out = luck() < (!moves && client === "Aqua" && late ? 0.45 : 0.04), measured = start + wait(1, luck) * DAY;
        const device = moves && client === "Aqua" && late ? pick(["ICP-2", "ICP-2", "ICP-2", "ICP-3", "ICP-1"], luck) : pick(["ICP-1", "ICP-2", "ICP-3"], luck);
        traces.push(trace(id, out ? [{ step: 0, at: start }, { step: 3, at: start + HOUR }] : [{ step: 0, at: start }, { step: 1, at: measured, more: { Instrument: device } }, { step: 2, at: measured + wait(1, luck) * DAY }], { Client: client }));
      }
      return report(names, traces).filter((line) => /^Since Oct.*have Instrument/.test(line)).join("\n");
    };
    expect(made(false)).toBe(""); expect(made(true)).toMatch(/Client “Aqua” have Instrument “ICP/);
  });
});

describe("round LM-C286: a limit is told where it is", () => {
  it("and not further on, where less of it is left", () => {
    const NAMES = ["Quoted", "Booked", "Put off", "Moved", "Paid"], luck = dice(47), cases: Made[] = [];
    for (let id = 0; id < 3200; id++) {
      const start = START + luck() * 338 * DAY, days = 1 + Math.floor(60 * luck()), booked = start + wait(3, luck) * DAY, moved = booked + days * DAY;
      const steps: Made["steps"] = [["Quoted", start], ["Booked", booked]]; if (luck() < (days < 7 ? 0.3 : 0.06)) steps.push(["Put off", moved - DAY * luck()]);
      steps.push(["Moved", moved], ["Paid", moved + wait(9, luck) * DAY]); cases.push({ steps, more: { "Lead days": String(days), Van: pick(["A", "B"], luck) } });
    }
    const lines = report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 14))).filter((line) => /Lead days.*“Put off”/.test(line)).join("\n");
    expect(lines).toMatch(/Lead days(?: of)? under 7/); expect(lines).not.toMatch(/under (?:8|9|1\d)/);
  });
});

describe("round LM-C286: planned times", () => {
  const NAMES = ["Arrived", "Left", "Cancelled"];
  const visits = () => {
    const luck = dice(53), traces: Trace[] = [];
    for (let id = 0; id < 3000; id++) {
      const plan = START + Math.floor(luck() * 300) * DAY + (7 + Math.floor(12 * luck())) * HOUR, who = pick(["Doyle", "Ama", "Bea", "Cyn", "Dov"], luck), area = pick(["North", "South"], luck), due = plan + HOUR, off = luck() < 0.15;
      const came = plan + (luck() < (who === "Doyle" ? 0.9 : 0.12) ? 40 : 2) * HOUR / 60, more = { Area: area, "Planned start": iso(plan), "Planned end": iso(due) };
      traces.push(trace(id, off ? [{ step: 2, at: plan }] : [{ step: 0, at: came, who }, { step: 1, at: luck() < 0.25 ? due - HOUR / 6 : due + HOUR / 2, who }], more));
    }
    return report(NAMES, traces).join("\n");
  };
  it("name who comes late", () => expect(visits()).toMatch(/[Dd]one by Doyle that is (?:8|9)\d%/));
});

describe("round LM-C286: deadlines", () => {
  const NAMES = ["Lent", "Seen", "Returned", "Cancelled"];
  const made = (share: (country: string) => number, off = 0) => {
    const luck = dice(59), traces: Trace[] = [];
    for (let id = 0; id < 2400; id++) {
      const start = START + luck() * 200 * DAY, due = start + 60 * DAY, country = pick(["UK", "FR", "DE", "IT"], luck);
      traces.push(trace(id, luck() < off ? [{ step: 3, at: due }] : [{ step: 0, at: start }, { step: 1, at: start + 20 * DAY * luck() }, { step: 2, at: due + (luck() < share(country) ? 1 : -1) * (1 + 9 * luck()) * DAY }], { Country: country, "Due back": iso(due) }));
    }
    return report(NAMES, traces).filter((line) => /by their “?Due back/.test(line)).join("\n");
  };
  it("name who misses them seldom", () => expect(made((country) => country === "UK" ? 0.12 : 0.45)).toMatch(/With Country “UK” 1\d% are late, with the others 4\d%\./));
  it("nobody where all miss them alike", () => expect(made(() => 0.4)).not.toMatch(/are late, with the others/));
  it("leave out what was called off", () => expect(made(() => 0.7, 0.25)).toMatch(/(?:29|30|31|32)%/));
});

describe("round LM-C286: whose work is objected to", () => {
  const NAMES = ["Written", "Sent", "Objected", "Decided", "Paid"];
  it("though how the objection came in is a column", () => {
    const luck = dice(61), traces: Trace[] = [];
    for (let id = 0; id < 4000; id++) {
      const start = START + luck() * 300 * DAY, who = pick(["Peeters", "Ann", "Bob", "Cas", "Dirk"], luck), sent = start + wait(3, luck) * DAY, steps: Step[] = [{ step: 0, at: start, who }, { step: 1, at: sent }];
      if (luck() < (who === "Peeters" ? 0.27 : 0.09)) { const at = sent + wait(8, luck) * DAY; steps.push({ step: 2, at, more: { Channel: pick(["Letter", "Web", "Desk"], luck) } }, { step: 3, at: at + wait(20, luck) * DAY }); } else steps.push({ step: 4, at: sent + wait(12, luck) * DAY });
      traces.push(trace(id, steps, { Zone: pick(["1", "2", "3"], luck) }));
    }
    expect(report(NAMES, traces).join("\n")).toMatch(/After “Written” by Peeters \(2\d% of the times\), “(?:Objected|Decided)” comes later more often/);
  });
});

describe("round LM-C286: one longer wait", () => {
  it("is not told again of the cases through either end", () => {
    const NAMES = ["Fined", "Objected", "Upheld", "Refused", "Paid"], luck = dice(67), cases: Made[] = [];
    for (let id = 0; id < 6000; id++) {
      const start = START + luck() * 340 * DAY, steps: Made["steps"] = [["Fined", start]];
      if (luck() < 0.3) { const at = start + wait(10, luck) * DAY; steps.push(["Objected", at], [luck() < 0.4 ? "Upheld" : "Refused", at + wait(at >= Date.UTC(2025, 7, 1) ? 43 : 21, luck) * DAY]); } else steps.push(["Paid", start + wait(14, luck) * DAY]);
      cases.push({ steps, more: { Zone: pick(["1", "2", "3"], luck) } });
    }
    const lines = report(NAMES, until(NAMES, cases, Date.UTC(2025, 11, 20))).filter((line) => /^Since (?:Jul|Aug|Sep)/.test(line));
    expect(lines.join("\n")).toMatch(/between “Objected” and “(?:Refused|Upheld)”/); expect(lines.filter((line) => /cases going through “(?:Upheld|Refused)”/.test(line)).join("\n")).toBe("");
  });
});

describe("round LM-C286: who is named by luck", () => {
  it("needs more than one question does", () => { expect(outcomeErrors(100, 0.06)).toBeGreaterThan(errorsAmong(100) + 0.3); expect(outcomeErrors(100, -0.2)).toBe(errorsAmong(100)); expect(outcomeErrors(0, 0.2)).toBe(3); });
  it("is nobody, where all end alike", () => {
    const NAMES = ["Noted", "Called", "Excused"], told: string[] = [];
    for (let seed = 0; seed < 6; seed++) {
      const luck = dice(9001 + 13 * seed), cases: Made[] = [];
      for (let id = 0; id < 2500; id++) { const start = START + luck() * 300 * DAY, called = start + wait(1.5, luck) * DAY; cases.push({ steps: [["Noted", start], ["Called", called], ["Excused", called + wait(9, luck) * DAY]], more: { Clerk: pick(["Ada", "Ben", "Cem", "Dea", "Eli"], luck), Level: pick(["6e", "5e", "4e", "3e"], luck), Outcome: pick(["Fine", "Fine", "Fine", "Bad", "Late"], luck) } }); }
      told.push(...report(NAMES, until(NAMES, cases, Date.UTC(2026, 5, 1))).filter((line) => /of the cases with .*Outcome/.test(line)));
    }
    expect(told).toEqual([]);
  });
});
