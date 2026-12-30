// Round LM-C302: what comes more often while many cases still run, from which reading on a step goes otherwise, and lines that said one thing twice.
import { describe, expect, it } from "vitest";
import { plainText } from "../src/log-parts";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { endGrouping, type Grouping } from "../src/case-groups";
import { endBoardSentences, endBoardSlices } from "../src/how-they-end";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { calendarSeconds } from "../src/timing-overview";
import { wholly } from "../src/slices";
import { guessCsvRoles } from "../src/csv-column-guess";
import { stepMark } from "../src/csv-step-marks";
import type { Trace } from "../src/types";
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 2);
const iso = (time: number) => new Date(time).toISOString();

interface Step { step: number; at: number; own?: Record<string, string> }
const trace = (id: number, steps: readonly Step[], attributes: Record<string, string> = {}) => ({ case_id: `C${id}`, attributes: {}, events: steps.map(({ step, at, own }) => ({ activity: step, resource: null, timestamp: iso(at), attributes: { ...attributes, ...own } })) }) as unknown as Trace;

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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } };
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : block.kind === "text" ? [plainText(block.text)] : [])))];
/** All lines the report has of a log, each once. */
const report = (names: readonly string[], traces: readonly Trace[]) => linesOf(reportSections(foundIn(names, traces)));

const FINDINGS = ["Detected", "Assigned", "Exception granted", "Remediated", "Verified", "Escalated"];
/**
 * 2,400 weaknesses found until the middle of December, put right after `days`; from August on `since` of them (`only`: of those of medium severity) are
 * let pass within ten days, 5% before, and `escalated` of them are escalated at once, 10% before. What is later is not known yet.
 */
const weaknesses = ({ since = 0.25, days = 70, before = 0.05, only = false, escalated = 0 } = {}) => {
  const next = dice(302), last = START + 345 * DAY, august = Date.UTC(2025, 7, 1);
  return Array.from({ length: 2400 }, (_, id) => {
    const at = START + id * 345 / 2400 * DAY, Severity = ["High", "Medium"][Math.floor(next() * 2)], passed = next() < (at >= august && (!only || Severity === "Medium") ? since : before), assigned = at + (1 + next()) * DAY, fixed = assigned + days * (0.5 + next()) * DAY, up = escalated > 0 && next() < (at >= august ? escalated : 0.1);
    return trace(id, [{ step: 0, at }, ...(up ? [{ step: 5, at: at + 6 * HOUR }] : []), { step: 1, at: assigned }, ...(passed ? [{ step: 2, at: assigned + (4 + 4 * next()) * DAY }] : [{ step: 3, at: fixed }, { step: 4, at: fixed + 2 * DAY }])].filter((step) => step.at < last), { Severity });
  });
};

describe("round LM-C302: what comes more often while many cases still run", () => {
  const changes = (traces: readonly Trace[]) => report(FINDINGS, traces).filter((line) => line.startsWith("Since "));
  it("is told as the least it is", () => {
    const lines = changes(weaknesses());
    expect(lines).toEqual([expect.stringMatching(/^Since Aug 2025 at least \d+% of the cases go through “Exception granted”, \d% before\.$/u)]);
    // Those still open are among all cases: of the ones already settled it is more.
    const late = weaknesses().filter(({ events }) => Date.parse(events[0].timestamp!) >= Date.UTC(2025, 7, 1)), passed = late.filter(({ events }) => events.some(({ activity }) => (activity as unknown as number) === 2)), settled = late.filter(({ events }) => events.length > 2);
    const share = Number(/at least (\d+)%/u.exec(lines[0])![1]);
    expect(share).toBeLessThanOrEqual(24);
    expect(share).toBeLessThan(100 * passed.length / settled.length - 1);
    expect(inShort(foundIn(FINDINGS, weaknesses())).shown.map(({ text }) => plainText(text))).toContain(lines[0]);
  });
  it("is told as it is once the cases are over", () => {
    expect(changes(weaknesses({ days: 6 })).filter((line) => line.includes("at least"))).toEqual([]);
    expect(changes(weaknesses({ days: 6 }))[0]).toMatch(/^Since Aug 2025 \d+% of the cases go through “Exception granted”/u);
  });
  it("comes after what is known for good", () => {
    expect(changes(weaknesses({ since: 0.5, escalated: 0.4 }))).toEqual([expect.stringMatching(/^Since Aug 2025 41% of the cases go through “Escalated”, 11% before\.$/u), expect.stringMatching(/^Since Aug 2025 at least \d+% of the cases go through “Exception granted”, 5% before\.$/u)]);
  });
  it("is told of the part it lies in, never that fewer do something they may yet do", () => {
    const lines = changes(weaknesses({ since: 0.5, only: true }));
    expect(lines[0]).toMatch(/^Since Aug 2025 at least \d+% of the cases with Severity “Medium” go through “Exception granted”, 5% before\.$/u);
    expect(changes(weaknesses({ only: true }))).toEqual([expect.stringMatching(/^Since Aug 2025 at least 1\d% of the cases go through “Exception granted”, 5% before\. That is among the cases with Severity “Medium” alone: 2\d% of them, 5% before\.$/u)]);
    expect(changes(weaknesses({ since: 0.02, before: 0.6, only: true })).filter((line) => /at least \d+% [^.]*“Exception granted”/u.test(line))).toEqual([]);
  });
  it("is nothing where it only comes as often, or where it comes less often as far as is known", () => {
    expect(changes(weaknesses({ since: 0.05 }))).toEqual([]);
    expect(changes(weaknesses({ since: 0.02, before: 0.2 })).filter((line) => line.includes("at least"))).toEqual([]);
  });
});

const TURBINE = ["Reported", "Crane work", "Broken off", "Repaired", "Closed"];
/** 1,500 orders with the wind at each step: over `limit` the crane work is broken off in `off` of the cases, below more often by `slope` with each m/s over six. */
const orders = ({ limit = 12, off = 0.45, spread = 3, slope = 0 } = {}) => {
  const next = dice(44), wind = () => 3 + spread * (next() + next() + next()) * 1.5;
  return Array.from({ length: 1500 }, (_, id) => {
    const at = START + id * 5 * HOUR, read = () => ({ "Wind (m/s)": wind().toFixed(1) }), at2 = read(), speed = Number(at2["Wind (m/s)"]), broken = next() < (speed >= limit ? off : 0.03 + slope * Math.max(0, speed - 6));
    return trace(id, [{ step: 0, at, own: read() }, { step: 1, at: at + 20 * HOUR, own: at2 }, ...(broken ? [{ step: 2, at: at + 22 * HOUR, own: read() }, { step: 1, at: at + 60 * HOUR, own: { "Wind (m/s)": "5.0" } }] : []), { step: 3, at: at + 70 * HOUR, own: read() }, { step: 4, at: at + 80 * HOUR, own: read() }]);
  });
};

describe("round LM-C302: from which reading on a step goes otherwise", () => {
  const next = (traces: readonly Trace[]) => report(TURBINE, traces).filter((line) => line.startsWith("After “Crane work” with "));
  it("is the number itself, not the end of a range near it", () => {
    const [line, ...others] = next(orders());
    expect(line).toMatch(/^After “Crane work” with Wind \(m\/s\) of 12 or more, “Broken off” comes next in 4\d% of the times, after the others in [2-4]%\.$/u);
    expect(others).toEqual([]);
  });
  it("is the number below which it does, too", () => {
    const turned = orders().map((one) => ({ ...one, events: one.events.map((event) => ({ ...event, attributes: { "Wind (m/s)": (20 - Number(event.attributes!["Wind (m/s)"])).toFixed(1) } })) })) as Trace[];
    expect(next(turned)[0]).toMatch(/^After “Crane work” with Wind \(m\/s\) (?:under 8(?:\.\d)?|up to 8), “Broken off” comes next in 4\d% of the times/u);
  });
  it("is one number in place of two ranges beside each other", () => {
    expect(next(orders({ limit: 10, off: 0.2 }))).toEqual([expect.stringMatching(/^After “Crane work” with Wind \(m\/s\) of 10 or more, “Broken off” comes next in 2\d% of the times, after the others in 2%\.$/u)]);
  });
  it("is left as it was where another number says hardly more, or only of a few of them", () => {
    expect(next(orders({ limit: 8, off: 0.2, slope: 0.02 }))[0]).toMatch(/with Wind \(m\/s\) under 8, .* in 3% of the times/u);
    expect(next(orders({ limit: 14, slope: 0.02 }))[0]).toMatch(/with Wind \(m\/s\) under 8, .* in 4% of the times/u);
  });
  it("is nothing where the wind makes no difference", () => {
    expect(next(orders({ off: 0.03 }))).toEqual([]);
  });
});

const CHANGES = ["Requested", "Approved", "Done"];
describe("round LM-C302: a change told once", () => {
  /** Changes of three types; since July there are more emergencies, in place of the two others alike but for a few of Network's. */
  const changes = (network: number, seed = 9) => {
    const next = dice(seed), july = Date.UTC(2025, 6, 1);
    return Array.from({ length: 2400 }, (_, id) => {
      const at = START + id * 3.4 * HOUR, late = at >= july, group = ["Network", "Database", "Desktop"][Math.floor(next() * 3)], urgent = next() < (late ? 0.37 : 0.12), type = urgent ? "Emergency" : next() < (late && group === "Network" ? network : 0.5) ? "Normal" : "Standard";
      return trace(id, [{ step: 0, at }, { step: 1, at: at + DAY }, { step: 2, at: at + 3 * DAY }], { type, group });
    });
  };
  const since = (traces: readonly Trace[]) => report(CHANGES, traces).filter((line) => line.startsWith("Since "));
  it("is not told again of another value there are fewer of instead", () => {
    const lines = since(changes(0.4));
    expect(lines.some((line) => line.includes("type “Emergency” make up"))).toBe(true);
    expect(lines.filter((line) => line.includes("“Normal”"))).toEqual([]);
    // Of Network's changes fewer are normal ones than of the others', which is not sure by itself.
    expect(since(changes(0.35, 10))).toEqual([expect.stringMatching(/^Since Jul 2025 cases with type “Emergency” make up 37% of all, 11% before/u)]);
  });
  it("but is where that changed by itself as well", () => {
    expect(since(changes(0.05)).some((line) => line.includes("type “Normal”"))).toBe(true);
  });
});

describe("round LM-C302: cases still undecided", () => {
  const NAMES = ["Checked", "Delivered", "Rejected"], byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
  /** Pallets handed over within the hour or so; one in ten is rejected, after `hours`. */
  const undecided = (hours: number) => {
    const next = dice(31), table = wholly(logCasesSlices(Array.from({ length: 1500 }, (_, id) => {
      const at = START + id * 5 * HOUR, bad = next() < 0.12;
      return trace(id, [{ step: 0, at }, bad ? { step: 2, at: at + hours * (0.6 + 0.8 * next()) * HOUR } : { step: 1, at: at + (next() < 0.006 ? hours * 1.5 : 0.3 + 1.2 * next()) * HOUR }]);
    }), NAMES)).table, running = new Uint8Array(table.ids.length);
    return endBoardSentences(wholly(endBoardSlices(table, running, endGrouping(table, running)!, [byStep], UTC_CLOCK, calendarSeconds)), NAMES).map((line) => line.map((run) => typeof run === "string" ? run : run.b).join("")).filter((line) => line.includes("still undecided"));
  };
  it("are no news where one end only takes a little longer than the other", () => {
    expect(undecided(3)).toEqual([]);
  });
  it("are where the others wait on for days", () => {
    expect(undecided(90)).toHaveLength(1);
  });
});

describe("what a factory writes for the start and the end of a step", () => {
  it("is read as its start and its end, however it is spelt", () => {
    expect(["TrackIn", "TRACK_OUT", "Move In", "op-start", "LotEnd"].map(stepMark)).toEqual(["start", "complete", "start", "start", "complete"]);
    expect(["Track", "Trackin gauge", "In", "Out", "Check in"].map(stepMark)).toEqual([null, null, null, null, null]);
  });
  it("is no step of its own", () => {
    const steps = ["Wafer start", "Oxidation", "Lithography", "Etch", "Final test"], rows: string[][] = [];
    for (let lot = 0; lot < 30; lot++) steps.forEach((step, place) => ["TrackIn", "TrackOut"].forEach((mark, end) => {
      rows.push([`L25${1000 + lot}.1`, step, mark, `STK-0${1 + place}`, "25", iso(START + lot * DAY + (place * 5 + end * 2) * HOUR).slice(0, 19).replace(/-/g, "/").replace("T", " ")]);
    }));
    expect(guessCsvRoles(["LOT_ID", "STEP_NAME", "TXN_TYPE", "EQUIPMENT_ID", "WAFER_QTY", "TXN_TIME"], rows)).toMatchObject({ caseColumn: "LOT_ID", activityColumn: "STEP_NAME", lifecycleColumn: "TXN_TYPE", timestampColumn: "TXN_TIME" });
  });
});
