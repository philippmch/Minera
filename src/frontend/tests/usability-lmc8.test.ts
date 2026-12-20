import { describe, expect, it } from "vitest";
import { logSampleOf, recentCases, sampleName, sampleNotice, sampleOfferLabel, sampledLogFile, type CaseStart } from "../src/log-sample";
import { businessHoursField, parseBusinessHours, workingSeconds, type WeeklySlots } from "../src/business-hours";
import { clockFromSamples, clockOffset } from "../src/log-clock";
import { caseDurations, traceWaits, workingBuckets, workingDuration } from "../src/timing-overview";
import type { MineraExport, Trace } from "../src/types";
import { businessHoursWire, heuristicBusinessHourSlotsValidationMessage } from "../src/components/Filters";

const gzip = async (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();

describe("a log too large for the backend opens as its most recent cases (round LM-C8)", () => {
  const estimate = {events: 40, bytes: 2e9, budgetBytes: 1e9, limit: "mine_memory_budget"};
  const start = (time: string, events: number): CaseStart => ({start: Date.parse(time), text: time, events});

  it("takes the latest cases whose events fit, cases starting together together", () => {
    const starts = new Map<string, CaseStart>([
      ["a", start("2024-01-01T08:00:00Z", 4)], ["b", start("2024-02-01T08:00:00Z", 3)],
      ["c", start("2024-03-01T08:00:00Z", 2)], ["d", start("2024-03-01T08:00:00Z", 2)],
      ["e", start("2024-04-01T08:00:00Z", 1)],
    ]);
    // 12 events; half is 6: e (1), then c+d together (5), b would pass it.
    expect(recentCases(starts, 0.5)).toEqual({ids: new Set(["e", "c", "d"]), from: "2024-03-01T08:00:00Z"});
    // A share that cannot take c and d together stops before them.
    expect(recentCases(starts, 0.3)?.ids).toEqual(new Set(["e"]));
    // Nothing fits.
    expect(recentCases(new Map([["a", start("2024-01-01T08:00:00Z", 10)], ["b", start("2024-01-02T08:00:00Z", 10)]]), 0.1)).toBeNull();
  });

  it("leaves out cases without a readable time, and gives up when most have none", () => {
    const starts = new Map<string, CaseStart>([
      ["a", start("2024-01-01T08:00:00Z", 1)], ["b", {start: Number.NaN, text: "", events: 1}], ["c", start("2024-01-03T08:00:00Z", 1)],
    ]);
    expect(recentCases(starts, 0.7)?.ids).toEqual(new Set(["c", "a"]));
    expect(recentCases(new Map([["a", {start: Number.NaN, text: "", events: 1}], ["b", {start: Number.NaN, text: "", events: 1}], ["c", start("2024-01-03T08:00:00Z", 1)]]), 0.9)).toBeNull();
  });

  it("draws them from a CSV in a pass over its case starts", async () => {
    const rows = ["Case ID;Activity;Time"];
    // Case i starts on day i (shuffled in the file) and has 2 events.
    for (const i of [5, 1, 9, 3, 7, 0, 2, 8, 4, 6]) rows.push(`C${i};a;2024-01-${String(i + 10).padStart(2, "0")} 09:00:00`, `C${i};b;2024-02-01 10:00:00`);
    const whole = new File([rows.join("\n") + "\n"], "orders.csv", {type: "text/csv"});
    const sample = await sampledLogFile(whole, {delimiter: ";", caseColumn: "Case ID", timestampColumn: "Time"}, 0.3, estimate, "recent");
    expect(sample.name).toBe("orders (cases from 2024-01-17).csv");
    const text = await sample.text();
    expect(text.split("\n")[0]).toBe("Case ID;Activity;Time");
    expect([...new Set(text.trim().split("\n").slice(1).map(line => line.split(";")[0]))].sort()).toEqual(["C7", "C8", "C9"]);
    const info = logSampleOf(sample)!;
    expect(info).toMatchObject({cases: 10, keptCases: 3, events: 20, keptEvents: 6, recentFrom: "2024-01-17 09:00:00"});
    expect(sampleNotice(info)).toContain("the 3 of its 10 cases that started from 2024-01-17 09:00 on (6 of 20 events)");
    // Refused again: a smaller part, drawn from the whole log.
    const smaller = await sampledLogFile(sample, {delimiter: ";", caseColumn: "Case ID", timestampColumn: "Time"}, 0.5, estimate, "recent");
    expect(logSampleOf(smaller)).toMatchObject({whole, cases: 10, keptCases: 1, recentFrom: "2024-01-19 09:00:00"});
  });

  it("draws them from an XES log, also compressed", async () => {
    const trace = (id: string, day: number, events: number) => `<trace><string key="concept:name" value="${id}"/>` +
      Array.from({length: events}, (_, k) => `<event><string key="concept:name" value="x"/><date key="time:timestamp" value="2024-03-${String(day + k).padStart(2, "0")}T10:00:00.000+01:00"/></event>`).join("") + "</trace>";
    const xes = `<?xml version="1.0"?><log xes.version="1.0">${trace("t1", 1, 3)}${trace("t2", 10, 2)}${trace("t3", 5, 2)}${trace("t4", 20, 1)}</log>`;
    for (const whole of [new File([xes], "log.xes"), new File([await gzip(xes)], "log.xes.gz")]) {
      const sample = await sampledLogFile(whole, {}, 0.4, estimate, "recent");
      expect(sample.name).toBe("log (cases from 2024-03-10).xes");
      const text = await sample.text();
      expect(text).toContain('value="t2"');
      expect(text).toContain('value="t4"');
      expect(text).not.toContain('value="t1"');
      expect(text.trim().endsWith("</log>")).toBe(true);
      expect(logSampleOf(sample)).toMatchObject({cases: 4, keptCases: 2, events: 8, keptEvents: 3});
    }
  });

  it("says when the times cannot tell the recent cases apart", async () => {
    const whole = new File(["case,act,time\n1,a,unknown\n2,a,n/a\n3,a,2024-01-01\n"], "x.csv");
    await expect(sampledLogFile(whole, {caseColumn: "case", timestampColumn: "time"}, 0.5, estimate, "recent")).rejects.toThrow(/could not be read as dates/);
  });

  it("offers it beside the spread of the cases", () => {
    expect(sampleOfferLabel({events: 2_100_000}, 0.17, "recent")).toBe("Open the most recent cases (about 357,000 events)");
    expect(sampleName("a (cases from 2024-01-17).csv", 0.2)).toBe("a (20% of cases).csv");
    expect(sampleName("a.csv", 0.2, "1/5/2024 09:00")).toBe("a (cases from 1-5-2024).csv");
  });
});

describe("business hours written as they are said (round LM-C8)", () => {
  it("reads days and hours in words", () => {
    expect(businessHoursField("Mon-Fri 09:00-17:00")).toEqual({wire: "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800", words: "Mon–Fri 09:00–17:00 (40 h a week)"});
    expect(businessHoursField("Mo-Fr 8-12, 13-17; Sa 10-14").words).toBe("Mon–Fri 08:00–12:00 and 13:00–17:00; Sat 10:00–14:00 (44 h a week)");
    expect(businessHoursField("weekdays 8:30-17:30").words).toBe("Mon–Fri 08:30–17:30 (45 h a week)");
    expect(businessHoursField("Mon - Fri: 9am-5pm").words).toBe("Mon–Fri 09:00–17:00 (40 h a week)");
    expect(businessHoursField("Montag bis Freitag 8 bis 16 Uhr").words).toBe("Mon–Fri 08:00–16:00 (40 h a week)");
    expect(businessHoursField("9-17").words).toBe("Mon–Fri 09:00–17:00 (40 h a week)");
    expect(businessHoursField("Mon, Wed 9-12").wire).toBe("32400-43200,205200-216000");
  });
  it("runs hours past midnight into the next day, Sunday's into Monday", () => {
    expect(businessHoursField("Sun 22-6")).toEqual({wire: "0-21600,597600-604800", words: "Mon 00:00–06:00; Sun 22:00–24:00 (8 h a week)"});
  });
  it("keeps weekly seconds and none, and says the default", () => {
    expect(businessHoursField("25200-61200,111600-147600")).toEqual({wire: "25200-61200,111600-147600", words: "Mon, Tue 07:00–17:00 (20 h a week)"});
    expect(businessHoursField("none").wire).toBe("none");
    expect(businessHoursField(" ").words).toBe("Mon–Fri 07:00–17:00 (50 h a week), the default");
    expect(businessHoursWire("Mon-Fri 9-17")).toBe("32400-61200,118800-147600,205200-234000,291600-320400,378000-406800");
    expect(businessHoursWire("")).toBeUndefined();
  });
  it("says what it cannot read", () => {
    expect(businessHoursField("Funday 9-17").error).toMatch(/“Funday” is not a day/);
    expect(businessHoursField("Mon-Fri").error).toMatch(/has no hours/);
    expect(businessHoursField("Mon-Fri 9-25").error).toMatch(/not a range of hours/);
    expect(heuristicBusinessHourSlotsValidationMessage("Mon-Fri 9-17", true)).toBeNull();
    expect(heuristicBusinessHourSlotsValidationMessage("Funday 9-17", true)).toMatch(/^Business hours: /);
    expect(heuristicBusinessHourSlotsValidationMessage("0-0", true)).toMatch(/within one week/);
  });
});

describe("the Timing view counts working hours only, on the log's own clock (round LM-C8)", () => {
  const nineToFive = (parseBusinessHours("Mon-Fri 09:00-17:00") as {slots: WeeklySlots}).slots;
  const at = (text: string) => Date.parse(text);
  it("counts the schedule's seconds between two instants", () => {
    const measure = workingSeconds(nineToFive);
    // Monday 2024-01-15 08:00Z to 18:00Z: 8 h.
    expect(measure(at("2024-01-15T08:00:00Z"), at("2024-01-15T18:00:00Z"))).toBe(8 * 3600);
    // Friday 16:00 to Monday 10:00: 2 h.
    expect(measure(at("2024-01-19T16:00:00Z"), at("2024-01-22T10:00:00Z"))).toBe(2 * 3600);
    // Two weeks and an hour.
    expect(measure(at("2024-01-15T09:00:00Z"), at("2024-01-29T10:00:00Z"))).toBe(81 * 3600);
    expect(measure(at("2024-01-15T10:00:00Z"), at("2024-01-15T09:00:00Z"))).toBe(0);
  });
  it("reads each instant on the log's clock", () => {
    // A New York log: 08:00-05:00 to 18:00-05:00 is a working day of 8 h there, 4 h in UTC.
    const start = at("2024-01-15T08:00:00-05:00"), end = at("2024-01-15T18:00:00-05:00");
    expect(workingSeconds(nineToFive)(start, end)).toBe(4 * 3600);
    expect(workingSeconds(nineToFive, () => -300)(start, end)).toBe(8 * 3600);
    // Across the March DST change in Berlin: Friday 16:00+01:00 to Monday 10:00+02:00 is 2 h.
    const berlin = clockFromSamples([[at("2024-03-29T16:00:00+01:00"), 60], [at("2024-04-01T10:00:00+02:00"), 120]]);
    expect(workingSeconds(nineToFive, time => clockOffset(berlin, time))(at("2024-03-29T16:00:00+01:00"), at("2024-04-01T10:00:00+02:00"))).toBe(2 * 3600);
  });
  it("says working time in working hours and days", () => {
    expect(workingDuration(45 * 60, 8)).toBe("45 minutes");
    expect(workingDuration(9.5 * 3600, 8)).toBe("9.5 working hours");
    expect(workingDuration(70 * 3600, 8)).toBe("8.8 working days");
    expect(workingDuration(8 * 3600 * 2, 8)).toBe("2 working days");
    const buckets = workingBuckets([{caseId: "a", seconds: 3 * 3600, events: 2}, {caseId: "b", seconds: 30 * 3600, events: 2}]);
    expect(buckets.map(b => b.label).slice(0, 2)).toEqual(["0 h – 4 h of work", "4 h – 8 h of work"]);
    expect(buckets.length).toBe(8);
    expect(buckets.map(b => b.count)).toEqual([1, 0, 0, 0, 0, 0, 0, 1]);
  });
  it("measures cases, steps and waits with it", () => {
    const traces = [{case_id: "1", events: [
      {activity: 0, timestamp: "2024-01-19T16:00:00+01:00"}, {activity: 1, timestamp: "2024-01-22T10:00:00+01:00"},
    ]}] as unknown as Trace[];
    const data = {activities: [{name: "a"}, {name: "b"}]} as unknown as MineraExport;
    const measure = workingSeconds(nineToFive, () => 60);
    expect(caseDurations(traces, measure)[0].seconds).toBe(2 * 3600);
    expect(caseDurations(traces)[0].seconds).toBe(66 * 3600);
    expect(traceWaits(data, traces, measure)).toEqual([{from: "a", to: "b", count: 1, median: 7200, mean: 7200, total: 7200, share: 1}]);
  });
});

describe("the most recent cases need real dates (round LM-C8)", () => {
  it("does not take 'week 8' for a date", async () => {
    const rows = ["case,act,time"];
    for (let c = 0; c < 10; c += 1) rows.push(`C${c},a,week ${c}`);
    const whole = new File([rows.join("\n") + "\n"], "weeks.csv");
    await expect(sampledLogFile(whole, {caseColumn: "case", timestampColumn: "time"}, 0.5, {events: 10}, "recent")).rejects.toThrow(/could not be read as dates/);
  });
});
