// Round LM-C145: what differs about a step that cases come to only after another one is told of the cases that come to that one, from a number on too; more columns, and files without an ending.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices } from "../src/attribute-breakdown";
import { guessedCsvRoles } from "../src/components/CsvColumnPicker";
import { plainText } from "../src/log-parts";
import { missingEnding, openableLogFile } from "../src/opened-log-file";
import { forSomeOnly, outcomeAmong, outcomeCounts, outcomeDeed, outcomeShares, outcomeStandOutSlices, outcomeStandOutTable } from "../src/outcomes";
import { logCasesSlices } from "../src/over-time";
import { inShort } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";

const HOUR = 3_600_000, DAY = 24 * HOUR, START = Date.UTC(2025, 0, 6, 8);
/** The same numbers in every run, dealt as by chance. */
const dealer = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Chance = () => number;

const NAMES = ["Started", "Paid", "Payment failed", "Cancelled", "Renewed", "Router sent"];
interface Subscription { Plan: string; Country: string; Age: string; }
/** 2,400 subscriptions; `failed`: how many payments fail, `cancelled`: how many are cancelled then; `router`: who is sent one. */
const subscriptions = (failed: number, cancelled: (of: Subscription) => number, seed = 3, router: (of: Subscription) => boolean = () => false): Trace[] => {
  const chance = dealer(seed), one = (of: readonly string[], by: Chance) => of[Math.floor(by() * of.length)];
  return Array.from({ length: 2400 }, (_, index) => {
    const attributes: Subscription = { Plan: one(["Yearly", "Monthly", "Quarterly"], chance), Country: one(["DE", "FR", "NL", "PL"], chance), Age: String(1 + Math.floor(50 * chance())) };
    const steps = [0, ...(router(attributes) ? [5] : []), ...(chance() < failed ? [2, ...(chance() < cancelled(attributes) ? [3] : [1, 4])] : [1, 4])];
    let at = START + Math.floor(300 * chance()) * DAY;
    return { case_id: `S-${index}`, attributes, events: steps.map((activity) => ({ activity, timestamp: new Date(at += (1 + 20 * chance()) * HOUR).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
};
const found = (traces: Trace[]) => wholly(outcomeStandOutSlices(traces, wholly(logCasesSlices(traces, NAMES)), wholly(attributeBreakdownSlices(traces, { measure: calendarSeconds }))));
type Items = ReturnType<typeof found>;
const said = (items: Items) => items.map((item) => `${item.label}: ${outcomeShares(item)[0]}${outcomeAmong(item, NAMES)} ${outcomeDeed(item, NAMES)}, ${outcomeShares(item)[1]}`);
const yearly = ({ Plan }: Subscription) => Plan === "Yearly" ? 0.6 : 0.15;

describe("a step cases come to only after another one", () => {
  it("is told of the cases that come to that one", () => {
    const items = found(subscriptions(0.25, yearly)), [item] = items;
    expect(said(items)).toEqual([expect.stringMatching(/^Plan “Yearly”: (5|6)\d% that come to “Payment failed” go on to “Cancelled”, 1\d%$/)]);
    const { cases, held, others, othersHeld } = outcomeCounts(item);
    expect(cases + others).toBeLessThan(800);
    expect(held + othersHeld).toBe(item.held + item.othersHeld);
  });
  it("says in the sheet which cases are counted", () => {
    const items = found(subscriptions(0.25, yearly)), [row] = [...outcomeStandOutTable(items, NAMES).rows], { cases, held } = outcomeCounts(items[0]);
    expect(row.slice(0, 5)).toEqual(["Plan “Yearly”", "Cancelled", cases, held, held / cases]);
    expect(row.at(-1)).toBe("Counted are the cases that come to “Payment failed”");
  });
  it("is found where few come to it, whom nothing was said of", () => {
    const items = found(subscriptions(0.12, yearly));
    expect(said(items)).toEqual([expect.stringMatching(/^Plan “Yearly”: \d\d% that come to “Payment failed” go on to “Cancelled”, \d+%$/)]);
  });
  it("is told from the number on at which it changes", () => {
    const items = found(subscriptions(0.3, ({ Age }) => Number(Age) >= 30 ? 0.7 : 0.15));
    expect(said(items)).toEqual([expect.stringMatching(/^Age of (29|30|31) or more: (6|7)\d% that come to “Payment failed” go on to “Cancelled”, 1\d%$/)]);
  });
  it("is no news where all part there alike", () => {
    for (let seed = 0; seed < 8; seed++) expect(said(found(subscriptions(0.25, () => 0.3, seed))).filter((line) => line.includes("that come to"))).toEqual([]);
  });
});

describe("a step only some cases ever take", () => {
  /** Nine of ten of the yearly and quarterly plans come with a router. */
  const router = ({ Plan, Age }: Subscription) => Plan !== "Monthly" && Number(Age) % 10 > 0, items = found(subscriptions(0.25, yearly, 3, router));
  it("has none of the values named with it among the others", () => {
    const item = items.find(({ step }) => step === 5)!, shares = [item.held / item.cases, item.othersHeld / item.others].sort();
    expect(forSomeOnly(item)).toBe(true);
    expect(shares[0]).toBe(0);
    expect(shares[1]).toBeCloseTo(0.9, 1);
    expect(item.cases + (item.more ?? []).reduce((sum, { cases }) => sum + cases, 0) + item.others).toBe(2400);
  });
  it("does not stand in the first lines, but what comes of the cases does, once", () => {
    const traces = subscriptions(0.25, yearly, 3, router), paths = new Map<string, { activities: number[]; count: number }>();
    for (const { events } of traces) { const activities = events.map(({ activity }) => activity), key = activities.join(), path = paths.get(key) ?? { activities, count: 0 }; path.count++; paths.set(key, path); }
    const data = { dataset: "subscriptions.csv", trace_count: traces.length, event_count: traces.reduce((sum, { events }) => sum + events.length, 0), activities: NAMES.map((name, at) => ({ name, count: 1, start_count: at ? 0 : traces.length, end_count: [3, 4].includes(at) ? 1000 : 0, rework_cases: 0 })), edges: [], variants: [...paths.values()], resources: { resources: [] }, traces } as unknown as MineraExport;
    const { shown } = inShort(wholly(reportFindingSlices({ data, traces, working: { on: false, text: "" }, map: null, mapNote: null }))), lines = shown.map(({ text }) => plainText(text));
    expect(lines.filter((line) => line.includes("Yearly") && line.includes("Cancelled"))).toEqual([expect.stringMatching(/^\d\d% of the cases with Plan “Yearly” that come to “Payment failed” go on to “Cancelled”, 1\d% of the others\.$/)]);
    expect(lines.filter((line) => /go through “Router sent”/.test(line))).toEqual([]);
  });
});

describe("columns", () => {
  const cases = Array.from({ length: 16 }, (_, index) => index), at = (index: number, step: number) => `2025-03-${String(index + 1).padStart(2, "0")} ${10 + step}:${10 + index}:00`, who = ["tom", "ines", "omar", "jana"];
  it("all legs of a call are one case", () => {
    const rows = cases.flatMap((index) => ["CHAN_START", "ANSWER", "HANGUP", "CHAN_END"].map((step, place) => [step, at(index, place), `SIP/${who[(index + place) % 4]}`, `17409.${index * 10 + place % 2}`, `17409.${index * 10}`]));
    expect(guessedCsvRoles(["eventtype", "eventtime", "channame", "uniqueid", "linkedid"], rows)).toMatchObject({ caseColumn: "linkedid", activityColumn: "eventtype", timestampColumn: "eventtime" });
  });
  it("a warehouse's work is of a type, not of the shelf it is done at", () => {
    const rows = cases.flatMap((index) => ["Pick", "Pack", "Stage", "Load"].map((step, place) => [`USMF-${index}${place}`, `SO-${700 + index}`, `A-${index % 9}-${place}`, step, "Closed", at(index, place), who[(index + place) % 4]]));
    expect(guessedCsvRoles(["Work ID", "Work order ID", "Location", "Work type", "Work status", "Closed date and time", "Closed by"], rows)).toMatchObject({ caseColumn: "Work order ID", activityColumn: "Work type", timestampColumn: "Closed date and time", resourceColumn: "Closed by" });
  });
  it("a ticket's transactions are named by their type where many change no field", () => {
    const steps = [["Create", "", "", ""], ["Give", "Owner", "Nobody", "tom"], ["Correspond", "", "", ""], ["Status", "Status", "open", "resolved"]];
    const rows = cases.flatMap((index) => steps.map(([type, field, was, is], place) => [String(index * 10 + place), "RT::Ticket", String(700 + index), type, field, was, is, who[(index + place) % 4], at(index, place)]));
    expect(guessedCsvRoles(["id", "ObjectType", "ObjectId", "Type", "Field", "OldValue", "NewValue", "Creator", "Created"], rows)).toMatchObject({ caseColumn: "ObjectId", activityColumn: "Type", timestampColumn: "Created", resourceColumn: "Creator" });
  });
  it("an office's step is over when it was dealt with, not when it came in", () => {
    const rows = cases.flatMap((index) => ["提交申请", "部门审批", "财务审批", "归档"].map((step, place) => [`LC${700 + index}`, step, ["王芳", "李伟", "张敏"][(index + place) % 3], at(index, place), at(index, place + 5)]));
    expect(guessedCsvRoles(["流程编号", "节点名称", "处理人", "接收时间", "处理时间"], rows)).toMatchObject({ caseColumn: "流程编号", activityColumn: "节点名称", timestampColumn: "处理时间", resourceColumn: "处理人" });
  });
});

describe("a file without an ending", () => {
  const file = (name: string, text: BlobPart) => new File([text], name);
  it("is known by how it begins", async () => {
    expect(await missingEnding(file("orders.2025-03", "case;step;time\n1;a;2025-01-01\n"))).toBe(".txt");
    expect(await missingEnding(file("grants", '\uFEFF[{"case": 1}]'))).toBe(".json");
    expect(await missingEnding(file("log", '<?xml version="1.0"?>\n<log xes.version="1.0">'))).toBe(".xes");
    expect(await missingEnding(file("rows", "<?xml version=\"1.0\"?><rows><row/></rows>"))).toBe(".xml");
    expect(await missingEnding(file("page", "<!DOCTYPE html><table></table>"))).toBe(".html");
    expect(await missingEnding(file("base", "SQLite format 3\0\x10\0"))).toBe(".sqlite");
  });
  it("is left as it is where it has one, or is nothing to read", async () => {
    expect(await missingEnding(file("orders.csv", "a;b\n"))).toBeNull();
    expect(await missingEnding(file("program", new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 0, 0])))).toBeNull();
  });
  it("opens as what it is", async () => {
    const opened = await openableLogFile(file("orders.2025-03", "case;step;time\n1;Received;2025-01-01 08:00\n1;Sent;2025-01-02 08:00\n"));
    expect(opened.name).toMatch(/^orders\.2025-03.*\.(txt|csv)$/);
    expect(await opened.text()).toContain("1;Received;2025-01-01 08:00");
  });
});
