// Round LM-C300: what went ahead before it was approved, whose cases wait far longer now and then, and one thing said once.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, durationStandOuts, monthsOfStart } from "../src/attribute-breakdown";
import { endedOtherwiseSlices } from "../src/ended-otherwise";
import { plainText } from "../src/log-parts";
import { longTailSlices } from "../src/long-tails";
import { logCasesSlices } from "../src/over-time";
import { RUNNING } from "../src/case-target";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { withoutNextOfCases } from "../src/said-outcomes";
import { mainlyFrom } from "../src/share-changes";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (time: number) => new Date(time).toISOString();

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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ? [resource] : [])))].map((name) => ({ name, event_count: 100 })) } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

const short = (names: readonly string[], traces: readonly Trace[]) => inShort(foundIn(names, traces)).shown.map(({ text }) => plainText(text));
/** A case of steps, each so many days after the one before. */
const steps = (at: number, ...list: readonly (readonly [number, number])[]): Step[] => list.map(([step, days]) => ({ step, at: at += days * DAY }));

const EXPENSES = ["Created", "Approved by manager", "Approved for payment", "Payment sent", "Sent back"];
/** 1,200 expense reports; `early` of a hundred are paid first and approved a few days later, most of them of Marketing. */
const expenses = ({ early = 3, twice = false, back = 0, never = false } = {}) => {
  const next = dice(300);
  return Array.from({ length: 1200 }, (_, id) => {
    const at = START + id * 6 * HOUR, ahead = id % 100 < early, wait = () => 0.5 + 2 * next(), department = ahead && id % 4 ? "Marketing" : ["Sales", "Finance", "Marketing", "IT", "Legal"][Math.floor(next() * 5)];
    const list = ahead ? never ? steps(at, [0, 0], [3, wait()]) : steps(at, [0, 0], ...(twice ? [[2, wait()] as const] : []), [3, wait()], [1, 2 * wait()])
      : next() < back ? steps(at, [0, 0], [4, wait()], [1, wait()], [2, wait()], [3, wait()]) : steps(at, [0, 0], [1, wait()], [2, wait()], [3, wait()]);
    return trace(id, list, { Department: department });
  });
};

describe("round LM-C300: what went ahead before it was approved", () => {
  const early = (traces: readonly Trace[], names = EXPENSES) => report(names, traces).filter((line) => line.includes(" came before "));
  it("is told with whose it mostly is", () => {
    const [line, ...others] = early(expenses());
    expect(line).toMatch(/^In 36 of 1,200 cases \(3%\) “Payment sent” came before “Approved by manager”, 2\d of them with Department “Marketing”\.$/);
    expect(others).toEqual([]);
    expect(short(EXPENSES, expenses())).toContain(line);
  });
  it("is not told again as what those without the second approval go on to", () => {
    expect(report(EXPENSES, expenses()).filter((line) => line.includes("is left out before"))).toEqual([]);
  });
  it("is no exception where another approval came in time, or where more do so than now and then", () => {
    expect(early(expenses({ twice: true }))).toEqual([]);
    expect(early(expenses({ early: 30 })).filter((line) => line.startsWith("In "))).toEqual([]);
    expect(early(expenses({ early: 0 }))).toEqual([]);
  });
  it("is not what is sent back before it is approved", () => {
    expect(early(expenses({ early: 0, back: 0.05 }))).toEqual([]);
    // Nor where most are sent back by who pays, after the approval.
    const next = dice(4), returned = Array.from({ length: 900 }, (_, id) => trace(id, steps(START + id * 6 * HOUR, [0, 0], ...(id % 20 ? [[1, 1 + next()], [4, 1]] as const : [[4, 1 + next()], [1, 1]] as const), [2, next()], [3, 1])));
    expect(early(returned)).toEqual([]);
  });
  it("is work on a change as well, and an approval that is asked for is none", () => {
    expect(early(expenses(), ["Created", "Approval set", "Planned", "Work start", "Sent back"])[0]).toMatch(/“Work start” came before “Approval set”/);
    for (const asked of ["Approval requested", "Sent for approval", "To be approved", "Not yet approved"]) expect(early(expenses(), ["Created", asked, "Planned", "Work start", "Sent back"])).toEqual([]);
  });
});

const LETTINGS = ["Offer", "Contract signed", "Deposit paid", "Deposit protected", "Move in", "Fell through"];
/** 1,500 flats let, over a year: of a branch's cases some have their deposit lie for weeks. `slower`: they all take longer there; `lost`: the late ones fell through instead, `round`: and were let again. */
const lettings = ({ slower = 1, late = 0.25, lost = false, round = false, count = 1500 } = {}) => {
  const next = dice(77);
  return Array.from({ length: count }, (_, id) => {
    const at = START + id * 5 * HOUR, branch = ["Leith", "Morningside", "Stockbridge", "Newington"][Math.floor(next() * 4)], own = branch === "Leith", lies = own && next() < late;
    const protect = lies ? 34 + 20 * next() : (3 + 5 * next()) * (own ? slower : 1);
    const list = steps(at, [0, 0], [1, 2 + 4 * next()], [2, 1 + 3 * next()], ...(lies && lost ? [[5, 2] as const] : lies && round ? [[5, protect / 2] as const, [3, protect / 2] as const, [4, 1] as const] : [[3, protect] as const, [4, 1 + 4 * next()] as const]));
    return trace(id, list, { Branch: branch });
  });
};

describe("round LM-C300: whose cases wait far longer now and then", () => {
  const lying = (traces: readonly Trace[]) => report(LETTINGS, traces).filter((line) => line.includes(" take more than "));
  it("is told, though most of them wait no longer", () => {
    const [line, ...others] = lying(lettings());
    expect(line).toMatch(/^2\d% of the cases with Branch “Leith” take more than 30 days from “Deposit paid” to “Deposit protected”, none of the others\.$/);
    expect(others).toEqual([]);
    expect(short(LETTINGS, lettings())).toContain(line);
  });
  it("is not told of a few, of cases that all take longer, or of those that went another way", () => {
    expect(lying(lettings({ late: 0.08 }))).toEqual([]);
    expect(lying(lettings({ late: 0, slower: 5 }))).toEqual([]);
    expect(lying(lettings({ lost: true }))).toEqual([]);
    expect(lying(lettings({ round: true }))).toEqual([]);
  });
  it("counts those that are still waiting when the log ends", () => {
    const until = START + 300 * DAY, cut = lettings().map((own) => ({ ...own, events: own.events.filter(({ timestamp }) => Date.parse(timestamp!) <= until) })).filter(({ events }) => events.length) as Trace[];
    const { longTails = [] } = foundIn(LETTINGS, cut), waiting = (id: number) => cut[id].events.at(-1)!.activity as unknown as number === 2;
    expect(longTails).toHaveLength(1);
    expect([...longTails[0].ids].filter(waiting).length).toBeGreaterThan(5);
  });
  it("counts them only where nearly all go on to that step", () => {
    const tails = (apart: number) => {
      const next = dice(8), traces = Array.from({ length: 900 }, (_, id) => {
        const leith = id % 4 === 0, open = leith && id % 5 === 0;
        return trace(id, steps(START + id * HOUR, [0, 0], [1, 1], [2, 1], ...(open ? [] : next() < apart ? [[5, 1] as const] : [[3, 3 + 5 * next()] as const])), { Branch: leith ? "Leith" : "Newington" });
      });
      const { table } = wholly(logCasesSlices(traces, LETTINGS)), running = Uint8Array.from(traces, ({ events }) => events.length === 3 ? RUNNING : 0);
      return wholly(longTailSlices(traces, { table, running, end: START + 120 * DAY }, attributeBreakdowns(traces), (from, to) => (to - from) / 1000)).map(({ label, held }) => [label, held]);
    };
    expect(tails(0)).toEqual([["Branch “Leith”", 45]]);
    expect(tails(0.4)).toEqual([]);
  });
  it("is not told beside those that are held up there", () => {
    const found = foundIn(LETTINGS, lettings()), held = (step: number) => [{ step, label: "Branch “Leith”", value: "Leith", ids: Int32Array.of(1, 2, 3, 4, 5), typical: 40 * 86_400, usual: 5 * 86_400, held: 5, of: 6, others: 90, othersHeld: 0 }];
    const lines = (step: number) => linesOf(reportSections({ ...found, heldUp: held(step) } as never)).filter((line) => line.includes(" take more than "));
    expect([lines(1).length, lines(2).length]).toEqual([1, 0]);
  });
});

describe("round LM-C300: minutes to change planes", () => {
  it("are an amount with a limit", () => {
    const next = dice(12), names = ["Checked in", "Unloaded", "Arrived", "Mishandled"];
    const bags = Array.from({ length: 1600 }, (_, id) => {
      const minutes = [35, 45, 50, 60, 65, 70, 80, 95, 120, 150, 180, 240][Math.floor(next() * 12)], lost = next() < (minutes < 70 ? 0.3 : 0.05);
      return trace(id, steps(START + id * 5 * HOUR, [0, 0], [1, 0.3], [lost ? 3 : 2, 0.2 + 0.1 * next()]), { connection_min: String(minutes) });
    });
    expect(report(names, bags).find((line) => line.startsWith("connection_min") && line.includes("“Mishandled”"))).toMatch(/^connection_min under 70: 3\d% of the \d+ cases end with “Mishandled”, \d% of the \d+ others/);
  });
});

describe("round LM-C300: one thing said once", () => {
  it("does not take a value for a reason that is read where cases do a step once more", () => {
    // Bags that change planes are loaded twice, the second time at a hub or, for a third of them, where they began.
    const next = dice(5), names = ["Checked in", "Loaded", "Arrived"];
    const made = (slowHub: boolean) => Array.from({ length: 1500 }, (_, id) => {
      const hub = next() < 0.5 ? ["Paris", "Frankfurt", "Oslo"][Math.floor(next() * 3)] : null, at = START + id * 5 * HOUR, more = slowHub && hub === "Paris" ? 1.5 : 0;
      const plan = hub ? [[0, 0, "Oslo"], [1, 0.1, "Oslo"], [1, 0.4 + 0.1 * next(), hub], [2, 0.2 + more, "Rome"]] as const : [[0, 0, "Oslo"], [1, 0.1, "Oslo"], [2, 0.15 + 0.1 * next(), "Rome"]] as const;
      let time = at;
      return { case_id: `C${id}`, attributes: {}, events: plan.map(([activity, days, airport]) => ({ activity, resource: null, timestamp: iso(time += days * DAY), attributes: { airport } })) } as unknown as Trace;
    });
    const longer = (traces: Trace[]) => {
      const breakdowns = attributeBreakdowns(traces), took = traces.map(({ events }) => (Date.parse(events.at(-1)!.timestamp!) - Date.parse(events[0].timestamp!)) / 1000), found = durationStandOuts(traces, breakdowns, names);
      const left = wholly(endedOtherwiseSlices(found, breakdowns, () => logCasesSlices(traces, names), traces, (index) => took[index]));
      return [found, left].map((list) => list.filter(({ step }) => step === 1).map(({ value }) => value).sort());
    };
    const [found, left] = longer(made(false));
    expect(found.join()).toMatch(/Frankfurt.*Paris/);
    expect(left).toEqual([]);
    expect(longer(made(true))[1]).toEqual(["Paris"]);
  });
  it("does not say what comes next where an outcome after the step says it of the same value", () => {
    const item = { on: "Unloaded", next: true as const, key: "airport", label: "airport “CDG”", column: "", value: "Mishandled", cases: 100, held: 21, others: 1000, othersHeld: 100 }, names = ["Unloaded", "Mishandled", "Arrived"];
    const outcome = (label: string, step: number, after: number | null, twin?: number) => ({ label, step, ...(after === null ? {} : { after: { step: after } }), ...(twin === undefined ? {} : { twin }) }) as never;
    expect(withoutNextOfCases([item], [], names, [outcome("transfer “CDG”", 1, 0)])).toEqual([]);
    expect(withoutNextOfCases([item], [], names, [outcome("transfer “CDG”", 2, 0, 1)])).toEqual([]);
    for (const other of [outcome("transfer “AMS”", 1, 0), outcome("transfer “CDG”", 2, 0), outcome("transfer “CDG”", 1, 2), outcome("transfer “CDG”", 1, null), outcome("connection_min under 70", 1, 0)]) expect(withoutNextOfCases([item], [], names, [other])).toEqual([item]);
  });
  it("names the step more cases go through, not the waits of that step", () => {
    const origin = (of: number, kind = "through") => [{ of, deed: { kind, step: 4 } }] as never, waits = [{ gap: 6 }, { gap: 4 }], at = (...pairs: [number | null, number][]) => (reason: number) => ({ from: pairs[reason][0], to: pairs[reason][1] });
    const beside = at([5, 1], [4, 5]), elsewhere = at([5, 1], [0, 5]);
    expect(mainlyFrom("again", "wait", origin(0.45), waits, 10, beside)).toBe("again");
    expect(mainlyFrom("again", "wait", origin(0.45), waits, 10, at([5, 4], [0, 5]))).toBe("again");
    expect(mainlyFrom("again", "wait", origin(0.45), waits, 10, elsewhere)).toBe("wait");
    expect(mainlyFrom("again", "wait", origin(0.2), waits, 10, beside)).toBe("wait");
    expect(mainlyFrom("again", "wait", origin(0.45, "again"), waits, 10, beside)).toBe("wait");
    expect(mainlyFrom("", "wait", origin(0.45), waits, 10, beside)).toBe("wait");
  });
  it("gives no months as a reason that only follow when the cases started", () => {
    const next = dice(9), names = ["Collected", "Tested", "Issued"];
    const units = Array.from({ length: 1500 }, (_, id) => {
      const at = START + id * 5 * HOUR, took = (at > Date.UTC(2025, 6, 1) ? 14 : 8) + 4 * next();
      return trace(id, steps(at, [0, 0], [1, took / 4], [2, took * 0.75]), { "Expiry date": iso(at + 42 * DAY).slice(0, 10), "Donor since": iso(START - 3000 * DAY * next()).slice(0, 10) });
    });
    const breakdowns = attributeBreakdowns(units);
    expect(breakdowns.filter((entry) => monthsOfStart(units, entry)).map(({ key }) => key)).toEqual(["Expiry date"]);
    expect(durationStandOuts(units, breakdowns, names).some(({ key }) => key === "Expiry date")).toBe(true);
    const lines = report(names, units);
    expect(lines.filter((line) => line.startsWith("Expiry date"))).toEqual([]);
    expect(lines.some((line) => /^Since Jul 2025 cases take .* longer/.test(line))).toBe(true);
  });
});
