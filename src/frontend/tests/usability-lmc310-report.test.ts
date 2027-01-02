// Round LM-C310: what the report says of accounts that are still active, of a survey's weights, and a long "Also found" under headings.
import { afterEach, describe, expect, it } from "vitest";
import { chosenAmount, amountsOfLogSlices } from "../src/case-amounts";
import { plainText } from "../src/log-parts";
import { reportSections, summaryBlocks, type SummaryItem } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { showStillOpen } from "../src/still-open";
import type { MineraExport, Trace } from "../src/types";

const DAY = 86_400_000, START = Date.UTC(2024, 0, 1), STATES = ["Trial", "Active", "Cancelled"];
/** 200 accounts, tried in the first month, active in the second; every fourth is cancelled some months later. */
const traces = Array.from({ length: 200 }, (_, id) => ({ case_id: `A${id}`, attributes: {}, events: [[0, 0], [1, 31], ...(id % 4 ? [] : [[2, 150 + id]])].map(([activity, day]) => ({ activity, resource: null, timestamp: new Date(START + day * DAY).toISOString() })) })) as unknown as Trace[];
const END = START + 500 * DAY, open = traces.filter(({ events }) => events.length === 2).map(({ case_id }) => case_id);
/** What "In short" of the report says of them. */
function told(): string[] {
  const count = (step: number) => traces.filter(({ events }) => events.some(({ activity }) => activity === step)).length;
  const data = { dataset: "accounts.csv", trace_count: 200, event_count: 450, traces, resources: { resources: [] }, performance: { timed_traces: 200, edges: [] }, edges: [{ source: 0, target: 1, count: 200 }, { source: 1, target: 2, count: 50 }],
    activities: STATES.map((name, step) => ({ name, count: count(step), start_count: step ? 0 : 200, end_count: [0, 150, 50][step], rework_cases: 0 })), variants: [{ activities: [0, 1], count: 150 }, { activities: [0, 1, 2], count: 50 }] } as unknown as MineraExport;
  return reportSections(wholly(reportFindingSlices({ data, traces, logSpan: [START, END], working: { on: false, text: "" }, map: null, mapNote: null } as never))).find(({ id }) => id === "summary")!.blocks.flatMap((block) => block.kind === "list" ? block.items.map(plainText) : []);
}
afterEach(() => showStillOpen(null));

describe("round LM-C310: accounts that are still active", () => {
  it("are not over, and it says how long those took that are", () => {
    showStillOpen({ ids: open, until: open.map(() => null), end: END, seen: true });
    const lines = told();
    // Round LM-C368: said in one line with how many are, as of every list whose open cases do not count.
    expect(lines.filter((line) => /still open/.test(line))).toEqual([expect.stringMatching(/^50 of the 200 cases have come to “Cancelled”, typically after 2\d\d days; 150 are still open, half of them for 500 days or longer\.$/)]);
    expect(lines.filter((line) => /read short/.test(line))).toEqual([]);
    expect(lines.filter((line) => /end with “Active”|stop at a step|probably still/.test(line))).toEqual([]);
  });
});

describe("round LM-C310: weights", () => {
  const amountOf = (key: string, value: (id: number) => number) => chosenAmount(wholly(amountsOfLogSlices(traces.map((trace, id) => ({ ...trace, attributes: { [key]: value(id).toFixed(2) } })) as unknown as Trace[], STATES)))?.label ?? null;
  it("of a survey add up to nothing, those of parcels do", () => {
    expect(amountOf("weight", (id) => 0.6 + (id % 5) * 0.2)).toBeNull();
    expect(amountOf("weight", (id) => 1.6 + (id % 5) * 0.2)).toBe("weight");
    expect(amountOf("cost", (id) => 0.6 + (id % 5) * 0.2)).toBe("cost");
  });
});

describe("round LM-C310: a long Also found", () => {
  const item = (text: string, view: "log" | "timing" = "log"): SummaryItem => ({ at: { view }, text: [text] }), first = Array.from({ length: 9 }, (_, at): SummaryItem => ({ at: null, text: [`all ${at}`] }));
  const LONG = ["Cases with Region “North” take longer: typically 9 days, the others 4 days.", "Cases with Region “West” typically wait 5 days for “Pay”, the others 2 days.", "From “Ask” to “Pay” it typically takes 3 days."];
  const TIME = ["Since Mar 2024 cases take 12 days less: 8 days on average, 20 days before.", "“Check” is new since 8 Jan 2024: 18 of the 53 cases with anything done since then have come to it.", "Cases with Region “East” started in Jan 2024 took 9 days longer than those before and after: 17 days on average, not 8 days."];
  const WAY = ["40% of the cases with Region “North” go through “Check”, 2% of the others.", "20% of the cases take the most common path (Ask → Pay).", "“Refuse” comes instead of “Pay” 27% of the times between 7:00 and 17:00, 1% at other times."];
  const read = (rest: readonly SummaryItem[]) => summaryBlocks([...first, ...rest], []).map((block) => block.kind === "list" ? block.items.map(plainText) : block.kind === "subheading" ? block.text : block.kind);
  const items = [WAY[0], TIME[0], LONG[0], WAY[1], TIME[1], LONG[1], TIME[2]].map((text) => item(text)).concat(item(LONG[2], "timing"), item(WAY[2], "timing"), item("7% of the cases do a step more than once."));
  it("has a heading for how long, what changed and which way", () => {
    expect(read(items).slice(1)).toEqual(["Also found: how long cases take", LONG, "Also found: what changed over time", TIME, "Also found: which way cases go", [...WAY, "7% of the cases do a step more than once."]]);
  });
  it("keeps what is said of little with the last, and one list where there is little", () => {
    expect(read([...items.filter(({ text }) => ![TIME[1], TIME[2]].includes(plainText(text))), item(LONG[0]), item(WAY[0])]).filter((block) => typeof block === "string")).toEqual(["Also found: how long cases take", "Also found: which way cases go"]);
    expect(read([...items.filter(({ text }) => ![TIME[1], TIME[2]].includes(plainText(text))), item(LONG[0]), item(WAY[0])]).at(-1)).toContain(TIME[0]);
    expect(read(items.slice(0, 9))[1]).toBe("Also found");
    expect(read(Array.from({ length: 12 }, () => item(WAY[0])))[1]).toBe("Also found");
  });
});
