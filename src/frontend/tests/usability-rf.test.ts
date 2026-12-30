// Round RF: a question about the log goes to an assistant with what Minera found and without names, the Rules view says what every case keeps, the case list says its zone once, the Timeline's picture is there from the start.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { casesNamed, caseText, columnsText, followsText, MOST_TOLD, partsThatFit, promptText } from "../src/ask-log";
import { ruleWords } from "../src/case-rules";
import { EventLogView, formatTimestamp, spanWords, zoneSaid } from "../src/components/EventLogView";
import { PerformanceSpectrumView } from "../src/components/PerformanceSpectrum";
import { RulesView } from "../src/components/RulesView";
import { clockFromSamples, UNNAMED_CLOCK, UTC_CLOCK } from "../src/log-clock";
import { namesSaid, withNames, withoutNames } from "../src/names-apart";
import { logCasesSlices } from "../src/over-time";
import { sectionText } from "../src/report-text";
import { alwaysKeptSlices } from "../src/rule-suggestions";
import { copyProfileSlices } from "../src/share-copy";
import { wholly } from "../src/slices";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2025, 2, 3, 8);
const STEPS = ["Received", "Checked", "Approved", "Paid", "Rejected"], PEOPLE = ["Ann Berg", "Ann Berg-Koch", "Cem Oral", "Dora Li"];
interface Of { zone?: string; who?: (event: number) => string; attributes?: Trace["attributes"]; days?: number }
const trace = (id: string, path: number[], day = 0, { zone = "Z", who, attributes, days = 1 }: Of = {}): Trace =>
  ({ case_id: id, attributes, events: path.map((activity, at) => ({ activity, timestamp: new Date(START + (day + at * days) * DAY).toISOString().replace(/\.000Z$/, zone), ...(who ? { resource: who(at) } : {}) })) });
const exported = (traces: Trace[]): MineraExport => {
  const paths = new Map<string, { activities: number[]; count: number; case_ids: string[] }>();
  for (const { events, case_id } of traces) { const activities = events.map(({ activity }) => activity), own = paths.get(activities.join()) ?? { activities, count: 0, case_ids: [] }; own.count++; own.case_ids.push(case_id); paths.set(activities.join(), own); }
  const waits = new Map<string, number[]>();
  for (const { events } of traces) events.slice(1).forEach((event, at) => { const key = `${events[at].activity},${event.activity}`; waits.set(key, [...waits.get(key) ?? [], (Date.parse(event.timestamp) - Date.parse(events[at].timestamp)) / 1000]); });
  const edges = [...waits].map(([key, seconds]) => { const [source, target] = key.split(",").map(Number); return { source, target, count: seconds.length, mean_seconds: seconds.reduce((sum, value) => sum + value, 0) / seconds.length, median_seconds: seconds.sort((a, b) => a - b)[seconds.length >> 1] }; });
  return { dataset: "orders.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), traces, edges, variants: [...paths.values()],
    activities: STEPS.map((name, id) => ({ name, count: traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === id).length, 0), start_count: 0, end_count: 0 })) } as unknown as MineraExport;
};

describe("round RF: the report as text", () => {
  it("has headings, lists and tables, and no word of a picture", () => {
    const text = sectionText({ title: "Where the time goes", blocks: [{ kind: "text", text: ["Mostly ", { b: "before “Paid”" }, "."] }, { kind: "subheading", text: "Drawn" }, { kind: "picture" }, { kind: "subheading", text: "Slowest" },
      { kind: "table", columns: [{ header: "Step" }, { header: "Days", right: true }], rows: [["Paid | sent", "4"]] }] } as unknown as Parameters<typeof sectionText>[0]);
    expect(text).toBe("## Where the time goes\n\nMostly before “Paid”.\n\n### Slowest\n\n| Step | Days |\n| --- | --: |\n| Paid \\| sent | 4 |");
    expect(sectionText({ title: "The process map", blocks: [{ kind: "text", text: ["The map:"] }, { kind: "picture" }] } as unknown as Parameters<typeof sectionText>[0])).toBeNull();
  });
});

describe("round RF: names left out of what a model is told", () => {
  const traces = Array.from({ length: 40 }, (_, at) => trace(`INV-${7000 + at}`, [0, 1, 2, 3], at, { who: (event) => event === 0 ? "SAP" : PEOPLE[(at + event) % 4], attributes: { region: ["North", "South"][at % 2], carrier: ["GLX", "DHX"][at % 2] } }));
  const profile = wholly(copyProfileSlices(traces, STEPS)), keyOf = (text: string) => wholly(namesSaid([text], traces, STEPS, profile, {}));
  it("reads numbers instead, and the names again in the answer", () => {
    const text = "Only Cem Oral approves; Ann Berg-Koch and Ann Berg wait for Cem Oral’s word on INV-7003 from SAP in North.", key = keyOf(text), told = withoutNames(text, key);
    expect(told).toBe("Only Person 1 approves; Person 3 and Person 2 wait for Person 1’s word on INV-7003 from SAP in North.");
    expect(withNames(told, key)).toBe(text);
  });
  it("keeps Person 1 and Person 10 apart, and a word that only begins as a name does", () => {
    const key = [{ name: "Ann", alias: "Person 1" }, { name: "Bo", alias: "Person 10" }];
    expect(withNames("Person 10 hands over to Person 1.", key)).toBe("Bo hands over to Ann.");
    expect(withoutNames("Annual report by Ann", key)).toBe("Annual report by Person 1");
  });
  it("does not number who is not in the text", () => { expect(keyOf("Dora Li checks.").map(({ name }) => name)).toEqual(["Dora Li"]); });
});

describe("round RF: a case the question names", () => {
  const traces = ["14", "S-20000", "Case 7", "4711"].map((id) => trace(id, [0, 1, 3], 0, { who: () => "Ann Berg", attributes: { region: "North", email: "a@example.com" } })), named = (question: string) => wholly(casesNamed(question, traces)).map((place) => traces[place].case_id);
  it.each([
    ["Why did S-20000 take so long?", ["S-20000"]], ["Was war mit „S-20000“?", ["S-20000"]], ["Why do cases take 14 days?", []], ["What happened in case 14?", ["14"]], ["Compare 4711 with Case 7.", ["Case 7", "4711"]], ["Why?", []],
  ])("%s", (question, found) => { expect(named(question)).toEqual(found); });
  it("goes along with each of its steps, but not with an address", () => {
    const text = caseText(traces[1], STEPS, new Set(["email"]));
    expect(text).toContain("## Case S-20000");
    expect(text).toContain("region: North");
    expect(text).not.toContain("example.com");
    expect(text).toContain("| 2025-03-05T08:00:00Z | Paid | Ann Berg |");
  });
});

describe("round RF: the text for the chat", () => {
  it("ends with the question and says what had no room", () => {
    const long = `## Every month\n\n${"x".repeat(MOST_TOLD)}`, { told, left } = partsThatFit(["## In short\n\nfirst", long, "## Last\n\nsmall"]);
    expect(told).toHaveLength(2);
    expect(left).toEqual(["Every month"]);
    const text = promptText({ question: " Why? ", about: "orders.csv", parts: ["## In short\n\nfirst", long], renamed: true, before: [{ question: "Who?", answer: "Person 1." }] });
    expect(text.endsWith("# The question\n\nWhy?")).toBe(true);
    expect(text).toContain("Left out here, as there was no room: “Every month”.");
    expect(text).toContain("Question: Who?\n\nAnswer: Person 1.");
    expect(text).toContain("Names were replaced");
    expect(promptText({ question: "Why?", about: "", parts: [], renamed: false })).not.toContain("Names were replaced");
  });
  it("says which step follows which and what the columns hold, without who they name", () => {
    const traces = Array.from({ length: 30 }, (_, at) => trace(`INV-${7000 + at}`, [0, 1, 3], at, { attributes: { region: at % 3 ? "North" : "South", customer: PEOPLE[at % 4] } }));
    expect(followsText(exported(traces))).toContain("- Received → Checked: 30 times");
    const columns = columnsText(wholly(copyProfileSlices(traces, STEPS)))!;
    expect(columns).toContain("region: “North” 20 cases, “South” 10 cases");
    expect(columns).not.toContain("Ann Berg");
  });
});

describe("round RF: what every case keeps", () => {
  const traces = (broken = 0) => Array.from({ length: 200 }, (_, at) => trace(`A${at}`, at < broken ? [0, 1, 3, 2] : at % 10 === 9 ? [0, 1, 4] : [0, 1, 2, 3], at, { who: (event) => event === 2 ? PEOPLE[at % 2] : PEOPLE[event === 0 ? at % 3 : 2 + at % 2] }));
  const kept = (own: Trace[]) => { const { table, running } = wholly(logCasesSlices(own, STEPS)); return wholly(alwaysKeptSlices(own, table, running)).map(({ rule }) => ruleWords(rule)); };
  it("is what comes right before a step, not everything before it", () => {
    const rules = kept(traces());
    expect(rules).toContain("“Paid” only after “Approved”");
    expect(rules).not.toContain("“Paid” only after “Received”");
    expect(rules).not.toContain("“Paid” only after “Checked”");
  });
  it("and nothing a case breaks", () => { expect(kept(traces(3))).not.toContain("“Paid” only after “Approved”"); });
  it("and who never does both steps, where chance would have had them do so", () => {
    const four = (apart: boolean) => Array.from({ length: 200 }, (_, at) => trace(`A${at}`, [0, 1, 2, 3], at, { who: (event) => PEOPLE[event === 2 ? (at + (apart ? 1 : at >> 2)) % 4 : event === 1 ? at % 4 : event === 0 ? (at >> 2) % 4 : (at >> 1) % 4] }));
    const never = "“Checked” and “Approved” by different people", words = kept(four(true)).filter((rule) => rule.includes("Checked") && rule.includes("different people"));
    expect(words).toEqual([never]);
    expect(kept(four(false)).filter((rule) => rule.includes("Checked") && rule.includes("different people"))).toEqual([]);
  });
  it("stands in the Rules view of a log without an exception", () => {
    const html = renderToStaticMarkup(createElement(RulesView, { data: exported(traces()), fileBase: "orders" }));
    expect(html).toContain("What every case keeps");
    expect(html).toMatch(/Kept by all \d+ cases it is for/);
  });
});

describe("round RF: the zone of the case list", () => {
  const at = Date.UTC(2025, 0, 1), seasons = clockFromSamples([[at, 60], [at + 100 * DAY, 120]]), places = clockFromSamples([[at, 120], [at + DAY, -300], [at + 2 * DAY, 120]]);
  it("is said once for one place, summer time included, and at every time for several", () => {
    expect([zoneSaid(UTC_CLOCK, true), zoneSaid(seasons, true), zoneSaid(places, true), zoneSaid(UNNAMED_CLOCK, true), zoneSaid(UTC_CLOCK, false)]).toEqual(["said", "said", false, true, false]);
    expect(formatTimestamp("2025-01-06T08:00:00+01:00", false, false, "said")).toBe("2025-01-06 08:00:00");
    expect(spanWords("2025-01-06T08:00:00+01:00", "2025-01-07T09:00:00+01:00", false, true, "said")).toBe("2025-01-06 08:00 → 2025-01-07 09:00");
    expect(formatTimestamp("2025-01-06T08:00:00+01:00", false, false, true)).toBe("2025-01-06 08:00:00 +01:00");
  });
  it("stands above the cases", () => {
    const html = renderToStaticMarkup(createElement(EventLogView, { data: exported(Array.from({ length: 5 }, (_, day) => trace(`A${day}`, [0, 1, 3], day, { zone: "+01:00" }))) }));
    expect(html.split("+01:00").length - 1).toBe(1);
    expect(html).toContain("(log time, +01:00)");
    // A file without a zone is not said to be in one.
    expect(renderToStaticMarkup(createElement(EventLogView, { data: exported([trace("A1", [0, 1, 3], 0, { zone: "" }), trace("A2", [0, 1, 3], 1, { zone: "" })]) }))).not.toContain("(UTC)");
  });
});

describe("round RF: each case from step to step", () => {
  const data = exported(Array.from({ length: 12 }, (_, day) => trace(`A${day}`, [0, 1, 2, 3], day, { days: 2 })));
  it("is drawn from the start and says how to read it", () => {
    const html = renderToStaticMarkup(createElement(PerformanceSpectrumView, { data }));
    expect(html).toContain("12 lines");
    expect(html).toContain("These are the steps most time goes by between");
    expect(renderToStaticMarkup(createElement(PerformanceSpectrumView, { data, initialPattern: [0, 1] }))).not.toContain("These are the steps");
  });
});
