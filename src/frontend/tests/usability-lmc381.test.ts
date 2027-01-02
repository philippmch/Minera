// Round LM-C381: whole tasks of somebody who never saw Minera: one case as the columns read it, why cases are late one click from that they are, what came of a
// change every case went through, an approval only large orders need, and the answer as text in the word for the log's cases.
import { afterEach, describe, expect, it } from "vitest";
import { caseExample, exampleRows, shownSteps } from "../src/case-example";
import { brokenWords } from "../src/case-rules";
import { findingsToPaste } from "../src/findings-copy";
import { plainText } from "../src/log-parts";
import { inShort, LATE_PART } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { inCaseWords, speakOf, spoken } from "../src/spoken";
import type { MineraExport, Trace } from "../src/types";

const COLUMNS = { caseColumn: "Order", activityColumn: "Step", timeColumns: ["When"] };
const table = (cases: readonly (readonly [string, readonly (readonly [string, string])[]])[]) => ({ names: ["Order", "Step", "When"], rows: cases.flatMap(([id, steps]) => steps.map(([step, day]) => [id, step, `2026-03-${day} 08:00`])), whole: true });

describe("round LM-C381: one case as the chosen columns read it", () => {
  const usual = (id: string, from: number) => [id, [["Created", `0${from}`], ["Approved", `0${from + 1}`], ["Sent", `0${from + 3}`]]] as const;

  it("is one that goes the way most do, in the order of its times", () => {
    const odd = ["A1", [["Created", "01"], ["Sent", "02"]]] as const, mixed = ["A2", [["Sent", "06"], ["Created", "03"], ["Approved", "04"]]] as const;
    expect(caseExample(table([odd, usual("A3", 1), usual("A4", 2), mixed, usual("A5", 3)]), COLUMNS)).toEqual({ id: "A3", steps: ["Created", "Approved", "Sent"], took: 3 * 86_400_000, alone: false });
    expect(caseExample(table([mixed]), COLUMNS)?.steps).toEqual(["Created", "Approved", "Sent"]);
  });

  it("reads a file written latest first from its end", () => {
    const { names, rows } = table([usual("B1", 1), usual("B2", 2), usual("B3", 4)]), found = caseExample({ names, rows: [...rows].reverse(), whole: true }, COLUMNS);
    expect(found?.steps).toEqual(["Created", "Approved", "Sent"]);
  });

  it("says when every case has one row only, and nothing where the rest of the file was not read", () => {
    const one = table([["C1", [["Created", "01"]]], ["C2", [["Sent", "02"]]]]);
    expect(caseExample(one, COLUMNS)).toMatchObject({ alone: true, steps: ["Created"] });
    expect(caseExample({ ...one, whole: false }, COLUMNS)).toBeNull();
    expect(caseExample(one, { ...COLUMNS, caseColumn: "Nowhere" })).toBeNull();
  });

  it("shows the first steps and the last of a long one, and reads quoted cells", async () => {
    expect(shownSteps(["a", "b"])).toEqual({ before: ["a", "b"], left: 0, after: [] });
    expect(shownSteps([..."abcdefghij"])).toEqual({ before: [..."abcdef"], left: 3, after: ["j"] });
    const file = new File(['Order;Step;When\n1;"Sent; by post";01.03.2026\n'], "orders.csv");
    expect(await exampleRows(file, ";")).toEqual({ names: ["Order", "Step", "When"], rows: [["1", "Sent; by post", "01.03.2026"]], whole: true });
  });
});

describe("round LM-C381: the word for the log's cases", () => {
  afterEach(() => speakOf(undefined, "", () => []));

  it("is in the app's own sentences, not in the log's names", () => {
    speakOf("Ticket ID", undefined, () => ["Close cases"]);
    expect(inCaseWords("1,820 cases")).toBe("1,820 tickets");
    expect(spoken("12 cases go through “Close cases”")).toBe("12 tickets go through “Close cases”");
    speakOf("id", undefined, () => []);
    expect(inCaseWords("1,820 cases")).toBe("1,820 cases");
  });

  it("is in the text to paste as well, whose lines are marked up for a mail", () => {
    speakOf("Ticket ID", undefined, () => []);
    const { text, html, lines } = findingsToPaste("What stands out in a & b.csv", [{ lines: [[{ b: "12 cases" }, " are <late>."]] }, { heading: "How it usually goes", lines: [["All cases end."]] }, { heading: "Nothing", lines: [] }], [["Log: a & b.csv"]]);
    expect(text).toBe("What stands out in a & b.csv\n\n- 12 tickets are <late>.\n\nHow it usually goes:\n- All tickets end.\n\nLog: a & b.csv\n");
    expect(html).toContain("<li><b>12 tickets</b> are &lt;late&gt;.</li>");
    expect(html).not.toContain("Nothing");
    expect(lines).toBe(2);
  });
});

/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const dice = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2026, 0, 5, 8);
type Step = readonly [name: string, hours: number];
interface Case { steps: readonly Step[]; columns: Record<string, string> }
/** `size` cases over 300 days; a step comes the hours given after the one before it, more or less. */
function short(size: number, caseOf: (draw: () => number, late: boolean, start: number) => Case) {
  const draw = dice(381), names: string[] = [], counts = new Map<string, [number, number, number]>(), edges = new Map<string, { source: number; target: number; count: number }>(), paths = new Map<string, number>();
  const traces = Array.from({ length: size }, (_, id) => {
    let time = START + 300 * DAY * id / size;
    const { steps, columns } = caseOf(draw, time > START + 200 * DAY, time);
    const places = steps.map(([name]) => { if (!names.includes(name)) names.push(name); return names.indexOf(name); });
    places.forEach((step, at) => {
      const own = counts.get(names[step]) ?? [0, 0, 0]; own[0]++; if (!at) own[1]++; if (at === places.length - 1) own[2]++; counts.set(names[step], own);
      if (!at) return;
      const key = `${places[at - 1]}>${step}`, edge = edges.get(key) ?? { source: places[at - 1], target: step, count: 0 };
      edge.count++; edges.set(key, edge);
    });
    paths.set(places.join(), (paths.get(places.join()) ?? 0) + 1);
    return { case_id: `C${id}`, attributes: {}, events: steps.map(([, hours], at) => ({ activity: places[at], resource: null, timestamp: new Date(time += hours * HOUR * (0.5 + draw())).toISOString(), attributes: columns })) } as unknown as Trace;
  });
  const data = { dataset: "log", activities: names.map((name) => { const [count, start_count, end_count] = counts.get(name)!; return { name, count, start_count, end_count }; }), edges: [...edges.values()], trace_count: size, event_count: traces.reduce((all, { events }) => all + events.length, 0),
    variants: [...paths].sort((a, b) => b[1] - a[1]).map(([path, count]) => ({ count, activities: path.split(",").map(Number) })) } as unknown as MineraExport;
  return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as never))).shown.map((item) => ({ ...item, said: plainText(item.text) }));
}

describe("round LM-C381: what came of a change every case went through", () => {
  /** Since some day every ticket is triaged and not picked up; `again`: how many are reopened, then and before. */
  const tickets = (again: (billing: boolean, late: boolean) => number) => short(3000, (draw, late) => {
    const billing = draw() < 0.3, reopened = draw() < again(billing, late);
    return { columns: { Category: billing ? "Billing" : ["Login", "Hardware", "Other"][Math.floor(draw() * 3)] }, steps: [["Created", 0], ...(late ? [["Triaged", 8], ["Assigned", 12]] as const : [["Picked up", 20]] as const), ["Solved", 60], ...(reopened ? [["Reopened", 1], ["Solved", 1]] as const : []), ["Closed", 24]] };
  });

  it("is told beside the change, of the cases it is about", () => {
    const lines = tickets((billing, late) => billing && late ? 0.3 : 0.08); const change = lines.find(({ said }) => said.includes("“Triaged” instead of “Picked up”")), came = lines.find(({ said }) => said.includes("“Billing”") && said.includes("“Reopened”"));
    expect(change?.since).toMatch(/^2026-0[78]/);
    expect(came?.said).toMatch(/^Since \w+ 2026 (?:2\d|3\d)% of the cases with Category “Billing” go through “Reopened”, \d% before/);
    // Held against the days before, a part of the cases would be lost among all.
    expect(came?.since).toBeUndefined();
  });

  it("is not told where nothing came of it, nor the change a second time", () => {
    const news = tickets(() => 0.08).filter(({ at }) => at?.part === "What changed");
    expect(news.map(({ said }) => said)).toEqual([expect.stringContaining("instead of “Picked up”")]);
  });
});

describe("round LM-C381: an approval only large orders need", () => {
  /** Orders of 1,000 or more are approved; `ahead` of a hundred of them are sent first. */
  const orders = (ahead: number, never = 0) => short(1500, (draw) => {
    const value = Math.round(100 + 6000 * draw() ** 2), large = value >= 1000, odd = large && draw() * 100 < ahead, out = odd && draw() < never;
    return { columns: { "Order value": String(value) }, steps: [["Requested", 0], ...(large && !odd ? [["Approved", 30]] as const : []), ["Order sent", 20], ...(odd && !out ? [["Approved", 40]] as const : []), ["Goods received", 90], ["Invoice paid", 200]] };
  });

  it("is told of the orders that went out before it or without it, not of their payments", () => {
    const line = orders(3, 0.5).find(({ said }) => said.includes(" came before "));
    expect(line?.said).toMatch(/^Where Order value is 1,000 or more, in \d+ of \d{3} cases \(\d(?:\.\d)?%\) “Order sent” came before “Approved” or without it/);
    expect(line?.at?.view).toBe("rules");
    expect(line?.cases?.words).toBe(brokenWords({ kind: "before", a: "Approved", b: "Order sent", when: { column: "event:Order value", test: "from", value: "1000" } }));
  });

  it("is not told where all of them have it in time", () => {
    expect(orders(0).some(({ said }) => said.includes(" came before ") || said.includes(" came without "))).toBe(false);
  });
});

describe("round LM-C381: cases that are late", () => {
  it("are said with the part of Timing that says why", () => {
    const lines = short(1500, (draw, _, start) => ({ columns: { Team: draw() < 0.5 ? "A" : "B", "Due date": new Date(start + 12 * DAY).toISOString().slice(0, 10) }, steps: [["Received", 0], ["Checked", 24], ["Paid", draw() < 0.15 ? 500 : 100]] }));
    const line = lines.find(({ at }) => at?.part === LATE_PART);
    expect(line?.said).toContain("Due date");
    expect(line?.cases?.count).toBeGreaterThan(50);
    expect(line?.hold?.length).toBeGreaterThan(0);
  });
});
