// Round LM-C180: one who is slow or has work done over at night only, columns that change in hardly any case, limits of a few numbers, and what only says a column or the filter over again.
import { describe, expect, it } from "vitest";
import { attributeBreakdowns, severalAmounts } from "../src/attribute-breakdown";
import { amountKind } from "../src/case-amounts";
import { compareCases, comparisonSentences } from "../src/compare";
import { stepsReadTogether } from "../src/csv-step-marks";
import { casesOfLogSlices } from "../src/flat-cases";
import { fileWithIdsApart, idsAgainSlices, xesWithIdsApart } from "../src/ids-again";
import { plainText } from "../src/log-parts";
import { keepsRange } from "../src/number-bands";
import { inShort, reportSections } from "../src/report";
import { reportFindingSlices } from "../src/report-findings";
import { shareText } from "../src/share-words";
import { wholly } from "../src/slices";
import { calendarSeconds, longDuration } from "../src/timing-overview";
import type { ActivityStat, MineraExport, Trace } from "../src/types";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, START = Date.UTC(2026, 2, 2);
const randomly = (seed: number) => () => { let t = seed += 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
type Step = readonly [step: number, minutes: number, who?: string];
/** A case of steps from `since` (ms) on, each so many minutes after the one before. */
const trace = (index: number, since: number, attributes: Record<string, string>, steps: readonly Step[], cells: Record<string, string> = {}) => {
  let time = since;
  return { case_id: `C-${index}`, attributes, events: steps.map(([activity, minutes, resource]) => ({ activity, timestamp: new Date(time += minutes * MINUTE).toISOString(), attributes: { ...cells }, ...(resource ? { resource } : {}) })) } as unknown as Trace;
};
const logOf = (traces: Trace[], names: readonly string[]) => {
  const paths = new Map<string, number>(), count = (of: (events: Trace["events"]) => number) => traces.reduce((sum, { events }) => sum + of(events), 0);
  for (const { events } of traces) { const path = events.map(({ activity }) => activity).join(); paths.set(path, (paths.get(path) ?? 0) + 1); }
  return { dataset: "x.csv", trace_count: traces.length, event_count: count((events) => events.length), edges: [], traces,
    resources: { resources: [...new Set(traces.flatMap(({ events }) => events.flatMap(({ resource }) => resource ?? [])))].map((name) => ({ name, event_count: count((events) => events.filter(({ resource }) => resource === name).length) })) },
    activities: names.map((name, step) => ({ name, count: count((events) => events.filter(({ activity }) => activity === step).length), start_count: 0, end_count: count((events) => Number(events.at(-1)!.activity === step)) })),
    variants: [...paths].sort(([, a], [, b]) => b - a).map(([path, cases]) => ({ activities: path.split(",").map(Number), count: cases })) } as unknown as MineraExport;
};
const found = (traces: Trace[], names: readonly string[]) => wholly(reportFindingSlices({ data: logOf(traces, names), traces, working: { on: false, text: "" }, map: null, mapNote: null } as never));
const short = (traces: Trace[], names: readonly string[]) => inShort(found(traces, names)).shown.map(({ text }) => plainText(text));
const section = (traces: Trace[], names: readonly string[], id: string) => (reportSections(found(traces, names)).find((one) => one.id === id)?.blocks ?? []).flatMap((block) => block.kind === "list" ? block.items.map((item) => plainText(item)) : []);

describe("round LM-C180: one at some hours only", () => {
  const LAB = ["Received", "Prepared", "Analysed", "Reported"];
  /** Dev's samples prepared at night have to be prepared again. */
  const lab = () => { const next = randomly(11); return Array.from({ length: 1200 }, (_, index) => {
    const who = ["Ada", "Ben", "Cleo", "Dev"][Math.floor(next() * 4)], since = START + Math.floor(next() * 60 * 24 * 60) * MINUTE, hour = new Date(since + 10 * MINUTE).getUTCHours(), again = next() < (who === "Dev" && (hour >= 22 || hour < 6) ? 0.45 : 0.04);
    return trace(index, since, {}, [[0, 0, "Desk"], [1, 10, who], [2, 20 + next() * 10, "Robot"], ...(again ? [[1, 30, who], [2, 25, "Robot"]] as Step[] : []), [3, 15, "System"]]);
  }); };
  it("whose work has to be done again is told with the hours, and not once more of the whole day", () => {
    const traces = lab(), lines = short(traces, LAB);
    expect(lines.filter((line) => line.includes("Dev"))).toEqual([expect.stringMatching(/^\d+% of the cases where Dev does “Prepared” between 2\d:00 and [4-7]:00 do “Prepared” more than once; \d+% of the others where Dev does “Prepared”, \d+% of the others with “Prepared” between/)]);
    expect(lines.some((line) => /^\d+% of the cases with “(Analysed|Prepared)” between .* do it more than once/.test(line))).toBe(false);
    expect(section(traces, LAB, "resources").some((line) => line.includes("after Dev"))).toBe(false);
  });
  const BAGS = ["Checked in", "Sorted", "Loaded"];
  /** One belt is slow at night; the ramp loads the bags of all of them. */
  const bags = (slow: string | null) => { const next = randomly(12); return Array.from({ length: 1500 }, (_, index) => {
    const belt = `Belt ${1 + Math.floor(next() * 3)}`, since = START + Math.floor(next() * 60 * 24 * 60) * MINUTE, hour = new Date(since + 30 * MINUTE).getUTCHours();
    return trace(index, since, {}, [[0, 0, "Desk"], [1, 30, belt], [2, 25 + next() * 30 + (belt === slow && (hour >= 22 || hour < 5) ? 60 : 0), "Ramp"]]);
  }); };
  it("whoever did the step before the wait is named", () => {
    expect(short(bags("Belt 2"), BAGS).find((line) => line.includes("Belt 2"))).toMatch(/^From “Sorted” to “Loaded” it typically takes 1\.\d hours where Belt 2 does “Sorted” between 2[12]:00 and [56]:00, \d+ minutes at other times; with the others (about )?\d+ minutes either way\.$/);
  });
  it("and nobody where all are alike", () => {
    expect(short(bags(null), BAGS).some((line) => line.includes("Belt"))).toBe(false);
  });
});

describe("round LM-C180: columns", () => {
  const FLIGHT = ["Checked in", "Sorted", "Missed connection", "On the carousel"];
  /** Bags with little time in Frankfurt miss their flight; `twice`: so many tag numbers were given out twice. */
  const bags = (twice: number) => { const next = randomly(13); return Array.from({ length: 1500 }, (_, index) => {
    const bag = (): Trace => { const hub = ["FRA", "MUC", "VIE"][Math.floor(next() * 3)], minutes = [35, 45, 55, 70, 90, 120, 180][Math.floor(next() * 7)], missed = next() < (hub === "FRA" && minutes < 60 ? 0.35 : 0.02);
      return trace(index, START + index * HOUR, {}, [[0, 0], [1, 60], ...(missed ? [[2, 90]] as Step[] : []), [3, 120]], { Hub: hub, "Minutes to connect": String(minutes) }); };
    const one = bag();
    return index < twice ? { ...one, events: [...one.events, ...bag().events.map((event) => ({ ...event, timestamp: new Date(Date.parse(event.timestamp) + 40 * DAY).toISOString() }))] } as Trace : one;
  }); };
  it("that change in hardly any case tell the cases apart", () => {
    const hub = (twice: number) => attributeBreakdowns(bags(twice)).find(({ key }) => key === "Hub")!;
    expect(hub(0).perCase).toBe(true);
    expect(hub(3).perCase).toBe(true);
    expect(hub(200).perCase).toBe(false);
  });
  it("but not where what a few cases come to is the change", () => {
    const traces = Array.from({ length: 600 }, (_, index) => { const one = trace(index, START + index * HOUR, {}, [[0, 0], [1, 60], [3, 60]], { Escalated: "no" }); if (index < 6) one.events[2].attributes!.Escalated = "yes"; return one; });
    expect(attributeBreakdowns(traces).find(({ key }) => key === "Escalated")!.perCase).toBe(false);
  });
  it("of a few numbers have a limit, also together with another thing", () => {
    expect(short(bags(3), FLIGHT).find((line) => line.includes("Hub"))).toMatch(/^\d+% of the cases with Hub “FRA” and Minutes to connect under 70 go through “Missed connection”; /);
    expect(severalAmounts("Minutes to connect", [35, 45, 55, 70, 90])).toBe(true);
    expect(severalAmounts("Vehicle age", [1, 2, 3, 4, 5])).toBe(true);
    expect(severalAmounts("Priority", [1, 2, 3, 4, 5])).toBe(false);
  });
  it("that name a cost centre are not added up", () => {
    for (const label of ["Cost centre", "Cost Center", "Profit center", "Centre de coûts", "Centro de coste", "Sales org", "Sales office"]) expect(amountKind(label)).toBeNull();
    for (const label of ["Cost", "Sales", "Coûts", "Order total"]) expect(amountKind(label)).toBe(2);
  });
});

describe("round LM-C180: nothing said over again", () => {
  const LOANS = ["Application received", "Papers requested", "Decision"];
  const loans = () => { const next = randomly(14); return Array.from({ length: 900 }, (_, index) => { const channel = ["Broker", "Branch", "Online"][Math.floor(next() * 3)], clerk = ["Grace", "Hugo", "Ines"][Math.floor(next() * 3)];
    return trace(index, START + index * HOUR, { channel }, [[0, 0, channel], ...(next() < (channel === "Broker" ? 0.5 : 0.1) ? [[1, 300, clerk]] as Step[] : []), [2, 900, clerk]]); }); };
  it("of the channel that did the first step, which a column names", () => {
    const traces = loans();
    expect(short(traces, LOANS).some((line) => line.includes("channel “Broker”"))).toBe(true);
    expect(section(traces, LOANS, "resources").some((line) => line.includes("by Broker"))).toBe(false);
  });
  it("but of who takes applications in and does more than that", () => {
    const traces = loans().map((one) => ({ ...one, attributes: {} }) as Trace);
    expect(section(traces, LOANS, "resources").some((line) => line.includes("by Broker"))).toBe(true);
  });
  it("of cases kept for their end", () => {
    const names = ["Offer sent", "Offer expired", "Paid out", "Declined"], next = randomly(15);
    const traces = Array.from({ length: 600 }, (_, index) => trace(index, START + index * HOUR, {}, [[0, 0], [next() < 0.2 ? 1 : next() < 0.8 ? 2 : 3, 60 + next() * 600]]));
    const compared = compareCases(wholly(casesOfLogSlices(traces, names)), Uint8Array.from(traces, ({ events }) => events.at(-1)!.activity === 1 ? 1 : 2), calendarSeconds)!;
    const said = (keptBy: readonly string[]) => comparisonSentences(compared, [{ short: "Shown", words: "the cases shown" }, { short: "Others", words: "the cases the filters leave out" }], { duration: longDuration, share: shareText, keptBy }).map((line) => plainText(line));
    expect(said([]).some((line) => /^0% of .* end with “Paid out”/.test(line))).toBe(true);
    expect(said(["Ending with “Offer expired”"]).some((line) => line.includes("“Paid out”"))).toBe(false);
  });
});

describe("case numbers used again", () => {
  const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 5, 8), names = ["Checked in", "Loaded", "On the carousel"];
  // 40 bags of a few hours; the tags of the first two are given out again after 60 days.
  const bags = Array.from({ length: 40 }, (_, i) => ({ id: `T${i}`, from: T0 + i * DAY })).concat([{ id: "T0", from: T0 + 60 * DAY }, { id: "T1", from: T0 + 61 * DAY }]);
  const rows = bags.flatMap(({ id, from }) => names.map((step, at) => ({ id, step, at: from + at * 7_200_000 }))).sort((a, b) => a.at - b.at);
  const tracesOf = (list: { id: string; step: string; at: number }[], steps = names) => { const by = new Map<string, typeof list>(); for (const row of list) by.set(row.id, [...by.get(row.id) ?? [], row]); return [...by].map(([case_id, events]) => ({ case_id, attributes: {}, events: events.map(({ step, at }) => ({ activity: steps.indexOf(step), timestamp: new Date(at).toISOString(), attributes: {} })) })) as unknown as Trace[]; };
  const statsOf = (traces: Trace[], steps = names) => steps.map((name, step) => ({ name, count: traces.reduce((sum, { events }) => sum + events.filter(({ activity }) => activity === step).length, 0), start_count: traces.filter(({ events }) => events[0].activity === step).length, end_count: traces.filter(({ events }) => events[events.length - 1].activity === step).length })) as unknown as ActivityStat[];
  const found = (list: typeof rows, steps = names) => { const traces = tracesOf(list, steps); return wholly(idsAgainSlices(traces, statsOf(traces, steps))); };

  it("are found, and what comes back soon after it was over is not", () => {
    expect(found(rows)).toMatchObject({ cases: 2, made: 42, example: { id: "T0", ended: "On the carousel", begins: "Checked in" } });
    expect(found(rows.filter(({ at }) => at < T0 + 50 * DAY))).toBeNull();
    // Sent back within the hour, as a matter of course, and one of them late.
    const back = rows.filter(({ at }) => at < T0 + 50 * DAY), again = back.filter(({ id }) => Number(id.slice(1)) < 12).map((row) => ({ ...row, at: row.at + 5 * 3_600_000 }));
    expect(found([...back, ...again, ...back.filter(({ id }) => id === "T20").map((row) => ({ ...row, at: row.at + 60 * DAY }))].sort((a, b) => a.at - b.at))).toBeNull();
  });

  it("are read as cases of their own from a table and from an XES log", async () => {
    const { rule } = found(rows)!, table = new File([`Tag;Scan;Time\n${rows.map(({ id, step, at }) => `${id};${step};${new Date(at).toISOString().slice(0, 16).replace("T", " ")}`).join("\n")}\n"T1 (2)";Loaded;2026-01-05 08:00\n`], "bags.csv");
    const apart = await fileWithIdsApart(table, ";", { id: "Tag", step: "Scan", time: "Time" }, rule, table), text = await apart.text(), count = (what: string) => text.split("\n").filter((line) => line.startsWith(what)).length;
    expect([count("T0;"), count("T0 (2);"), count("T1;"), count("T1 (3);"), count("\"T1 (2)\";"), text.split("\n").length]).toEqual([3, 3, 3, 3, 1, rows.length + 3]);
    expect(stepsReadTogether(apart)).toMatchObject({ apart: table, text: "2 case numbers used again later are read as 4 cases, the later ones with “(2)” behind the number." });
    const traces = tracesOf(rows), log = new File([`<log>\n${traces.map(({ case_id, events }) => `<trace><string key="concept:name" value="${case_id}"/><string key="hub" value="A"/>${events.map(({ activity, timestamp }) => `<event><string key="concept:name" value="${names[activity]}"/><date key="time:timestamp" value="${timestamp}"/></event>`).join("")}</trace>`).join("\n")}\n</log>`], "bags.xes");
    const xes = await (await xesWithIdsApart(log, rule, traces.map(({ case_id }) => case_id), log)).text();
    expect([xes.split("<trace>").length - 1, xes.split('key="hub"').length - 1, xes.split("<event>").length - 1, xes.includes('value="T0 (2)"')]).toEqual([42, 42, rows.length, true]);
  });
});

it("a filter on a range of a number is not told once more by the numbers in it", () => {
  for (const words of ["cases with Fuel “Diesel” and Vehicle age of 10 or more", "Vehicle age at least 10", "Vehicle age not between 3 and 5", "Vehicle age under 4"]) expect(keepsRange(words, "Vehicle age"), words).toBe(true);
  for (const words of ["cases with Vehicle age “13”", "Vehicle agency of 10 or more", "cases with Fuel “Diesel”"]) expect(keepsRange(words, "Vehicle age"), words).toBe(false);
});
