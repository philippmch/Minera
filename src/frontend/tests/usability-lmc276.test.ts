// Round LM-C276: deadlines named "Exchange by", prices that follow the time, the same hours told once, and courses of treatments of which some are missed.
import { describe, expect, it } from "vitest";
import { deadlineName, restatesSpan } from "../src/attribute-breakdown";
import { endGrouping } from "../src/case-groups";
import { plannedColumnName } from "../src/csv-column-guess";
import { lastedSlices } from "../src/how-long-open";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { logCasesSlices } from "../src/over-time";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { windowWords } from "../src/week-times";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString(), day = (time: number) => iso(time).slice(0, 10);

interface Step { step: number; at: number; who?: string }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, who }) => ({ activity: step, resource: who ?? null, timestamp: iso(at), attributes })) }) as unknown as Trace;

/** What is found out about a log. */
function foundIn(names: readonly string[], traces: readonly Trace[]) {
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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count) } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];

describe("round LM-C276: columns named by what is to be done until then", () => {
  it("are deadlines, and those of who did it are not", () => {
    for (const name of ["Exchange by", "Install by", "vacate_by", "Renew by date", "CollectBy"]) expect([name, deadlineName(name), plannedColumnName(name.replace("CollectBy", "Collect by"))]).toEqual([name, true, true]);
    for (const name of ["Approved by", "Sent by", "Written by", "Done by", "Paid by", "Taken by", "Sold by", "Reported by", "Group by", "Standby"]) expect([name, deadlineName(name), plannedColumnName(name)]).toEqual([name, false, false]);
  });
  it("say how many cases come in time", () => {
    const draw = dice(5), traces = Array.from({ length: 600 }, (_, id) => { const at = START + 200 * DAY * draw(); return trace(id, [{ step: 0, at }, { step: 1, at: at + DAY * (10 + 30 * draw()) }], { Region: ["North", "South"][id % 2], "Exchange by": day(at + 32 * DAY) }); });
    expect(linesOf(reportSections(foundIn(["Ordered", "Meter exchanged"], traces))).join("\n")).toMatch(/\d\d% of the cases get to “Meter exchanged” by their “Exchange by”/);
  });
});

describe("round LM-C276: a price that follows the time", () => {
  /** What a car park takes for so many hours. */
  const price = (hours: number) => hours < 2.5 ? 3 : hours < 6 ? 8 : hours < 9 ? 12 : hours < 14 ? 16 : 20;
  const stays = Array.from({ length: 800 }, ((draw) => () => 0.2 - 3 * Math.log(1 - draw()))(dice(7)));
  it("is what the time costs, not why it is long", () => {
    const asked = (name: "price" | "number") => restatesSpan(stays.length, (at) => String(price(stays[at])), (at) => stays[at] * 3600, 1, false, name === "price");
    expect(asked("price")).toBe(true);
    expect(asked("number")).toBe(false);
    const traces = stays.map((hours, id) => trace(id, [{ step: 0, at: START + 3 * id * HOUR }, { step: 1, at: START + 3 * id * HOUR + hours * HOUR }], { Amount: price(hours).toFixed(2), Entry: ["North", "South", "West"][id % 3] }));
    expect(linesOf(reportSections(foundIn(["Entered", "Left"], traces))).filter((line) => /Amount of|with Amount/.test(line))).toEqual([]);
  });
  it("is still told where it does not follow the time", () => {
    const draw = dice(11), values = stays.map(() => String(Math.round(100 * draw())));
    expect(restatesSpan(stays.length, (at) => values[at], (at) => stays[at] * 3600, 1, false, true)).toBe(false);
  });
});

describe("round LM-C276: the same two things at hours moved by one or two", () => {
  const NEWS = ["Started", "Submitted", "Copy edit", "Published"];
  it("are told once", () => {
    const draw = dice(13), traces = Array.from({ length: 3000 }, (_, id) => {
      const hour = Math.floor(24 * draw()), at = START + Math.floor(280 * draw()) * DAY + (hour + draw()) * HOUR, regular = draw() < 0.8, edited = draw() < (regular && hour >= 8 && hour < 21 ? 0.99 : 0.3);
      return trace(id, [{ step: 0, at: at - HOUR * (1 + draw()) }, { step: 1, at }, ...(edited ? [{ step: 2, at: at + HOUR * (0.5 + draw()) }] : []), { step: 3, at: at + HOUR * (2 + draw()) }], { Priority: regular ? "Regular" : "Breaking" });
    });
    expect(linesOf(reportSections(foundIn(NEWS, traces))).filter((line) => /with Priority “Regular” and “(?:Started|Submitted)” between .* go through “Copy edit”/.test(line) && /^\S*(?:Over )?\d/.test(line)).length).toBeLessThanOrEqual(1);
    expect(linesOf(reportSections(foundIn(NEWS, traces))).filter((line) => /Priority “Regular” and “(?:Started|Submitted)” between/.test(line)).length).toBeGreaterThan(0);
  });
});

describe("round LM-C276: courses of treatments", () => {
  const CARE = ["Prescribed", "First visit", "Treatment", "Missed", "Invoiced", "Broken off"];
  /** 1,200 patients who come to six treatments on weekdays; one in ten is missed, on Mondays before ten `early` of them; whoever missed one breaks off `leaves` times as often. */
  const courses = ({ early = 0.1, leaves = 1 } = {}) => { const draw = dice(19); return Array.from({ length: 1200 }, (_, id) => {
    const weekday = (on: number) => { while (on % 7 > 4) on++; return on; }, at = (on: number) => START + on * DAY + (8 + Math.floor(10 * draw())) * HOUR;
    let on = weekday(Math.floor(250 * draw())), missed = false, gone = false;
    const steps: Step[] = [{ step: 0, at: at(on) }]; on = weekday(on + 4); steps.push({ step: 1, at: at(on) });
    for (let done = 0; done < 6 && !gone;) {
      on = weekday(on + 2 + Math.floor(6 * draw())); const time = at(on), monday = on % 7 === 0 && time % DAY < 10 * HOUR;
      if (draw() < (monday ? early : 0.1)) { steps.push({ step: 3, at: time }); missed = true; } else { steps.push({ step: 2, at: time }); done++; }
      gone = draw() < 0.04 * (missed ? leaves : 1);
    }
    steps.push({ step: gone ? 5 : 4, at: at(weekday(on + 6)) });
    return trace(id, steps);
  }); };
  const told = (traces: Trace[]) => linesOf(reportSections(foundIn(CARE, traces)));
  it("say when more of them are missed, and once", () => {
    const lines = told(courses({ early: 0.4 })).filter((line) => /“Missed” (?:comes|comes next)|comes instead/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^“Missed” comes instead of “Treatment” [34]\d% of the times on a Monday before (?:9|10|11):00, \d+% at other times\.$/);
  });
  it("say nothing of when where they are missed alike", () => {
    expect(told(courses()).filter((line) => /comes instead/.test(line))).toEqual([]);
  });
  const ends = (traces: Trace[]) => { const { table, running } = wholly(logCasesSlices(traces, CARE)); return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [{ id: "step", label: "The steps they take", column: false, groups: [] }], UTC_CLOCK, calendarSeconds)), CARE).map((line) => plainText(line)).filter((line) => line.includes("“Missed”")); };
  it("do not end well for having missed one", () => {
    expect(ends(courses())).toEqual([]);
  });
  it("are told where whoever missed one does break off", () => {
    expect(ends(courses({ leaves: 4 })).join("\n")).toMatch(/of the cases (?:going through|doing) “Missed”/);
  });
  it("are held against each other at each time", () => {
    // Everyone breaks off by chance alone; those who stay on have had more time to miss one.
    const { table, running } = wholly(logCasesSlices(courses(), CARE)), missed = (index: number) => { for (let at = table.offsets[index]; at < table.offsets[index + 1]; at++) if (table.steps[at] === 3) return 1; return 0; };
    const last = Int16Array.from(running, (_, index) => table.steps[table.offsets[index + 1] - 1]), share = (side: number) => { let all = 0, over = 0; last.forEach((step, index) => { if (missed(index) === side) { all++; if (step === 4) over++; } }); return over / all; };
    const gap = share(1) - share(0), left = wholly(lastedSlices(table, 3, false, missed))!;
    expect(gap).toBeGreaterThan(0.04);
    expect(left(last, 4, gap)).toBeLessThan(0.6);
    expect(wholly(lastedSlices(table, 1, false, () => 1))).toBeNull();
  });
});

describe("round LM-C276: a day until an hour", () => {
  it("is said in words", () => {
    expect(windowWords({ unit: "day", from: 0, length: 1, before: 10 })).toBe("on a Monday before 10:00");
    expect(windowWords({ unit: "day", from: 4, length: 1, after: 13 })).toBe("on a Friday after 13:00");
  });
});
