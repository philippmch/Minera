// Round QP: where a case lost its time beside those that went as it did, cases that also share a value, and what takes longer in newer events.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { besideSlices, kindsBesideSlices, kindsOf, longerWords, slowWhereSlices, type Longer } from "../src/case-beside";
import { calendarSeconds } from "../src/calendar-seconds";
import { caseSpanSlices } from "../src/case-groups";
import { CaseBeside } from "../src/components/CaseBeside";
import { alikeSlices } from "../src/like-case";
import { newerCases, newerOddities, newerTimesSlices, newerXesCases, type NewerCase } from "../src/newer-events";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8);
const STEPS = ["Received", "Checked", "Approved", "Paid", "Reminder"];
/** Each step with the days since the one before. */
const trace = (id: string, path: readonly (readonly [number, number])[], day = 0, attributes?: Trace["attributes"], who = "Ann"): Trace => {
  let at = START + day * DAY;
  return { case_id: id, attributes, events: path.map(([activity, days]) => ({ activity, timestamp: new Date(at += days * DAY).toISOString(), resource: who })) };
};
const usual = (more = 0) => [[0, 0], [1, 1], [2, 2 + more], [3, 1]] as const;
const words = (seconds: number) => `${Math.round(seconds / 8640) / 10} days`;

describe("a case beside those that went as it did", () => {
  const others = Array.from({ length: 60 }, (_, at) => trace(`N${at}`, usual((at % 3 ? 0 : 3) + at % 7 / 10), at, { region: at % 3 ? "South" : "North", amount: String(100 + at * 10) }));
  const traces = [trace("SLOW", usual(20), 5, { region: "North", amount: "300" }, "Ben"), trace("EXTRA", [[0, 0], [1, 1], [4, 9], [2, 9], [3, 1]], 6, { region: "South", amount: "90" }), ...others, trace("OPEN", [[0, 0], [1, 1]], 74, { region: "North", amount: "300" }), trace("LAST", usual(), 75, { region: "South", amount: "100" })];
  const cases = wholly(logCasesSlices(traces, STEPS)), { seconds } = wholly(caseSpanSlices(cases.table, calendarSeconds));
  it("says where it lost its time, by whom, and what the others took", () => {
    const { longer, facts } = wholly(besideSlices(cases, seconds, 0, calendarSeconds))!;
    expect(facts.quicker).toBe(facts.timed);
    expect(longer).toHaveLength(1);
    expect(longer[0]).toMatchObject({ after: "Checked", step: "Approved", between: [], seconds: 22 * 86_400, who: "Ben" });
    expect(longerWords(longer[0], words)).toMatch(/^“Approved”, done by Ben, came 22 days after “Checked”, typically \d(\.\d)? days$/);
  });
  it("counts a step the others do not do into the way they go", () => {
    const [first] = wholly(besideSlices(cases, seconds, 1, calendarSeconds))!.longer;
    expect(first).toMatchObject({ after: "Checked", step: "Approved", between: ["Reminder"], seconds: 18 * 86_400 });
    expect(longerWords(first, words)).toContain("from “Checked” to “Approved” it took 18 days with “Reminder” in between, typically");
  });
  it("says nothing of a case that took as long as they do", () => expect(wholly(besideSlices(cases, seconds, 3, calendarSeconds))!.longer).toEqual([]));
  it("says of one still running how long it has been where it is", () => {
    const { near, stays } = wholly(besideSlices(cases, seconds, traces.length - 2, calendarSeconds))!;
    expect(near.running).toBe(true);
    expect(stays).toMatchObject({ step: "Checked", seconds: 4 * 86_400 });
    expect(stays!.typical).toBeLessThan(6 * 86_400);
    expect(stays!.sooner).toBeGreaterThan(stays!.of / 2);
  });
  it("can be held against those of the same region alone, and says that these take longer", () => {
    const kinds = kindsOf(cases.table, 0), region = kinds.find(({ label }) => label === "region")!, found = wholly(alikeSlices(cases, 0));
    expect(region.value).toBe("North");
    const beside = wholly(kindsBesideSlices(cases.table, seconds, found, kinds)).find(({ kind }) => kind.id === region.id)!;
    expect(beside.cases).toBe(20);
    expect(beside.apart!.median).toBeGreaterThan(beside.apart!.others);
    const north = wholly(alikeSlices(cases, 0, region.holds));
    expect(north.same).toBe(20);
    expect(north.cases.every(({ index }) => traces[index].attributes!.region === "North")).toBe(true);
    // What all of them share tells none apart, unless they were chosen by it.
    expect(wholly(kindsBesideSlices(cases.table, seconds, north, kinds)).some(({ kind }) => kind.id === region.id)).toBe(false);
    expect(wholly(kindsBesideSlices(cases.table, seconds, north, kinds, [region.id])).some(({ kind }) => kind.id === region.id)).toBe(true);
  });
  it("names an amount about as high", () => {
    const amount = kindsOf(cases.table, 0).find(({ label }) => label === "amount")!;
    expect(amount.value).toBe("about 300");
    expect([traces.findIndex(({ case_id }) => case_id === "N20"), traces.findIndex(({ case_id }) => case_id === "N59")].map(amount.holds)).toEqual([true, false]);
  });
  it("tells of the slowest cases where most of them lost their time", () => {
    const found = wholly(slowWhereSlices(cases, seconds, ["SLOW", "EXTRA"], calendarSeconds));
    expect(found.of.get("SLOW")!.step).toBe("Approved");
    expect(found.common).toBeNull();
    const slow = [...traces, ...[1, 2, 3].map((at) => trace(`S${at}`, usual(15 + at), at))], more = wholly(logCasesSlices(slow, STEPS));
    expect(wholly(slowWhereSlices(more, wholly(caseSpanSlices(more.table, calendarSeconds)).seconds, ["SLOW", "S1", "S2", "S3"], calendarSeconds)).common).toEqual({ after: "Checked", step: "Approved", cases: 4 });
  });
  it("is said at an opened case of the Event log", () => {
    const data = { dataset: "a.csv", event_count: 250, trace_count: traces.length, activities: STEPS.map((name, id) => ({ id, name })) } as unknown as MineraExport;
    const html = renderToStaticMarkup(createElement(CaseBeside, { data, traces, id: "SLOW", logEnd: null }));
    expect(html).toContain("this one took 24 days, longer than all of them. “Approved”, done by Ben, came 22 days after “Checked”");
  });
});

describe("a stretch in words", () => {
  const own: Longer = { after: "Paid", step: "Paid", between: [], seconds: 7 * 86_400, typical: null, who: "c.weber" };
  it("says of a step done again that it was", () => {
    expect(longerWords(own, words)).toBe("“Paid” was done again after 7 days by c.weber, which hardly any of the others do");
    expect(longerWords({ ...own, between: ["Recalled"], who: null }, words)).toBe("from one “Paid” to the next it took 7 days with “Recalled” in between, which hardly any of the others do");
  });
});

describe("newer events that take longer", () => {
  const data = { activities: STEPS.map((name, id) => ({ id, name, start_count: id ? 0 : 3 })), edges: [[0, 1], [1, 2], [2, 3]].map(([source, target]) => ({ source, target, count: 3 })) } as unknown as MineraExport;
  const old = [...Array.from({ length: 50 }, (_, at) => trace(`O${at}`, usual(at % 5 / 10), at)), trace("BEGUN", [[0, 0], [1, 1]], 50)];
  const newer = (id: string, path: readonly (readonly [number, number])[], day: number): NewerCase => { const own = trace(id, path, day); return { id, steps: own.events.map(({ activity }) => STEPS[activity]), at: own.events.map(({ timestamp }) => Date.parse(timestamp)) }; };
  const later = [...Array.from({ length: 30 }, (_, at) => newer(`L${at}`, usual(6 + at % 5 / 10), 60 + at)), newer("BEGUN", [[2, 0], [3, 1]], 70), newer("STUCK", [[0, 0], [1, 1]], 62)];
  const times = wholly(newerTimesSlices(later, data, old, calendarSeconds));
  it("names the step that comes later than it did, and no other", () => {
    expect(times.longer).toHaveLength(1);
    expect(times.longer[0]).toMatchObject({ from: "Checked", step: "Approved", times: 31 });
    expect(times.longer[0].now).toBeGreaterThan(8 * 86_400);
    expect(times.longer[0].before).toBeLessThan(3 * 86_400);
  });
  it("names the cases at a step for longer than ever before, not those that are over", () => expect(times.there.map(({ id, step }) => [id, step])).toEqual([["STUCK", "Checked"]]));
  it("says nothing where the times are as they were", () => {
    const same = wholly(newerTimesSlices(Array.from({ length: 30 }, (_, at) => newer(`L${at}`, usual(at % 5 / 10), 60 + at)), data, old, calendarSeconds));
    expect([same.longer, same.there]).toEqual([[], []]);
    expect(same.waits).toBe(90);
  });
  it("does not count again what the open log holds of a case", () => {
    const again = wholly(newerTimesSlices([newer("O1", usual(0.1), 1)], data, old, calendarSeconds));
    expect([again.waits, again.there]).toEqual([0, []]);
  });
  it("can be read from XES, and say when a file is of another process", async () => {
    const event = (name: string, day: number) => `<event><string key="concept:name" value="${name}"/><date key="time:timestamp" value="2025-03-0${day}T10:00:00.000+00:00"/></event>`;
    const cases = await newerXesCases(new File([`<log><trace><string key="concept:name" value="A &amp; B"/>${event("Checked", 5)}${event("Received", 4)}</trace><trace><event/></trace></log>`], "a.xes"));
    expect(cases).toEqual([{ id: "A & B", steps: ["Received", "Checked"], at: [Date.UTC(2025, 2, 4, 10), Date.UTC(2025, 2, 5, 10)] }]);
    expect(newerOddities(cases, data, old).strange).toBe(false);
    const other = newerCases({ name: "x.csv", names: ["no", "what", "when"], rows: [["1", "Pumped", "2025-03-03"]] }, { caseColumn: "no", activityColumn: "what", timestampColumn: "when" });
    expect(newerOddities(other, data, old).strange).toBe(true);
  });
});
