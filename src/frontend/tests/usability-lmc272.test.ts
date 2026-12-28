// Round LM-C272: two columns that only name a kind of case, steps that change places in cases that still run, days that steps are to be done by,
// what several people do side by side, whom cases wait for at some hours only, and a time sheet's report without a process.
import { describe, expect, it } from "vitest";
import { fileWithSpellsTogether, goesOnWith, workedSpellSlices } from "../src/csv-worked-spells";
import { stepsReadTogether } from "../src/csv-step-marks";
import { plainText } from "../src/log-parts";
import { reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, MINUTE = HOUR / 60, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; from?: number; who?: string; more?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: [...steps].sort((a, b) => a.at - b.at).map(({ step, at, from, who, more }) => ({
  activity: step, resource: who ?? null, timestamp: iso(at), attributes: { ...attributes, ...more, ...(from === undefined ? {} : { start_timestamp: iso(from) }) },
})) }) as unknown as Trace;

/** The report's sections of a log. */
function sectionsOf(names: readonly string[], traces: readonly Trace[]): ReportSection[] {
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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } } as unknown as MineraExport;
  const found = wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
  return reportSections(found);
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(sectionsOf(names, traces));

describe("round LM-C272: two columns that say of which kind a case is", () => {
  it("does not tell of a floor and its rooms what is so of all suites", () => {
    const draw = dice(7), names = ["Checked out", "Cleaning", "Released"], traces = Array.from({ length: 4000 }, (_, id) => {
      const floor = 1 + Math.floor(5 * draw()), door = 1 + Math.floor(10 * draw()), suite = door === 1 || door === 10, out = START + Math.floor(id / 20) * DAY + (10 + 3 * draw()) * HOUR, begun = out + 30 * MINUTE, done = begun + (suite ? 55 : 28) * (0.8 + 0.4 * draw()) * MINUTE;
      return trace(id, [{ step: 0, at: out, from: out }, { step: 1, at: done, from: begun }, { step: 2, at: done + 5 * MINUTE, from: done + 5 * MINUTE }], { Floor: String(floor), Room: `${floor}${String(door).padStart(2, "0")}`, "Room type": suite ? "Suite" : draw() < 0.5 ? "King" : "Twin" });
    });
    const lines = report(names, traces);
    expect(lines.some((line) => /Floor .* and Room|Room .* and Floor/.test(line))).toBe(false);
    expect(lines.join("\n")).toMatch(/Room type “Suite”.*“Cleaning” typically takes/);
  });
});

describe("round LM-C272: steps that change places", () => {
  const names = ["Requested", "Condition report", "Shipped", "Returned"];
  /** Loans of half a year: `turned` of those from August on are shipped before they are looked at. */
  const loans = (before: number, turned: number) => { const draw = dice(17), end = Date.UTC(2025, 11, 20); return Array.from({ length: 2400 }, (_, id) => {
    const start = START + 340 * draw() * DAY, swap = draw() < (start >= Date.UTC(2025, 7, 1) ? turned : before), first = start + (5 + 5 * draw()) * DAY, second = first + (2 + 4 * draw()) * DAY, back = second + (150 + 60 * draw()) * DAY;
    return trace(id, [{ step: 0, at: start }, { step: swap ? 2 : 1, at: first }, { step: swap ? 1 : 2, at: second }, { step: 3, at: back }].filter(({ at }) => at < end), { Department: draw() < 0.5 ? "Paintings" : "Prints" });
  }).filter(({ events }) => events.length); };
  it("tells since when a third of the cases do, though most of them still run", () => {
    expect(report(names, loans(0.03, 0.35)).find((line) => line.includes("comes before"))).toMatch(/^Since Aug 2025 “Shipped” comes before “Condition report” in 3\d% of the cases with both steps, in \d% before\.$/);
  });
  it("says nothing where neither order was ever the usual one", () => {
    expect(report(names, loans(0.35, 0.55)).filter((line) => line.includes("comes before"))).toEqual([]);
    expect(report(names, loans(0.05, 0.05)).filter((line) => line.includes("comes before"))).toEqual([]);
  });
});

describe("round LM-C272: the day something is to be done by", () => {
  const names = ["Shipped", "Returned", "Closed"];
  /** Loans that end on a day; `late`: how likely a borrower's come back after it. Closed is a few days later, as near to that day. */
  const loans = (late: (who: string, month: number) => number, column = "Loan end", longest = 12) => { const draw = dice(23); return Array.from({ length: 2000 }, (_, id) => {
    const start = START + Math.floor(300 * draw()) * DAY + 10 * HOUR, who = ["Basel", "Tate", "Prado", "Louvre"][Math.floor(4 * draw())], day = Math.floor((start + 30 * DAY) / DAY) * DAY, off = draw() < late(who, new Date(start).getUTCMonth()) ? 3 + (longest - 3) * draw() : -(1 + 3 * draw()), back = day + off * DAY;
    return trace(id, [{ step: 0, at: start }, { step: 1, at: back }, { step: 2, at: back + (0.5 + 5 * draw()) * DAY }], { Borrower: who, [column]: iso(day).slice(0, 10) });
  }); };
  it("holds the step to it that keeps to it best, and names whose come late", () => {
    const line = report(names, loans((who) => who === "Basel" ? 0.4 : 0.05)).find((text) => text.includes("“Loan end”"));
    expect(line).toMatch(/^“Returned” comes after “Loan end” in 1\d% of the cases, typically [\d.]+ days before it\. With Borrower “Basel” that is \d\d%, with the others \d%\.$/);
  });
  it("tells since when another value comes late than the one that always has", () => {
    const line = report(names, loans((who, month) => who === "Basel" ? 0.6 : who === "Tate" && month >= 6 ? 0.5 : 0.05)).find((text) => text.includes("“Loan end”"));
    expect(line).toMatch(/With Borrower “Basel” that is .* Since Jul 2025 it is \d\d% with Borrower “Tate”, \d% before\.$/);
  });
  it("does not take loans for better kept because the late ones are not back yet", () => {
    const end = Date.UTC(2025, 9, 20), rest = (traces: readonly Trace[]) => traces.map((one) => ({ ...one, events: one.events.filter(({ timestamp }) => Date.parse(timestamp!) < end) })).filter(({ events }) => events.length);
    const line = report(names, rest(loans(() => 0.25, "Loan end", 100))).find((text) => text.includes("“Loan end”"));
    expect(line).toMatch(/^“Returned” comes after “Loan end” in [12]\d% of the cases/);
    expect(line).not.toContain("Since");
  });
  it("leaves out a day hardly anybody keeps to, and a date that is no end", () => {
    expect(report(names, loans(() => 0.7)).filter((text) => text.includes("“Loan end”"))).toEqual([]);
    expect(report(names, loans(() => 0.2, "Catalogue date")).filter((text) => text.includes("comes after “Catalogue date”"))).toEqual([]);
  });
});

describe("round LM-C272: several people at one step at once", () => {
  const spell = (step: string, who: string, start: number, end: number) => ({ step, who, start: start * HOUR, end: end * HOUR }), both = new Set(["Clean"]);
  it("takes them for one step only where they were there together", () => {
    const pair = [spell("Clean", "Ida", 7, 9), spell("Clean", "Bo", 7.1, 9.1)];
    expect([...goesOnWith(pair)]).toEqual([0, 1]);
    expect([...goesOnWith(pair, undefined, both, true)]).toEqual([0, 0]);
    expect([...goesOnWith([pair[0], spell("Clean", "Bo", 8.9, 11)], undefined, both, true)]).toEqual([0, 1]);
    expect([...goesOnWith([pair[0], spell("Clean", "Ida", 7.1, 9.1)], undefined, both, true)]).toEqual([0, 1]);
    // The spells of one person stay as they are where only what is done together was asked for.
    expect([...goesOnWith([pair[0], spell("Clean", "Ida", 9.5, 11)], undefined, both, true)]).toEqual([0, 1]);
  });

  /** Rooms cleaned by one or, the suites, by two; `apart`: the second comes when the first has gone. */
  const rooms = (apart: boolean) => Array.from({ length: 600 }, (_, id) => {
    const out = START + id * 5 * HOUR, suite = id % 6 === 0, second = apart ? 60 * MINUTE : 2 * MINUTE;
    return trace(id, [{ step: 0, at: out, from: out, who: "Desk" }, { step: 1, from: out + 20 * MINUTE, at: out + 70 * MINUTE, who: `P${id % 5}` }, ...(suite ? [{ step: 1, from: out + 20 * MINUTE + second, at: out + 70 * MINUTE + second, who: `P${(id + 1) % 5}` }] : []), { step: 2, from: out + 150 * MINUTE, at: out + 150 * MINUTE, who: "Desk" }]);
  });
  it("offers to read them as one, not where one comes after the other", () => {
    expect(wholly(workedSpellSlices(rooms(false)))).toEqual({ again: 0, handed: 0, beside: 100, rows: 1900, begun: "start_timestamp" });
    expect(wholly(workedSpellSlices(rooms(true)))).toMatchObject({ beside: 0 });
  });
  it("writes the step once, from its first start to its last end, by whoever did most, with the others beside", async () => {
    const lines = ["Task,Step,From,To,Who,Hours"], at = (id: number, minute: number) => iso(START + id * DAY + minute * MINUTE).slice(0, 16).replace("T", " ");
    for (let id = 0; id < 25; id++) lines.push(`T${id},Clean,${at(id, 480)},${at(id, 540)},Ida,1`, `T${id},Clean,${at(id, 470)},${at(id, 545)},Bo,1.25`, `T${id},Check,${at(id, 560)},${at(id, 565)},Cem,0.1`, `T${id},Check,${at(id, 570)},${at(id, 575)},Cem,0.1`);
    const apart = new File([`${lines.join("\n")}\n`], "rooms.csv"), written = await fileWithSpellsTogether(apart, ",", { caseColumn: "Task", activityColumn: "Step", timestampColumn: "To", resourceColumn: "Who" }, "From", apart, true);
    const [header, first, ...more] = (await written.text()).trim().split("\n");
    expect(header).toBe("Task,Step,From,To,Who,Hours,Who (also)");
    expect(first).toBe(`T0,Clean,${at(0, 470)},${at(0, 545)},Bo,2.25,Ida`);
    expect(more).toHaveLength(74);
    expect(stepsReadTogether(written)).toMatchObject({ apart, back: "Read each row" });
  });
});

describe("round LM-C272: a wait that is long for some at some hours", () => {
  /** Tickets at any hour: critical ones are taken up in half an hour, at night after `night` hours; the others after three. */
  const tickets = (night: number) => { const draw = dice(41); return Array.from({ length: 6000 }, (_, id) => {
    const opened = START + 300 * draw() * DAY, hour = new Date(opened).getUTCHours(), critical = draw() < 0.12, wait = (critical ? hour >= 22 || hour < 6 ? night : 0.4 : 3) * (0.6 + 0.8 * draw()), taken = opened + wait * HOUR;
    return trace(id, [{ step: 0, at: opened }, { step: 1, at: taken }, { step: 2, at: taken + (1 + draw()) * HOUR }], { Priority: critical ? "Critical" : draw() < 0.5 ? "Medium" : "Low" });
  }); };
  it("is told of those who otherwise wait least of all", () => {
    const about = (night: number) => report(["Opened", "Taken up", "Solved"], tickets(night)).filter((line) => line.includes("with Priority “Critical” where “Opened”"));
    expect(about(5)[0]).toMatch(/^From “Opened” to “Taken up” it typically takes [45](\.\d)? hours with Priority “Critical” where “Opened” is between 22:00 and 6:00, 2\d minutes at other times/);
    expect(about(0.4)).toEqual([]);
  });
});

describe("round LM-C272: the report of a time sheet", () => {
  const names = ["Design", "Call", "Testing", "Review"], projects = ["ERP", "Shop", "App", "Intranet", "Audit"];
  it("starts without what is of a process, which can be asked for", () => {
    const draw = dice(11), entries = projects.map((): Step[] => []);
    for (let day = 0; day < 300; day++) if (day % 7 < 5) for (const who of ["Mia", "Ben", "Zoe"]) for (let own = 0; own < 2; own++) entries[Math.floor(5 * draw())].push({ step: Math.floor(4 * draw()), at: START + day * DAY, who, more: { Hours: String((1 + Math.floor(12 * draw())) / 4) } });
    const sections = sectionsOf(names, entries.map((own, id) => trace(id, own))), asked = sections.filter((section) => section.asked).map(({ id }) => id);
    expect(asked).toContain("waits");
    for (const id of ["summary", "work", "resources"]) expect(asked).not.toContain(id);
    const lines = linesOf(sections.filter(({ id }) => id === "summary"));
    expect(lines.some((line) => / hours by 3 people/.test(line))).toBe(true);
    expect(lines.filter((line) => /path|finish within|more than once|waits? longer/.test(line))).toEqual([]);
  });
  it("leaves the report of a process as it was", () => {
    const traces = Array.from({ length: 60 }, (_, id) => trace(id, [0, 1, 2].map((step) => ({ step, at: START + id * DAY + step * HOUR, who: "Mia" }))));
    expect(sectionsOf(names, traces).some((section) => section.asked)).toBe(false);
  });
});
