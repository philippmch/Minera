// Round LM-C125: a step held against the cases still open when it comes, what leads to an end only together, and when waiting on is no use.
import { describe, expect, it } from "vitest";
import { endGrouping, type Grouping } from "../src/case-groups";
import { combinedLogFile } from "../src/combined-log";
import { closingOf, closingRows, closingText, withoutClosing } from "../src/csv-closing";
import { decidedSlices } from "../src/decided-cases";
import { endBoardSentences, endBoardSlices, endBoardTables, endsInShort } from "../src/how-they-end";
import { bandLabel, bandLimits, bandWords, joinedBandLabel, numberBandsOf } from "../src/number-bands";
import { UTC_CLOCK } from "../src/log-clock";
import { logCasesSlices } from "../src/over-time";
import { wholly } from "../src/slices";
import { calendarSeconds } from "../src/timing-overview";
import type { Trace } from "../src/types";
import { sheetsTable } from "../src/xlsx-table";

const DAY = 86_400_000;
const NAMES = ["Quote sent", "Reminder sent", "Order received", "Order confirmed", "Quote expired", "Discount offered"];
const [SENT, REMINDER, ORDER, CONFIRMED, EXPIRED, DISCOUNT] = NAMES.map((_, at) => at);
type Step = readonly [step: number, day: number];
const words = (line: readonly (string | { b: string })[]) => line.map((run) => typeof run === "string" ? run : run.b).join("");
const flat = (steps: (at: number) => readonly Step[], count = 1200) => wholly(logCasesSlices(Array.from({ length: count }, (_, at) => ({
  case_id: `Q-${at}`, attributes: {}, events: steps(at).map(([activity, day]) => ({ activity, timestamp: new Date(Date.UTC(2025, 0, 1) + (at / 100 + day) * DAY).toISOString() })),
}) as unknown as Trace), NAMES)).table;
const byStep: Grouping = { id: "step", label: "The steps they take", column: false, groups: [] };
const column = (label: string, values: readonly string[], of: (at: number) => number): Grouping => ({ id: `case:${label}`, label, column: true,
  groups: values.map((value, place) => ({ id: value, cases: 0, holds: (index) => of(index) === place, name: { short: value, words: `cases with ${label} “${value}”` } })), placesOf: (index, into) => into(of(index)) });
const board = (table: ReturnType<typeof flat>, groupings: readonly Grouping[] = [byStep]) => { const running = new Uint8Array(table.ids.length); return wholly(endBoardSlices(table, running, endGrouping(table, running)!, groupings, UTC_CLOCK, calendarSeconds)); };
const told = (table: ReturnType<typeof flat>, groupings?: readonly Grouping[]) => endBoardSentences(board(table, groupings), table.names).map(words).slice(1);
/** A number from 0 to 1 for each case that follows no pattern of the others. */
const chance = (at: number, seed: number) => { const value = Math.sin(at * 12.9898 + seed * 78.233) * 43758.5453; return value - Math.floor(value); };

describe("a step that comes to cases still open", () => {
  // Six in ten order, after up to 30 days; whoever has not answered after ten is reminded, most of the time. The reminder changes nothing.
  const quote = (effect: number) => (at: number): Step[] => {
    const wait = 30 * chance(at, 1), reminded = chance(at, 2) < 0.7, orders = chance(at, 3) < 0.6 + (wait > 10 && reminded ? effect : 0), until = orders ? wait : 45;
    return [[SENT, 0], ...until > 10 && reminded ? [[REMINDER, 10] as Step] : [], ...orders ? [[ORDER, until], [CONFIRMED, until + 1]] as Step[] : [[EXPIRED, 45] as Step]];
  };
  it("is not said to keep them from an end the others had come to before", () => {
    expect(told(flat(quote(0))).filter((line) => line.includes("Reminder sent"))).toEqual([]);
  });
  it("is told where it makes a difference, beside those that were open as long", () => {
    const lines = told(flat(quote(0.35), 3000)).filter((line) => line.includes("going through “Reminder sent”"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/of those that were open as long without it\.$/);
  });
  it("counts a case as settled with the first step that leads one way", () => {
    const table = flat((at) => at % 2 ? [[SENT, 0], [ORDER, 3], [CONFIRMED, 5]] : [[SENT, 0], [EXPIRED, 45]], 200);
    const decided = wholly(decidedSlices(table, Int16Array.from({ length: 200 }, (_, at) => at === 1 ? -1 : at % 2), 2));
    expect(Number.isNaN(decided[1])).toBe(true);
    expect((decided[3] - table.ends[table.offsets[3]]) / DAY).toBeCloseTo(3);
    expect((decided[2] - table.ends[table.offsets[2]]) / DAY).toBeCloseTo(45);
  });
});

describe("what leads to an end only together", () => {
  const isNew = (at: number) => chance(at, 5) < 0.45 ? 0 : 1, customers = column("Customer type", ["New", "Existing"], isNew);
  const deal = (helps: (at: number) => boolean) => (at: number): Step[] => {
    const discount = chance(at, 6) < 0.4, orders = chance(at, 7) < (discount && helps(at) ? 0.85 : 0.5);
    return [[SENT, 0], ...discount ? [[DISCOUNT, 2] as Step] : [], ...orders ? [[ORDER, 6 + at % 3], [CONFIRMED, 10]] as Step[] : [[EXPIRED, 6 + at % 4] as Step]];
  };
  it("says of whom a step makes the difference, once", () => {
    const lines = told(flat(deal((at) => isNew(at) === 0), 3000), [byStep, customers]).filter((line) => /Discount|Customer/.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Of the cases with Customer type “New”, 8\d% of those going through “Discount offered” end with “Order confirmed”, (4|5)\d% of those that go on without it\. Among all other cases it makes little difference: (4|5)\d% and (4|5)\d%\.$/);
  });
  it("tells of the step by itself where it works for all, and of nothing where it works for none", () => {
    expect(told(flat(deal(() => true), 3000), [byStep, customers])).toEqual([expect.stringMatching(/^\d\d% of the cases going through “Discount offered” end with/)]);
    expect(told(flat(deal(() => false), 3000), [byStep, customers])).toEqual([]);
  });
  it("leaves a step to its kind of cases where only these take it", () => {
    // Large orders alone go to the board, and end so less often with or without it.
    const large = (at: number) => at % 3 === 0 ? 0 : 1, size = column("Size", ["Large", "Small"], large);
    const steps = (at: number): Step[] => [[SENT, 0], ...large(at) === 0 && at % 30 ? [[DISCOUNT, 1] as Step] : [], ...chance(at, 8) < (large(at) ? 0.8 : 0.5) ? [[ORDER, 3], [CONFIRMED, 4]] as Step[] : [[EXPIRED, 3] as Step]];
    const lines = told(flat(steps, 3000), [byStep, size]);
    expect(lines.filter((line) => line.includes("Discount"))).toEqual([]);
    expect(lines.filter((line) => line.includes("Size"))).toHaveLength(1);
  });
});

describe("the time after which hardly any case still comes to an end", () => {
  it("is told after the step they wait at", () => {
    // Orders come within twelve days; what is not answered by then expires after 45, but for one in fifty.
    const table = flat((at) => at % 5 < 3 ? [[SENT, 0], [ORDER, 1 + at % 11], [CONFIRMED, 13]] : at % 50 === 3 ? [[SENT, 0], [ORDER, 40], [CONFIRMED, 41]] : [[SENT, 0], [EXPIRED, 45]]);
    expect(told(table)).toContain("Of the cases still undecided more than 14 days after “Quote sent” only 5% end with “Order confirmed”, 100% of those decided sooner.");
  });
  it("says nothing where they come to it as often however long they were open, or where the end is a step on the way for others", () => {
    expect(told(flat((at) => chance(at, 1) < 0.6 ? [[SENT, 0], [ORDER, 40 * chance(at, 2)], [CONFIRMED, 41]] : [[SENT, 0], [EXPIRED, 40 * chance(at, 2)]]))).toEqual([]);
    // "Order confirmed" is the end of six in ten; the others get a discount for the next one weeks later.
    expect(told(flat((at) => [[SENT, 0], [CONFIRMED, 2 + at % 3], ...at % 5 < 2 ? [[DISCOUNT, 30] as Step] : []]))).toEqual([]);
  });
});

describe("the ranges of a number", () => {
  const labels = (values: readonly number[]) => {
    const cases = new Map<number, number>();
    for (const value of values) cases.set(value, (cases.get(value) ?? 0) + 1);
    const bands = numberBandsOf([...cases].sort((a, b) => a[0] - b[0])), whole = values.every(Number.isInteger);
    return bands.map((band, at) => { const label = bandLabel(band, whole, at === 0, at === bands.length - 1); return { label, band, limits: bandLimits(band, label), cases: values.filter((value) => value >= band.min && value <= band.max).length }; });
  };
  it("end at round numbers near a fifth of the cases, open at both ends, and hold every case once", () => {
    const amounts = Array.from({ length: 1000 }, (_, at) => Number((Math.exp(6 + 3 * chance(at, 11)) + 0.37).toFixed(2))), bands = labels(amounts);
    expect(bands.map(({ label }) => label)).toEqual([/^under [\d,]+00$/, /^[\d,]+00 – [\d,]+00$/, /^[\d,]+00 – [\d,]+00$/, /^[\d,]+00 – [\d,]+00$/, /^[\d,]+00 or more$/].map((form) => expect.stringMatching(form)));
    expect(bands.reduce((sum, { cases }) => sum + cases, 0)).toBe(1000);
    for (const { cases } of bands) expect(Math.abs(cases - 200)).toBeLessThan(110);
    for (const { limits, cases } of bands) expect(amounts.filter((value) => value >= (limits.min ?? -Infinity) && value <= (limits.max ?? Infinity))).toHaveLength(cases);
  });
  it("name whole numbers up to the last one, and leave a value many cases hold by itself", () => {
    const ages = labels(Array.from({ length: 500 }, (_, at) => 18 + at % 60));
    expect(ages.map(({ label }) => label)).toEqual([/^under \d[05]$/, /^\d[05] – \d[49]$/, /^\d[05] – \d[49]$/, /^\d[05] – \d[49]$/, /^\d[05] or more$/].map((form) => expect.stringMatching(form)));
    expect(labels(Array.from({ length: 200 }, (_, at) => at % 2 ? 0 : at + 0.5))[0]).toMatchObject({ label: "0", cases: 100, limits: { min: 0, max: 0 } });
  });
  it("read well in a sentence and joined", () => {
    expect(["under 1,000", "1,000 – 2,500", "4,000 or more", "7"].map(bandWords)).toEqual(["under 1,000", "in 1,000 – 2,500", "of 4,000 or more", "of 7"]);
    expect([joinedBandLabel("under 1,000", "1,000 – 2,500", 2500), joinedBandLabel("under 30", "30 – 39", 40), joinedBandLabel("1,000 – 2,500", "2,500 – 4,000", 4000), joinedBandLabel("2,500 – 4,000", "4,000 or more")]).toEqual(["under 2,500", "under 40", "1,000 – 4,000", "2,500 or more"]);
  });
});

describe("the ends in the report", () => {
  it("are told in short without what changed, and as a table of what goes together", () => {
    const isNew = (at: number) => chance(at, 5) < 0.45 ? 0 : 1;
    const table = flat((at) => { const discount = chance(at, 6) < 0.4, orders = chance(at, 7) < (discount && !isNew(at) ? 0.85 : 0.5); return [[SENT, 0], ...discount ? [[DISCOUNT, 2] as Step] : [], ...orders ? [[ORDER, 6], [CONFIRMED, 10]] as Step[] : [[EXPIRED, 6] as Step]]; }, 3000);
    const ends = board(table, [byStep, column("Customer type", ["New", "Existing"], isNew)]), lines = endsInShort(ends, table.names).map(words);
    expect(lines[0]).toMatch(/end with “Order confirmed” and \d\d% with “Quote expired”\.$/);
    expect(lines[1]).toContain("going through “Discount offered”");
    const only = endBoardTables(ends).find(({ name }) => name === "Only together")!, [row] = [...only.rows].map((cells) => [...cells]);
    expect(row).toHaveLength(only.columns.length);
    expect(row.slice(0, 3)).toEqual(["cases with Customer type “New”", "going through “Discount offered”", "Order confirmed"]);
  });
});

describe("the lines under a table", () => {
  const events = Array.from({ length: 60 }, (_, at) => ["Received", "Checked", "Shipped"].map((step, place) => `O-${100 + at};${step};${String(at % 27 + 1).padStart(2, "0")}.03.2025 ${10 + place}:00;Ann;${575 + at * 3 + place}`)).flat();
  const table = (...under: string[]) => new File([["Order;Status;Date;User;Amount", ...events, ...under].join("\r\n"), "\r\n"], "orders.csv");
  const left = async (...under: string[]) => { const file = table(...under), closed = await withoutClosing(file, await file.slice(0, 1 << 16).text()); return closed && { lines: closed.lines, text: await closed.file.text() }; };
  it("are left out with what they say", async () => {
    const whole = await table().text();
    for (const [under, lines] of [
      [["Total;;;;86396"], ["Total 86396"]], [["", "Total rows;180;;;"], ["Total rows 180"]], [["", "Generated by SAP on 12.12.2025 07:14"], ["Generated by SAP on 12.12.2025 07:14"]],
      [["*** End of report ***"], ["*** End of report ***"]], [["180 records", "Exported by A. Berg", "Filter: Status <> Draft"], ["180 records", "Exported by A. Berg", "Filter: Status <> Draft"]],
      [["Summe;;;;86396", "Stand: 12.12.2025"], ["Summe 86396", "Stand: 12.12.2025"]], [["Total;;12.12.2025 07:14;;86396"], ["Total 12.12.2025 07:14 86396"]], [[";;;;86396"], ["86396"]],
    ] as const) {
      const closed = await left(...under);
      expect(closed?.lines, under.join("|")).toEqual(lines);
      expect(closed!.text.trimEnd()).toBe(whole.trimEnd());
    }
  });
  it("stay where they are events, or rows with a fault", async () => {
    for (const under of [[], ["O-160;Received;;;"], ["O-160;;;;"], ["O-159;Cancelled;;;"], ["O-160;Received;12.03.2025 10:00;;"], ["Total loss;Received;12.03.2025 10:00;Ann;"], ["O-160;Received;12.03.2025 10:00;Ann;Will", "call back"]]) expect(await left(...under), under.join("|")).toBeNull();
    // A table whose rows are thin themselves.
    expect(closingRows([["a", "", ""], ["", "x", "1"], ["b", "", ""], ["", "y", "2"], ["Note", "", ""]], 3)).toBe(0);
  });
  it("are told in a sentence", () => {
    expect(closingText([])).toBeNull();
    expect(closingText(["Total 86396"])).toBe("The line under the table is no event and was left out: “Total 86396”.");
    expect(closingText(["a", "b", "c", "d"])).toBe("The 4 lines under the table are no events and were left out: “a”, “b”, “c” and 1 more.");
    expect(closingText(["Total 1", "Total 2"], true)).toBe("The 2 lines under the tables are no events and were left out: “Total 1” and “Total 2”.");
  });
  it("are left out of each month's file", async () => {
    const month = (of: number) => new File([`Order;Status;Date;User;Amount\n${Array.from({ length: 20 }, (_, at) => `O-${of}${at + 10};Received;${at + 1}.0${of}.2025;Ann;${at + 5}`).join("\n")}\nTotal;;;;${of}00\n`], `2025-0${of}.csv`);
    const log = await combinedLogFile([month(1), month(2)]);
    expect((await log.text()).trimEnd().split("\n")).toHaveLength(41);
    expect(closingOf(log)).toEqual(["Total 100", "Total 200"]);
  });
  it("are left out of each sheet of a workbook", () => {
    const sheet = (name: string, of: number) => ({ name, hidden: false, rows: [["Order", "Status", "Date", "User", "Amount"], ...Array.from({ length: 20 }, (_, at) => [`O-${of}${at + 10}`, at % 2 ? "Shipped" : "Received", `2025-0${of}-${String(at + 1).padStart(2, "0")} 10:00:00`, "Ann", String(at + 5)]), ["Total", "", "", "", `${of}00`]] });
    const read = sheetsTable([sheet("Jan", 1), sheet("Feb", 2)]);
    expect(read.opened).toEqual(["Jan", "Feb"]);
    expect(read.rows).toBe(40);
    expect(read.csv).not.toContain("Total");
    expect(read.closing).toEqual(["Total 100", "Total 200"]);
  });
});
