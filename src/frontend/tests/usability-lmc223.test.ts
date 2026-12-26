// Round LM-C223: events opened together with the list of what they are about, and what "In short" kept silent about.
import { describe, expect, it } from "vitest";
import { ownColumnRoles } from "../src/components/CsvColumnPicker";
import { attributeBreakdowns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { combinedLogFile } from "../src/combined-log";
import { guessCsvRoles } from "../src/csv-column-guess";
import { unionPlan } from "../src/csv-union";
import { looksLikeLooseTime, looseTimeConverter } from "../src/loose-times";
import { GrowingCsvWriter, flattenRecord } from "../src/json-table";
import { UTC_CLOCK } from "../src/log-clock";
import { outcomeStandOutSlices } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { likelyEncoding } from "../src/text-encoding";
import type { MineraExport, Trace } from "../src/types";
import { weekSentence, weekTimeSlices } from "../src/week-times";

const HOUR = 3_600_000, START = Date.UTC(2026, 0, 5, 8);
const clock = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
/** Numbers from 0 to 1 that look like luck and are the same in every run. */
const chance = (index: number, seed: number) => { const value = Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };
const words = (part: unknown): string => Array.isArray(part) ? part.map(words).join("") : typeof part === "string" ? part : words((part as { b: string }).b);

describe("a list of customers opened with what they did", () => {
  const segments = ["Agency", "Shop", "Private"], countries = ["AT", "DE", "CH"];
  const customers = ["customer_id,segment,country,channel,since", ...Array.from({ length: 300 }, (_, index) => `C${1000 + index},${segments[Math.floor(chance(index, 1) * 3)]},${countries[Math.floor(chance(index, 2) * 3)]},ads,2025-0${1 + index % 9}-11`)];
  const events = ["subscription_id,customer_id,event,occurred_at,plan", ...Array.from({ length: 300 }, (_, index) => ["trial", "subscribed", "renewed"].map((step, at) => `S-${7000 + index},C${1000 + index},${step},${clock(START + (index * 5 + at * 90) * HOUR)},Basic`)).flat()];
  const file = (name: string, lines: readonly string[]) => new File([`${lines.join("\n")}\n`], name, { type: "text/csv" });
  it("describes the customers of the events, and is no part of them", async () => {
    const text = await (await combinedLogFile([file("subscription_events.csv", events), file("customers.csv", customers)])).text(), [head, first] = text.split("\n");
    expect(head.split(",").slice(0, 7)).toEqual(["subscription_id", "customer_id", "event", "occurred_at", "plan", "segment", "country"]);
    expect(first.split(",").slice(0, 3)).toEqual(["S-7000", "C1000", "trial"]);
    expect(text.trim().split("\n")).toHaveLength(901);
  });
  const sample = (lines: readonly string[]) => ({ names: lines[0].split(","), rows: lines.slice(1).map((line) => line.split(",")), delimiter: "," });
  it("stays so where a few of them stand for the case by their values", () => {
    const depots = ["Depot,Region,Size,Opened", ...Array.from({ length: 40 }, (_, index) => `D${index},${["North", "South", "West"][index % 3]},${["small", "large"][index % 2]},2015-03-${10 + index % 9}`)];
    const scans = ["Parcel,What,When,Depot", ...Array.from({ length: 200 }, (_, index) => ["In", "Out"].map((step, at) => `P${index},${step},${clock(START + (index + at) * HOUR)},D${(index * 7 + at) % 40}`)).flat()];
    expect(unionPlan([sample(scans), sample(depots)], ["scans.csv", "depots.csv"])).toBeNull();
  });
  it("does not become the cases of its events for the day each depot opened", async () => {
    const depots = ["Depot;Region;Größe;Eröffnet am", ...Array.from({ length: 40 }, (_, index) => `D${index};${["Nord", "Sued", "West"][index % 3]};${["klein", "gross"][index % 2]};${10 + index % 19}.03.2015`)];
    const scans = ["Sendung;Vorgang;Zeit;Depot", ...Array.from({ length: 400 }, (_, index) => ["Eingang", "Sortiert", "Zugestellt"].map((step, at) => `S-${index};${step};${10 + index % 19}.06.2026 ${10 + at * 4}:00;D${(index * 7 + at) % 40}`)).flat()];
    const text = await (await combinedLogFile([file("scans.csv", scans), file("depots.csv", depots)])).text(), lines = text.trim().split("\n");
    expect(lines[0]).toMatch(/^\uFEFF?Sendung.Vorgang.Zeit.Depot.Region.Größe.Eröffnet am$/);
    expect(lines).toHaveLength(1201);
  });
  it("leaves two months of one list whose headings differ one table", () => {
    const month = (head: string, from: number) => [head, ...Array.from({ length: 100 }, (_, index) => ["open", "work", "done"].map((step, at) => `${from + index},${step},${clock(START + (from + index * 3 + at) * HOUR)},ute`)).flat()];
    expect(unionPlan([sample(month("Ticket,Step,When,Who", 3000)), sample(month("Ticket no.,What,Time,Who", 4000))], ["a.csv", "b.csv"])?.members).toHaveLength(2);
  });
});

describe("the agents' names beside their numbers", () => {
  const names = ["ticket", "action", "at", "agent_id", "agent_name", "team"], agents = ["kim", "lee", "ida"];
  const rows = (called: readonly string[]) => Array.from({ length: 120 }, (_, index) => [`T${Math.floor(index / 4)}`, ["opened", "assigned", "solved", "closed"][index % 4], clock(START + index * HOUR), `A0${index * 7 % 3}`, called[index * 7 % 3], "North"]);
  it("are who did the steps", () => {
    expect(ownColumnRoles(names, rows(agents), 4)).toMatchObject({ caseColumn: "ticket", activityColumn: "action", resourceColumn: "agent_name" });
  });
  it("are not where two share a name or one has none", () => {
    expect(ownColumnRoles(names, rows(["kim", "kim", "ida"]), 4).resourceColumn).toBe("agent_id");
    expect(ownColumnRoles(names, rows(["kim", "", "ida"]), 4).resourceColumn).toBe("agent_id");
  });
});

describe("orders as JSON", () => {
  it("have no column for a record some of them lack", async () => {
    const writer = new GrowingCsvWriter();
    for (const record of [{ id: 1, courier: { company: "Veloz" }, note: null }, { id: 2, courier: null, note: "late" }]) writer.record(flattenRecord(record));
    expect(await (await writer.file("orders.csv")).text()).toBe("id,courier.company,note\n1,Veloz,\n2,,late\n");
  });
  it("were not all done by the restaurant they are from", () => {
    const names = ["order_id", "restaurant.name", "status", "placed_at", "ready_at"], places = ["Pizzeria Nonna", "Sushi Kai", "Burger Yard", "Thai Basil"];
    const rows = Array.from({ length: 80 }, (_, index) => [`O-${index}`, places[index * 7 % 4], index % 9 ? "delivered" : "cancelled", clock(START + index * HOUR), clock(START + (index + 1) * HOUR)]);
    expect(guessCsvRoles(names, rows).resourceColumn).toBeUndefined();
    expect(guessCsvRoles(["order_id", "courier.company", "status", "placed_at", "ready_at"], rows).resourceColumn).toBeUndefined();
  });
});

describe("a Japanese file from Excel", () => {
  const BYTES = Uint8Array.from(atob("k2CVW5TUjYYsg1iDZYFbg16DWCyNWJBWk/osg4aBW4NVgVssWAoxMDAwLINWg1iDZYOALINYg16BW4NnLDIwMjYtMDEtMTEgMTA6MDAsg36DhIOCg2cKMTAwMCyDZoFbg14sg2CDRoNig04sMjAyNi0wMS0xMSAxMDowMCyDXINqgVsKMTAwMCyDVoNYg2WDgCyDR4OJgVssMjAyNi0wMS0xMSAxMDowMCyDXINqgVsKMTAwMCyDZoFbg14sg1yBW4NnLDIwMjYtMDEtMTEgMTA6MDAsg1yDaoFbCjEwMDAsg2aBW4NeLINYg2eDYoN2LDIwMjYtMDEtMTEgMTA6MDAsg1yDaoFb"), (letter) => letter.charCodeAt(0));
  it("is read in its own letters", () => {
    expect(likelyEncoding(BYTES)).toBe("shift_jis");
    expect(new TextDecoder("shift_jis").decode(BYTES)).toMatch(/^伝票番号,/);
  });
  it("has times in the years of its era", () => {
    const written = ["令和8年4月1日 3時42分", "令和8年12月10日 11時05分", "令和8年4月3日 16時00分"];
    expect(written.every(looksLikeLooseTime)).toBe(true);
    expect(written.map(looseTimeConverter(written)!).map((time) => time?.slice(0, 16).replace("T", " "))).toEqual(["2026-04-01 03:42", "2026-12-10 11:05", "2026-04-03 16:00"]);
    expect(looksLikeLooseTime("令和の会社")).toBe(false);
  });
});

/** Cases of steps with the hours they come after the one before, and what each is of. */
type Made = { attributes: Record<string, string>; begins: number; steps: readonly (readonly [string, number])[] };
function logOf(made: readonly Made[]) {
  const names = [...new Set(made.flatMap(({ steps }) => steps.map(([name]) => name)))];
  const traces = made.map(({ attributes, begins, steps }, index) => { let time = begins; return { case_id: `C${index}`, attributes: {}, events: steps.map(([name, after]) => { time += after * HOUR; return { activity: names.indexOf(name), timestamp: new Date(time).toISOString(), attributes }; }) }; }) as unknown as Trace[];
  return { names, traces, cases: wholly(logCasesSlices(traces, names, null)) };
}

describe("a step that all of two kinds of cases go through", () => {
  const stories = Array.from({ length: 1200 }, (_, index): Made => {
    const section = ["Politics", "Business", "Culture", "Sport"][Math.floor(chance(index, 1) * 4)], back = chance(index, 2) < (section === "Politics" ? 0.5 : 0.12), legal = section === "Politics" || section === "Business";
    return { attributes: { section }, begins: START + index * 3 * HOUR, steps: [["Draft", 0], ["Editing", 20], ...(back ? [["Back to author", 9], ["Editing", 9]] as const : []), ...(legal ? [["Legal review", 9]] as const : []), ["Published", 9]] };
  });
  it("does not stand in for what is different about one of them", () => {
    const { names, traces, cases } = logOf(stories), found = wholly(outcomeStandOutSlices(traces, cases, attributeBreakdowns(traces)));
    expect(found.map(({ label, step }) => [label, names[step]])).toEqual([["section “Politics”", "Back to author"]]);
  });
  it("is still told where nothing else is different", () => {
    const { names, traces, cases } = logOf(stories.map((story) => ({ ...story, steps: story.steps.filter(([name], at) => name !== "Back to author" && (name !== "Editing" || at === 1)) }))), found = wholly(outcomeStandOutSlices(traces, cases, attributeBreakdowns(traces)));
    expect(found.map(({ step }) => names[step])).toEqual(["Legal review"]);
  });
});

describe("orders that are cancelled late in the evening", () => {
  const orders = Array.from({ length: 4000 }, (_, index): Made => {
    const hour = [12, 13, 18, 19, 20, 21, 22][Math.floor(chance(index, 1) * 7)], cancelled = chance(index, 2) < (hour >= 21 ? 0.25 : 0.03);
    return { attributes: { zone: "Sur" }, begins: Date.UTC(2026, 8, 1 + index % 60, hour, Math.floor(chance(index, 3) * 59)), steps: [["Placed", 0], ...(cancelled ? [["Cancelled", 0.1]] as const : [["Accepted", 0.02], ["Delivered", 0.5]] as const)] };
  });
  it("are told by that, not by the hours at which the others arrive", () => {
    const { names, cases } = logOf(orders), found = wholly(weekTimeSlices(cases, UTC_CLOCK, calendarSeconds)).filter(({ kind }) => kind === "step");
    expect(found.map((item) => words(weekSentence(item, names, String)))).toEqual([expect.stringMatching(/^2\d% of the cases that start between 21:00 and 23:00 end with “Cancelled”, 3% of the others\.$/)]);
    expect(found[0].ids.length).toBe(found[0].cases[0]);
  });
});

describe("two waits one after the other, each long for a reason of its own", () => {
  const NAMES = ["Accepted", "Ready", "Picked up", "Delivered"];
  const lines = (slow: number) => {
    const { traces } = logOf(Array.from({ length: 1500 }, (_, index): Made => {
      const restaurant = ["Nonna", "Kai", "Yard", "Basil"][Math.floor(chance(index, 1) * 4)], courier = ["Veloz", "Rapido"][Math.floor(chance(index, 2) * 2)], wait = (typical: number, seed: number) => typical * (0.6 + 0.8 * chance(index, seed));
      return { attributes: { restaurant, courier }, begins: START + index * 0.7 * HOUR, steps: [["Accepted", 0], ["Ready", wait(restaurant === "Nonna" ? slow : 12, 3) / 60], ["Picked up", wait(courier === "Veloz" ? 18 : 5, 4) / 60], ["Delivered", wait(14, 5) / 60]] };
    }));
    const pairs = [0, 1, 2].map((step) => { const list = traces.map(({ events }) => (Date.parse(events[step + 1].timestamp!) - Date.parse(events[step].timestamp!)) / 1000).sort((a, b) => a - b), total = list.reduce((sum, value) => sum + value, 0); return { source: step, target: step + 1, stats: { count: list.length, total, mean: total / list.length, median: list[list.length >> 1] } }; });
    const data = { dataset: "orders.csv", trace_count: traces.length, event_count: 4 * traces.length, traces, edges: [], variants: [{ activities: [0, 1, 2, 3], count: traces.length }], performance: { edges: pairs }, resources: { resources: [] },
      activities: NAMES.map((name, step) => ({ name, count: traces.length, start_count: step ? 0 : traces.length, end_count: step === 3 ? traces.length : 0, rework_cases: 0 })) } as unknown as MineraExport;
    return inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null } as unknown as Parameters<typeof reportFindingSlices>[0]))).shown.map(({ text }) => words(text));
  };
  it("are both told", () => {
    const told = lines(27);
    expect(told.some((line) => line.includes("courier “Veloz”"))).toBe(true);
    expect(told.some((line) => line.includes("restaurant “Nonna”") && line.includes("“Ready”"))).toBe(true);
    expect(lines(12).some((line) => line.includes("restaurant"))).toBe(false);
  });
});
