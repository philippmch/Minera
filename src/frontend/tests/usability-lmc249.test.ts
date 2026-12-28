// Round LM-C249: what comes of the cases that leave a step out, whose cases a change of all cases comes from or spares, and
// two kinds of tables the column picker read wrongly.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { guessCsvRoles } from "../src/csv-column-guess";
import { handsNextSentence, handsNextSlices } from "../src/hands-next";
import { UTC_CLOCK } from "../src/log-clock";
import { changesInBrief, logChangeSlices, wholeChangeSentence } from "../src/log-changes";
import { casePeriodSlices, plainText } from "../src/log-parts";
import { logCasesSlices, periodOverviewSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { skippedStepSentence, skippedStepSlices, skippedStepTable } from "../src/skipped-steps";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

/** The same numbers on every run. */
function drawn(seed: number): () => number {
  return () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x80000000; };
}
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6);
const iso = (at: number) => new Date(at).toISOString();

const NAMES = ["Reported", "Repair done", "Test run", "Order closed", "Order reopened", "Checked by phone"], PEOPLE = ["Brandt", "Olsen", "Ruiz", "Weber"];
interface Repair { steps: number[]; who?: string; kind?: string }
/** 1,600 repairs, one every six hours, each as `repair` makes it. */
const repairs = (repair: (index: number, draw: () => number) => Repair): Trace[] => { const draw = drawn(249); return Array.from({ length: 1600 }, (_, index) => {
  const { steps, who = PEOPLE[index % 4], kind = "Pump" } = repair(index, draw);
  return { case_id: `R${index}`, attributes: {}, events: steps.map((activity, at) => ({ activity, timestamp: iso(START + index * 6 * HOUR + at * HOUR), resource: who, attributes: { Kind: kind } })) } as unknown as Trace;
}); };
/** With the test 5% are opened again, without it 30%. */
const ended = (tested: boolean, draw: () => number, reopened = tested ? 0.05 : 0.3) => [0, 1, ...(tested ? [2] : []), 3, ...(draw() < reopened ? [4] : [])];
const found = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, NAMES)); return wholly(skippedStepSlices(cases, wholly(casePeriodSlices(cases.table, UTC_CLOCK, calendarSeconds)))); };
const careless = () => repairs((index, draw) => ({ steps: ended(draw() >= (index % 4 ? 0.05 : 0.5), draw) }));

describe("round LM-C249: a step that is left out", () => {
  it("is told with what the cases without it go on to", () => {
    const told = found(careless()); expect(told).toHaveLength(1);
    expect(plainText(skippedStepSentence(told[0], NAMES))).toMatch(/^Where “Test run” is left out before “Order closed”, (?:2[5-9]|3[0-5])% of the cases go on to “Order reopened”, otherwise [3-7]%\. In 7\d% of the \d+ cases without it, “Order closed” is done by Brandt\.$/);
    expect(told[0].ids).toHaveLength(told[0].without.cases);
    expect(Array.from(skippedStepTable(told, NAMES).rows)[0].slice(0, 3)).toEqual(["Test run", "Order closed", "Order reopened"]);
  });
  it("is not where these are the cases of one kind, that come back with or without it", () => {
    expect(found(repairs((index, draw) => { const old = index % 3 === 0; return { steps: ended(draw() >= (old ? 0.7 : 0.05), draw, old ? 0.35 : 0.03), kind: old ? "Old pump" : "Pump" }; }))).toEqual([]);
  });
  it("is not where another step is done in its place", () => {
    const told = found(repairs((_, draw) => { const tested = draw() >= 0.2, steps = ended(tested, draw); return { steps: tested ? steps : [0, 1, 5, ...steps.slice(2)] }; }));
    // Round LM-C263: what is said is what the other step leads to.
    expect(told.map(({ step, then, extra }) => [NAMES[step], NAMES[then], extra])).toEqual([["Checked by phone", "Order reopened", true]]);
  });
  it("is not where it is done after the next step", () => {
    const told = found(repairs((_, draw) => { const tested = draw() >= 0.2; return { steps: tested ? ended(true, draw) : [0, 1, 3, 2, ...(draw() < 0.3 ? [4] : [])] }; }));
    // Round LM-C263: what is said is that those closed before their test are opened again.
    expect(told.map(({ step, to, then, extra }) => [NAMES[step], NAMES[to], NAMES[then], extra])).toEqual([["Order closed", "Test run", "Order reopened", true]]);
  });
  it("is told by who leaves it out, rather than that the next step comes sooner", () => {
    const { table } = wholly(logCasesSlices(careless(), NAMES)), people = table.people!.names;
    const told = wholly(handsNextSlices(table, new Uint8Array(table.ids.length), new Set())).map((item) => plainText(handsNextSentence(item, people, NAMES)));
    expect(told).toContainEqual(expect.stringMatching(/^“Test run” is left out more often after “Repair done” by Brandt \(\d+% of the times\) than after the others/i));
    expect(told.filter((text) => /“Order closed” comes next more often/.test(text))).toEqual([]);
  });
  it("stands in short, without the ends that only say the same", () => {
    const traces = careless(), variants = new Map<string, number>();
    for (const { events } of traces) { const key = events.map(({ activity }) => activity).join(); variants.set(key, (variants.get(key) ?? 0) + 1); }
    const data = { dataset: "repairs", activities: NAMES.map((name, id) => ({ name, count: traces.filter(({ events }) => events.some(({ activity }) => activity === id)).length, start_count: 0, end_count: 0 })), edges: [], trace_count: traces.length,
      event_count: traces.reduce((sum, { events }) => sum + events.length, 0), variants: [...variants].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ count, activities: key.split(",").map(Number) })) } as unknown as MineraExport;
    const lines = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map(({ text }) => plainText(text as never));
    expect(lines).toContainEqual(expect.stringContaining("is left out before “Order closed”"));
    expect(lines.filter((line) => /end with “Test run”/.test(line))).toEqual([]);
  });
});

describe("round LM-C249: whose cases a change comes from", () => {
  const STEPS = ["Asked", "Answered"], POSTS = ["Lagos", "Lima", "Oslo", "Pune"];
  /** Applications of ten months at four posts; from the seventh on each takes `later(post)` days longer. */
  const applications = (later: (post: string) => number) => { const draw = drawn(11); return Array.from({ length: 3000 }, (_, index) => {
    const at = START + index * 2.4 * HOUR, post = POSTS[index % 4], days = 10 + 6 * draw() + (index >= 1800 ? later(post) : 0);
    return { case_id: `A${index}`, attributes: {}, events: [0, 1].map((activity) => ({ activity, timestamp: iso(at + activity * days * DAY), resource: null, attributes: { Post: post } })) } as unknown as Trace;
  }); };
  const changed = (traces: Trace[]) => { const cases = wholly(logCasesSlices(traces, STEPS)), periods = wholly(periodOverviewSlices(cases, UTC_CLOCK, calendarSeconds));
    return { periods, changes: wholly(logChangeSlices(traces, cases, attributeBreakdowns(traces), UTC_CLOCK, calendarSeconds, [], [], null, periods)) }; };
  const said = ({ periods, changes }: ReturnType<typeof changed>) => plainText(wholeChangeSentence(periods, changes, STEPS, longDuration) ?? []);
  it("is told with the one value whose cases take as long as before", () => {
    const all = changed(applications((post) => post === "Oslo" ? 0 : 12));
    expect(all.changes.besides?.spared?.groups.map(({ name }) => name.short)).toEqual([expect.stringContaining("Oslo")]);
    expect(said(all)).toMatch(/Cases with post “Oslo” still take 1[23](?:\.\d)? days\./i);
  });
  it("says nothing of the kind where all take longer", () => {
    const all = changed(applications(() => 12)); expect(all.periods?.change).toBeTruthy();
    expect(all.changes.besides).toBeUndefined(); expect(said(all)).not.toContain("still take");
  });
  it("is told of the few cases that move the average of all, though that seems to begin sooner", () => {
    const draw = drawn(11), all = changed(Array.from({ length: 3000 }, (_, index) => {
      const at = START + index * 2.4 * HOUR, post = index % 12 ? POSTS[index % 2] : "Oslo", days = 10 + 40 * draw() + (index >= 1800 ? post === "Oslo" ? 30 : 0 : index >= 1200 ? 2.4 : 0);
      return { case_id: `A${index}`, attributes: {}, events: [0, 1].map((activity) => ({ activity, timestamp: iso(at + activity * days * DAY), resource: null, attributes: { Post: post } })) } as unknown as Trace;
    }));
    expect(all.changes.besides?.beyond?.group.name.short).toContain("Oslo");
    expect(changesInBrief(all.periods, all.changes, STEPS, longDuration).map(({ text }) => plainText(text))).toEqual([expect.stringMatching(/^Since Jul 2025 cases with Post “Oslo” take 30\.\d days longer/)]);
    expect(said(all)).toMatch(/^Since May 2025 cases take .*Without the cases with Post “Oslo”, what is left of that is no more than chance\.$/);
  });
  it("is told before anything else is known of the changes", () => {
    const { periods } = changed(applications(() => 12));
    expect(plainText(wholeChangeSentence(periods, null, STEPS, longDuration)!)).toContain("days");
  });
});

describe("round LM-C249: the columns of a table", () => {
  it("say that how busy somebody was is not what was done", () => {
    const rows = Array.from({ length: 60 }, (_, at) => [`2025-02-${10 + at % 15}`, "Acme", `${20000 + (at >> 2)}`, `Task ${at >> 2}`, PEOPLE[at % 3], `2025-02-${10 + at % 15} 09:${10 + at % 50}:00`, `${30 + at % 47}`]);
    expect(guessCsvRoles(["Date", "Client", "Task ID", "To-do", "Member", "Start", "Activity %"], rows).activityColumn).not.toBe("Activity %");
  });
  it("say who wrote each message, not who may read it", () => {
    const rows = Array.from({ length: 80 }, (_, at) => [`order-${at >> 2}`, `${800000 + at}`, at % 2 ? PEOPLE[at % 4] : `Customer ${at >> 2}`, at % 2 ? "Staff" : "Customer", at % 3 ? "Regular" : "Internal", iso(START + at * HOUR)]);
    expect(guessCsvRoles(["Conversation Slug", "Message ID", "Author", "Author Type", "Visibility", "Created At"], rows)).toMatchObject({ caseColumn: "Conversation Slug", activityColumn: "Author Type", timestampColumn: "Created At" });
  });
});
