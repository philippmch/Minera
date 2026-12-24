// Round LM-C100: logs of a day, a shift or two weeks: work per hour and per minute, cases by the hour, day or week they started.
import { describe, expect, it } from "vitest";

import { amountKind, caseAmountSlices } from "../src/case-amounts";
import { everyGroup, startGrouping, type CaseSpans } from "../src/case-groups";
import { workOverTimeCsv, workOverTimeTable } from "../src/components/WorkOverTime";
import { changeLogColumns } from "../src/csv-activity-join";
import { fileWithClockTimes, weekNumber } from "../src/csv-clock-times";
import { guessCsvRoles } from "../src/csv-column-guess";
import { splitDateTimeColumns } from "../src/csv-date-time";
import { fileWithJsonCells } from "../src/csv-json-cells";
import { milestoneColumns } from "../src/csv-milestones";
import { stepPairs, stageStepName } from "../src/csv-step-pairs";
import { fileWithoutUnknownMarks, unknownMarksText } from "../src/csv-unknown-marks";
import { describeFilters } from "../src/filter-summary";
import { clockFromSamples, UTC_CLOCK } from "../src/log-clock";
import { workPicture } from "../src/report-pictures";
import { wholly } from "../src/slices";
import type { Trace } from "../src/types";
import { periodRange, periodRangeLabel, workLabel, workOverTime, workPeriod, workTicks } from "../src/work-over-time";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const trace = (id: string, times: readonly string[]) => ({ case_id: id, attributes: {}, events: times.map((timestamp, activity) => ({ activity, timestamp, resource: null, attributes: {} })) }) as unknown as Trace;
const everyHour = (from: number, count: number, step = HOUR) => Array.from({ length: count }, (_, at) => trace(`c${at}`, [new Date(from + at * step).toISOString()]));

describe("round LM-C100: work per hour and per minute", () => {
  it("counts a day by its hours and a morning by its minutes", () => {
    const day = workOverTime([trace("a", ["2025-03-04T08:10:00Z", "2025-03-04T10:20:00Z"]), trace("b", ["2025-03-04T08:50:00Z", "2025-03-04T17:05:00Z"])])!;
    expect(day.period).toBe("hour");
    expect(day.buckets).toHaveLength(10);
    expect(day.buckets[0]).toMatchObject({ events: 2, open: 2, started: 2, finished: 0 });
    expect(day.buckets[2]).toMatchObject({ events: 1, open: 2, finished: 1 });
    expect(workLabel(day, day.buckets[9].start)).toBe("4 Mar 2025, 17:00");
    expect(workOverTime([trace("a", ["2025-03-04T08:10:05Z", "2025-03-04T08:12:00Z"])])!).toMatchObject({ period: "minute", buckets: [{ events: 1 }, { events: 0 }, { events: 1 }] });
    expect(workPeriod(4 * DAY, "minute")).toBe("day");
  });

  it("keeps days for a log of dates, and hours for one of whole hours", () => {
    expect(workOverTime([trace("a", ["2025-03-04", "2025-03-05"])])!).toMatchObject({ period: "day", finest: "day" });
    expect(workOverTime([trace("a", ["2025-03-04T08:00:00Z", "2025-03-04T09:00:00Z"])])!).toMatchObject({ period: "hour", finest: "hour" });
  });

  it("counts the hours of the log's own clock", () => {
    const clock = clockFromSamples([[Date.parse("2025-03-04T08:30:00+01:00"), 60]]), work = workOverTime([trace("a", ["2025-03-04T08:30:00+01:00", "2025-03-04T12:30:00+01:00"])], undefined, clock)!;
    expect(workLabel(work, work.buckets[0].start)).toBe("4 Mar 2025, 08:00");
  });

  it("keeps the hours picked to their last moment, said as hours", () => {
    const work = workOverTime(everyHour(Date.parse("2025-03-04T20:30:00Z"), 10))!;
    expect(periodRange(work, 0, 2)).toEqual({ from: "2025-03-04T20:00", to: "2025-03-04T22:59:59.999" });
    expect(periodRangeLabel(work, 0, 2)).toBe("4 Mar 2025, 20:00 to 23:00");
    expect(periodRangeLabel(work, 0, 3)).toBe("4 Mar 2025, 20:00 to 24:00");
    expect(periodRangeLabel(work, 2, 5)).toBe("4 Mar 2025, 22:00 to 5 Mar 2025, 02:00");
    const words = (from: number, to: number, timeMode: "events" | "traces_intersecting") => { const range = periodRange(work, from, to); return describeFilters({ timeFrom: range.from, timeTo: range.to, timeMode })[0]; };
    expect(words(0, 2, "events")).toBe("events on 2025-03-04, 20:00 to 23:00");
    expect(words(0, 3, "traces_intersecting")).toBe("cases touching 2025-03-04, 20:00 to 24:00");
    expect(words(2, 5, "events")).toBe("events 2025-03-04, 22:00 to 2025-03-05, 02:00");
  });

  it("says no date where the day was made up", () => {
    const work = workOverTime(everyHour(Date.parse("2000-01-03T20:30:00Z"), 3), "hour")!, night = workOverTime(everyHour(Date.parse("2000-01-03T20:30:00Z"), 8))!;
    expect(work.buckets.map((bucket) => workLabel(work, bucket.start))).toEqual(["20:00", "21:00", "22:00"]);
    expect(workLabel(night, night.buckets[5].start)).toBe("day 2, 01:00");
    // A log that goes on for years from that day is one of the year 2000.
    const years = workOverTime(everyHour(Date.parse("2000-01-03T20:30:00Z"), 3, 400 * DAY))!;
    expect(workLabel({ ...years, period: "day" }, years.first)).toBe("3 Jan 2000");
  });

  it("writes the hours into the table and the CSV", () => {
    const work = workOverTime(everyHour(Date.parse("2025-03-04T08:30:00Z"), 5))!;
    expect(workOverTimeCsv(work).split("\n").slice(0, 2)).toEqual(["hour starting (UTC),events,cases in progress,cases started,cases finished,cases open at the end", "2025-03-04 08:00,1,1,1,1,0"]);
    expect(workOverTimeTable(work).columns.slice(0, 2).map((column) => column.header)).toEqual(["Hour", "Starts (UTC)"]);
  });

  it("marks the axis at round times", () => {
    const marks = (from: string, count: number, step: number, most = 9) => workTicks(workOverTime(everyHour(Date.parse(from), count, step))!, most).map((tick) => tick.label);
    expect(marks("2025-03-04T06:30:00Z", 17, HOUR)).toEqual(["08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"]);
    expect(marks("2025-03-04T06:30:00Z", 60, HOUR, 6)).toEqual(["12:00", "5 Mar", "12:00", "6 Mar", "12:00"]);
    expect(marks("2025-03-04T09:01:00Z", 40, 60_000)).toEqual(["09:05", "09:10", "09:15", "09:20", "09:25", "09:30", "09:35", "09:40"]);
    expect(marks("2025-03-05T09:00:00Z", 40, DAY)).toEqual(["10 Mar", "17 Mar", "24 Mar", "31 Mar", "7 Apr"]);
    expect(marks("2024-10-05T09:00:00Z", 60, 7 * DAY)).toEqual(["Jan 2025", "Apr", "Jul", "Oct"]);
    expect(marks("2015-02-05T09:00:00Z", 100, 31 * DAY)).toEqual(["2016", "2017", "2018", "2019", "2020", "2021", "2022", "2023"]);
    expect(workPicture(workOverTime(everyHour(Date.parse("2025-03-04T06:30:00Z"), 17))!, "events", "Events").svg).toContain(">12:00<");
  });
});

describe("round LM-C100: cases by when they started in a short log", () => {
  const grouping = (first: readonly number[], since: string | null = null) => startGrouping({ first: Float64Array.from(first), last: Float64Array.from(first), seconds: new Float64Array(first.length) } as CaseSpans, UTC_CLOCK, since);
  const names = (first: readonly number[]) => everyGroup(grouping(first)!).map((group) => [group.name.short, group.cases]);
  const MONDAY = Date.parse("2025-03-03T09:15:00Z");

  it("takes a day's hours, two weeks' days and a month's weeks", () => {
    expect(names([0, 0.5, 1, 7].map((hour) => MONDAY + hour * HOUR))).toEqual([["09:00", 2], ["10:00", 1], ["16:00", 1]]);
    // Round LM-C150: half hours up to five hours.
    expect(names([0, 0.5, 1, 3].map((hour) => MONDAY + hour * HOUR))).toEqual([["09:00", 1], ["09:30", 1], ["10:00", 1], ["12:00", 1]]);
    expect(names([0, 1, 1, 8].map((day) => MONDAY + day * DAY))).toEqual([["Mon 3 Mar", 1], ["Tue 4 Mar", 2], ["Tue 11 Mar", 1]]);
    // Round LM-C149: days up to four weeks and weeks up to four months, the weeks and months of those to pick beside them.
    const wholes = (days: readonly number[]) => grouping(days.map((day) => MONDAY + day * DAY))!.groups.filter((group) => group.whole).map((group) => [group.name.short, group.cases]);
    expect(names([0, 8, 20].map((day) => MONDAY + day * DAY))).toEqual([["Mon 3 Mar", 1], ["Tue 11 Mar", 1], ["Sun 23 Mar", 1]]);
    expect(wholes([0, 8, 20])).toEqual([["Week of 3 Mar", 1], ["Week of 10 Mar", 1], ["Week of 17 Mar", 1]]);
    expect(names([0, 8, 28].map((day) => MONDAY + day * DAY))).toEqual([["Week of 3 Mar", 1], ["Week of 10 Mar", 1], ["Week of 31 Mar", 1]]);
    expect(names([0, 40, 80].map((day) => MONDAY + day * DAY))).toEqual([["Week of 3 Mar", 1], ["Week of 7 Apr", 1], ["Week of 19 May", 1]]);
    expect(wholes([0, 40, 80])).toEqual([["Mar 2025", 1], ["Apr 2025", 1], ["May 2025", 1]]);
    expect(names([0, 40, 150].map((day) => MONDAY + day * DAY))).toEqual([["Mar 2025", 1], ["Apr 2025", 1], ["Jul 2025", 1]]);
  });

  it("parts a day at an hour, picked or in the middle", () => {
    const first = [0, 1, 2, 3].map((hour) => MONDAY + hour * HOUR), own = grouping(first)!, picked = grouping(first, "2025-03-03T12:10")!;
    expect(own.groups[0]).toMatchObject({ id: "since", cases: 2, from: "2025-03-03T11:00", name: { short: "From 3 Mar 2025, 11:00 on" } });
    expect(picked.groups.slice(0, 2).map((group) => group.cases)).toEqual([1, 3]);
    expect(first.map((_, index) => picked.groups[0].holds(index))).toEqual([false, false, false, true]);
    // A day parts a longer log from its first moment on.
    expect(grouping([0, 1, 2].map((day) => MONDAY + day * DAY), "2025-03-04")!.groups[0]).toMatchObject({ cases: 2, from: "2025-03-04" });
    expect(grouping([MONDAY, MONDAY + 60_000])).toBeNull();
  });
});

describe("round LM-C100: more exports", () => {
  const file = (rows: readonly string[]) => new File([`${rows.join("\n")}\n`], "plan.csv");
  const times = async (rows: readonly string[]) => (await (await fileWithClockTimes(file(rows), rows.join("\n"), false))!.text()).trim().split("\n").slice(1).map((line) => /\d{4}-\d\d-\d\d \d\d:\d\d/.exec(line)![0]);

  it("puts weekdays on the week a column says, or on the next one where they begin again", async () => {
    expect([weekNumber("Week 2"), weekNumber("KW 09"), weekNumber("2025-W09") - weekNumber("2024-W52"), weekNumber("Mon")]).toEqual([2, 9, 9, NaN]);
    expect(await times(["Case,Step,Week,Day,Time", "A,Scan,Week 1,Friday,09:00", "A,Report,Week 2,Monday,10:00", "B,Scan,Week 2,Tuesday,11:00", "B,Report,Week 2,Wednesday,12:00"]))
      .toEqual(["2000-01-07 09:00", "2000-01-10 10:00", "2000-01-11 11:00", "2000-01-12 12:00"]);
    expect(await times(["Case,Step,Day,Time", "A,Scan,Friday,09:00", "A,Report,Monday,10:00", "B,Scan,Thursday,11:00", "B,Report,Tuesday,12:00", "C,Scan,Monday,08:00", "C,Report,Wednesday,12:00", "C,Visit,Thursday,12:00", "D,Scan,Monday,08:00", "D,Report,Tuesday,12:00"]))
      .toEqual(["2000-01-07 09:00", "2000-01-10 10:00", "2000-01-06 11:00", "2000-01-11 12:00", "2000-01-03 08:00", "2000-01-05 12:00", "2000-01-06 12:00", "2000-01-03 08:00", "2000-01-04 12:00"]);
  });

  it("reads Pipefy's phases as steps with a start and an end", () => {
    const steps = ["Inbox", "Review", "Done"].flatMap((phase) => [`First time enter phase ${phase}`, `First time left phase ${phase}`]).slice(0, 5);
    expect(stepPairs(steps).map((pair) => pair.name)).toEqual(["Inbox", "Review"]);
    expect(stageStepName(steps[4], steps)).toBe("Done");
  });

  it("knows Zammad's changes, and names a nested field by what holds it", async () => {
    expect(changeLogColumns(["ticket", "attribute", "value_from", "value_to"], [["1", "state", "", "new"], ["1", "state", "new", "open"], ["1", "owner", "-", "Ann"], ["2", "state", "", "new"]])).toMatchObject({ field: "attribute", value: "value_to" });
    const text = 'id,content.subscription.plan\n1,"{""name"":""pro"",""seats"":3}"\n2,"{""name"":""basic"",""seats"":1}"\n';
    expect((await (await fileWithJsonCells(new File([text], "x.csv"), text, false))!.text()).split("\n")[0]).toBe("id,plan.name,seats");
  });

  it("reads cells that say a value is not known as empty", async () => {
    const without = async (rows: readonly string[]) => { const read = await fileWithoutUnknownMarks(file(rows), rows.join("\n"), false); return read && { text: await read.text(), said: unknownMarksText(read) }; };
    expect(await without(["number,state,by,note", 'I1,New,?,"a, b"', "I1,Active,Ann,why?", "I2,New,?,?"])).toEqual({ text: 'number,state,by,note\nI1,New,,"a, b"\nI1,Active,Ann,why?\nI2,New,,\n', said: expect.stringContaining("“?”") });
    expect((await without(["id;by", "1;\\N", "2;Ann", "3;\\N"]))!.text).toBe("id;by\n1;\n2;Ann\n3;\n");
    expect((await without(["id,by", "1,(NULL)", "2,Ann", "3,(NULL)"]))!.text).toBe("id,by\n1,\n2,Ann\n3,\n");
    expect(await without(["id,by,note", "1,Bob,Really?", "2,Ann,?", "3,Ann,ok"])).toBeNull();
  });

  it("joins SAP's actual start and finish dates with their times", () => {
    const names = ["Auftrag", "Vorgangskurztext", "Iststart Durchf.", "IstStart Uhrz.", "Istende Durchf.", "Istende Uhrz."];
    expect(splitDateTimeColumns(names, [["1000400", "Drehen", "10.02.2025", "22:22:21", "11.02.2025", "01:13:19"], ["1000400", "Fräsen", "11.02.2025", "23:02:54", "11.02.2025", "23:59:46"]]))
      .toMatchObject({ date: "Istende Durchf.", time: "Istende Uhrz.", start: { date: "Iststart Durchf.", time: "IstStart Uhrz." } });
  });

  it("opens a patient's visits as that patient's events, and one row a stay as a case each", () => {
    const names = ["Id", "START", "STOP", "PATIENT", "ENCOUNTERCLASS"], row = (at: number, patient: string) => [`e${at}`, `2015-01-1${at}T09:18:17Z`, `2015-01-1${at}T10:41:39Z`, patient, at % 2 ? "wellness" : "emergency"];
    expect(milestoneColumns(names, [row(1, "p1"), row(2, "p2"), row(3, "p1"), row(4, "p2"), row(5, "p1"), row(6, "p2")])).toBeNull();
    expect(milestoneColumns(names, [1, 2, 3, 4, 5, 6].map((at) => row(at, `p${at}`)))).toMatchObject({ caseColumn: "Id" });
  });

  it("groups an access log by the visit, and adds up neither document numbers nor times in a phase", () => {
    expect(guessCsvRoles(["ACCESS_TIME", "CSN", "PAT_ID", "USER_NAME", "METRIC_NAME"], [["03/01/2025 00:29:12", "CSN1", "Z1", "DOE", "Chart opened"], ["03/01/2025 01:26:11", "CSN1", "Z1", "SMITH", "Encounter viewed"], ["03/01/2025 01:28:38", "CSN2", "Z1", "SMITH", "Chart opened"]]).caseColumn).toBe("CSN");
    expect(["Purchase document", "Total time in phase Review", "Total time in phase Payment (days)", "Total amount", "Hours", "Time cost"].map((label) => amountKind(label) === null)).toEqual([true, true, true, false, false, false]);
  });

  it("adds up what each visit cost, though it is called a total or is often the same", () => {
    const visits = (name: string, of: (at: number) => number) => Array.from({ length: 12 }, (_, id) => ({ case_id: `p${id}`, attributes: {}, events: Array.from({ length: 6 }, (_, at) => ({ activity: (id + at) % 3, timestamp: `2025-03-0${at + 1}T08:00:00Z`, resource: null, attributes: { [name]: String(of(id + at)) } })) })) as unknown as Trace[];
    const likely = (name: string, of: (at: number) => number) => wholly(caseAmountSlices(visits(name, of), ["Exam", "Emergency", "Admission"])).columns[0].likely;
    expect(likely("TOTAL_CLAIM_COST", (at) => [271.43, 2994.27, 1048.3, 88][at % 4])).toBe("added");
    expect(likely("BASE_ENCOUNTER_COST", (at) => at % 5 === 0 ? 85.55 : 136.8)).toBe("added");
    // A total so far, and one put right a little each time.
    expect(likely("Total cost", (at) => 100 * (at + 1))).toBe("last");
    expect(likely("Total cost", (at) => 1000 + [0, 30, 10, 45][at % 4])).toBe("last");
  });
});
