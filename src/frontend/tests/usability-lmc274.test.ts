// Round LM-C274: cases of one kind held up at a step as the log ends, steps that come on a few set days, and findings told twice.
import { describe, expect, it } from "vitest";
import { caseColumnSlices } from "../src/case-columns";
import { heldUpSentence, withoutHeldOutcomes } from "../src/held-up";
import { plainText } from "../src/log-parts";
import type { OutcomeStandOut } from "../src/outcomes";
import { inShort, reportSections, type ReportSection } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { setDaysSentence } from "../src/set-days";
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
  const data = { dataset: "log", activities: names.map((name, at) => ({ name, count: counts[at][0], start_count: counts[at][1], end_count: counts[at][2] })), edges: [...edges.values()], trace_count: traces.length, event_count: traces.reduce((all, { events }) => all + events.length, 0), variants: [...variants.values()].sort((a, b) => b.count - a.count), resources: { resources: [] } } as unknown as MineraExport;
  return wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
}
const linesOf = (sections: readonly ReportSection[]) => [...new Set(sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : [])))];

const days = (seconds: number) => `${(seconds / 86_400).toFixed(0)} days`;
const firstLines = (found: ReturnType<typeof foundIn>) => inShort(found).shown.map(({ text }) => plainText(text as never));

const ARREARS = ["Rent missed", "Notice requested", "Notice served", "Paid"];
/** Rent arrears of 300 days; East's notices wait from day `stuck` on (but for the part `some`), are `slow` times as long there always, or often end where they are requested. */
function arrears({ stuck = Infinity, slow = 1, ends = 0, some = 0 }: { stuck?: number; slow?: number; ends?: number; some?: number }): Trace[] {
  const draw = dice(41), end = START + 300 * DAY, traces: Trace[] = [];
  for (let id = 0; id < 900; id++) {
    const area = ["East", "North", "South", "West"][id % 4], east = area === "East", steps: Step[] = [];
    let at = START + 300 * draw() * DAY;
    for (const [step, wait] of [0, 10, 8, 20].entries()) {
      at += wait * (0.4 + 1.2 * draw()) * (east && step === 2 ? slow : 1) * DAY;
      if (at > end || east && step === 2 && (at > START + stuck * DAY && draw() >= some || draw() < ends)) break;
      steps.push({ step, at });
    }
    if (steps.length) traces.push(trace(id, steps, { Area: area }));
  }
  return traces;
}

describe("round LM-C274: cases held up at a step as the log ends", () => {
  it("tells whose they are, how long they have been there and what is usual, among the first lines", () => {
    const found = foundIn(ARREARS, arrears({ stuck: 230, some: 0.15 })), [held, ...rest] = found.heldUp!;
    expect(rest).toEqual([]);
    expect([held.step, held.label, held.value]).toEqual([1, "Area", "East"]);
    expect(held.held / held.of).toBeGreaterThan(0.7);
    expect(held.othersHeld).toBe(0);
    expect(plainText(heldUpSentence(held, ARREARS, days))).toMatch(/^\d+ cases with Area “East” are still at “Notice requested”, typically for \d+ days now: .* of those that came to it in that time, none of the others, which typically go on after 8 days\.$/);
    expect(firstLines(found)[0]).toContain("are still at “Notice requested”");
    // Not a second time as what fewer of them come to since then.
    expect([...firstLines(found), ...linesOf(reportSections(found))].filter((line) => /go on to “Notice served”|go through “Notice served”/.test(line))).toEqual([]);
  });
  it("is not told beside that nobody does the next step for them any more", () => {
    const lines = firstLines(foundIn(ARREARS, arrears({ stuck: 230 })));
    expect(lines[0]).toMatch(/^With Area “East”, “Notice served” has not been done since /);
    expect(lines.filter((line) => line.includes("are still at"))).toEqual([]);
  });
  it("tells nothing where all go on, where a kind always waits longer, and where its cases often end there", () => {
    expect(foundIn(ARREARS, arrears({})).heldUp).toEqual([]);
    expect(foundIn(ARREARS, arrears({ slow: 3 })).heldUp).toEqual([]);
    expect(foundIn(ARREARS, arrears({ ends: 0.4 })).heldUp).toEqual([]);
  });
  it("leaves out what comes of them less often for being held up alone", () => {
    const found = foundIn(ARREARS, arrears({ stuck: 230 })).heldUp!, many = found[0].ids.length;
    const outcome = (cases: number, held: number) => ({ key: "Area", label: "Area “East”", step: 2, cases, held, others: 300, othersHeld: 294 }) as unknown as OutcomeStandOut;
    expect(withoutHeldOutcomes([outcome(2 * many, many)], found)).toEqual([]);
    expect(withoutHeldOutcomes([outcome(6 * many, 2 * many)], found)).toHaveLength(1);
    expect(withoutHeldOutcomes([outcome(2 * many, many)], [])).toHaveLength(1);
  });
});

const SCHOOL = ["Applied", "Checked", "Place offered", "Accepted"];
/** Applications of `first` to `first + 45` days; the offers go out on set days, or `each` a time after the check. */
function applications(each: boolean): Trace[] {
  const draw = dice(17);
  return Array.from({ length: 800 }, (_, id) => {
    const applied = START + 45 * draw() * DAY, checked = applied + (1 + 4 * draw()) * DAY, offered = each ? checked + (5 + 30 * draw()) * DAY : checked < START + 40 * DAY ? START + 60 * DAY + 10 * HOUR : START + 100 * DAY + 10 * HOUR;
    return trace(id, [{ step: 0, at: applied }, { step: 1, at: checked }, { step: 2, at: offered }, { step: 3, at: offered + (1 + 5 * draw()) * DAY }], { School: `S${id % 3}` });
  });
}

describe("round LM-C274: steps that come on a few set days", () => {
  it("names the days and what the cases wait, and tells no falling times for it", () => {
    const found = foundIn(SCHOOL, applications(false)), [offers] = found.setDays!;
    expect([offers.step, offers.days.length]).toEqual([2, 2]);
    expect(plainText(setDaysSentence(offers, SCHOOL, days))).toMatch(/^“Place offered” comes on two days only, .*: cases typically wait \d+ days for it, the longer the earlier they come\.$/);
    const lines = [...firstLines(found), ...linesOf(reportSections(found))];
    expect(lines.some((line) => line.startsWith("“Place offered” comes on two days only"))).toBe(true);
    expect(lines.filter((line) => /^Since .* less/.test(line))).toEqual([]);
  });
  it("tells nothing of a step that comes whenever its turn is", () => {
    expect(foundIn(SCHOOL, applications(true)).setDays).toEqual([]);
  });
});

const CALLS = ["Call received", "Menu", "Queued", "Answered", "Transferred", "Call ended", "Abandoned"];
/** Calls; whoever chose “Other” for a bill is transferred and answered again, and at noon a third are given up. */
function calls(): Trace[] {
  const draw = dice(29);
  return Array.from({ length: 4000 }, (_, id) => {
    const day = START + (id % 150) * DAY, hour = 8 + 10 * draw(), menu = draw() < 0.25 ? "Other" : "Matching", topic = draw() < 0.4 ? "Billing" : "Orders", steps: Step[] = [], queue = { Queue: topic };
    let at = day + hour * HOUR;
    const put = (step: number, minutes: number, more?: Record<string, string>) => { at += minutes * (0.5 + draw()) * HOUR / 60; steps.push({ step, at, more }); };
    put(0, 0); put(1, 90); put(2, 1, queue);
    if (draw() < (hour >= 12 && hour < 14 ? 0.35 : 0.07)) put(6, 4, queue);
    else {
      put(3, 3, queue);
      if (draw() < (menu === "Other" && topic === "Billing" ? 0.6 : 0.05)) { put(4, 2, queue); put(3, 3, queue); }
      put(5, 5, queue);
    }
    return trace(id, steps, { Menu: menu, Topic: topic });
  });
}

describe("round LM-C274: findings told twice or that say nothing", () => {
  const lines = firstLines(foundIn(CALLS, calls()));
  it("tells a pair of values once, not again by the step it leads to", () => {
    expect(lines.filter((line) => /Menu “Other” and (Topic|Queue) “Billing”/.test(line))).toHaveLength(1);
    expect(lines.find((line) => /Menu “Other” and (Topic|Queue) “Billing”/.test(line))).toContain("“Transferred”");
  });
  it("tells at which hours cases end otherwise among the first lines", () => {
    expect(lines.some((line) => /of the cases that start between 1[12]:00 and 1[45]:00 end with “Abandoned”/.test(line))).toBe(true);
  });
  it("takes a column that is filled in on the way for no result, and one of the last row for one", () => {
    const late = (rows: (string | null)[]) => wholly(caseColumnSlices(Array.from({ length: 200 }, (_, id) => trace(id, rows.map((value, step) => ({ step, at: START + (id + step) * HOUR, ...(value === null ? {} : { more: { Queue: value + (id % 3) } }) })))))).get("event:Queue")?.late;
    expect(late([null, null, "Q", "Q", "Q", "Q"])).toBeUndefined();
    expect(late([null, null, null, null, "Q", "Q"])).toBe(true);
    expect(late([null, null, null, null, null, "Q"])).toBe(true);
  });
});
