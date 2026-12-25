// Round LM-C163: times that name no zone are not called UTC, and Compare says which cases have no value in a column.
import { describe, expect, it } from "vitest";
import { attributeBreakdownSlices, tellingColumns } from "../src/attribute-breakdown";
import { calendarSeconds } from "../src/calendar-seconds";
import { compareSlices, comparisonSentences, NONE_GIVEN, type CaseSides } from "../src/compare";
import { guessCsvRoles } from "../src/csv-column-guess";
import { guessedVisits } from "../src/csv-visits";
import { casesOfLogSlices } from "../src/flat-cases";
import { formatTimestamp, spanTime } from "../src/components/EventLogView";
import { clockCaption, dataClock, rememberUnnamedZone, sentenceTime, UNNAMED_CLOCK, UTC_CLOCK, withCaption, zoneUnnamed } from "../src/log-clock";
import { plainText } from "../src/log-parts";
import { missingValueSlices } from "../src/missing-values";
import { fileNamesNoZone, namesNoZone } from "../src/no-zone";
import { wholly } from "../src/slices";
import { longDuration } from "../src/timing-overview";
import type { Trace } from "../src/types";

describe("times without a zone", () => {
  it("are told from those that name one", () => {
    for (const cells of [["07.08.2026 17:45", "08.08.2026 08:05"], ["2026-08-07T17:45:00"], ["8/7/2026 5:45 PM"], ["8/7/2026 5:45:10 p.m."], ["2026-08-07"], ["07.08.2026 17:45 Uhr"], ["Aug 7, 2026, 5:45 PM"], ["", "2026-08-07 17:45:00.120"]])
      expect(namesNoZone(cells), cells[0]).toBe(true);
    for (const cells of [["2026-08-07T17:45:00Z"], ["2026-08-07 17:45:00+02:00"], ["2026-08-07 17:45:00 +0200"], ["2026-08-07 17:45:00+02"], ["2026-08-07 17:45 UTC"], ["7 Aug 2026 17:45 CEST"], ["2026-08-07T17:45:00.000Z", "2026-08-07T17:45:00"], ["1786124700"], ["1786124700000"], [], [""]])
      expect(namesNoZone(cells), cells[0]).toBe(false);
  });
  it("are looked for in the log's own time column", async () => {
    const table = (time: string, value: string) => new File([`Case ID,Activity,${time},Due\n1,Start,${value},2026-09-01T00:00:00Z\n1,End,${value},2026-09-01T00:00:00Z\n`], "log.csv"), roles = (timestampColumn: string) => ({ caseColumn: "Case ID", activityColumn: "Activity", timestampColumn, delimiter: "," });
    expect(await fileNamesNoZone(table("Date", "2026-08-07 17:45"), roles("Date"))).toBe(true);
    expect(await fileNamesNoZone(table("Date", "2026-08-07 17:45Z"), roles("Date"))).toBe(false);
    // The column's name says it.
    expect(await fileNamesNoZone(table("Date (UTC)", "2026-08-07 17:45"), roles("Date (UTC)"))).toBe(false);
    expect(await fileNamesNoZone(table("Date", "2026-08-07 17:45"), roles("Other"))).toBe(false);
    const xes = (value: string) => new File([`<log><trace><event><date key="time:timestamp" value="${value}"/></event></trace></log>`], "log.xes");
    expect(await fileNamesNoZone(xes("2026-08-07T17:45:00.000"), {})).toBe(true);
    expect(await fileNamesNoZone(xes("2026-08-07T17:45:00.000+02:00"), {})).toBe(false);
  });
  it("are shown as the file has them", () => {
    const time = Date.UTC(2026, 7, 7, 17, 45);
    expect(sentenceTime(UTC_CLOCK, time)).toBe("2026-08-07 17:45 UTC");
    expect(sentenceTime(UNNAMED_CLOCK, time)).toBe("2026-08-07 17:45");
    expect(clockCaption(UNNAMED_CLOCK)).toBe("");
    expect([withCaption("First day", UTC_CLOCK), withCaption("First day", UNNAMED_CLOCK), withCaption("31 days", UTC_CLOCK, true), withCaption("31 days", UNNAMED_CLOCK, true)]).toEqual(["First day (UTC)", "First day", "31 days · UTC", "31 days"]);
    expect(formatTimestamp("2026-08-07T17:45:00Z", false, true)).toBe("2026-08-07 17:45 UTC");
    expect(formatTimestamp("2026-08-07T17:45:00Z", false, true, true)).toBe("2026-08-07 17:45");
    expect(formatTimestamp("2026-08-07T17:45:00+02:00", false, true, true)).toBe("2026-08-07 17:45 +02:00");
  });
  it("leave out the fraction of a second of a case of one event", () => {
    expect(spanTime("2026-06-19T20:28:37.536Z", "2026-06-19T20:28:37.536Z")).toBe("2026-06-19 20:28:37 UTC");
  });
  it("are remembered by the opened log", () => {
    const data = (source_id: string, offset = "") => ({ source_id, traces: [{ case_id: "1", events: [{ activity: 0, timestamp: `2026-08-07T17:45:00${offset}` }] }] }) as never;
    rememberUnnamedZone("a", true);
    expect(dataClock(data("a"))).toBe(UNNAMED_CLOCK);
    expect(dataClock(data("b"))).toBe(UTC_CLOCK);
    expect(dataClock(data("a", "+02:00")).label).toBe("+02:00");
    expect(zoneUnnamed("a")).toBe(true);
    rememberUnnamedZone("a", false);
    expect(dataClock(data("a"))).toBe(UTC_CLOCK);
  });
});

describe("cases without a value beside others", () => {
  // Of 200 blocked invoices 140 have no order number, of 400 others 20.
  const traces = Array.from({ length: 600 }, (_, index) => {
    const blocked = index < 200, lacks = blocked ? index < 140 : index < 220, at = Date.UTC(2026, 0, 5 + index % 90);
    return { case_id: `I${index}`, attributes: { "PO Number": lacks ? "" : `45${index}000`, Region: index % 2 ? "North" : "South" }, events: (blocked ? [0, 1, 2] : [0, 2]).map((activity, step) => ({ activity, timestamp: new Date(at + step * 3_600_000).toISOString(), attributes: {} })) };
  }) as unknown as Trace[];
  const breakdowns = wholly(attributeBreakdownSlices(traces, {})), missing = wholly(missingValueSlices(traces, tellingColumns(breakdowns)));
  const sides = Uint8Array.from(traces, (_, index) => index < 200 ? 1 : 2) as CaseSides, table = wholly(casesOfLogSlices(traces, ["Received", "Blocked", "Paid"]));
  const compared = (by: string | null) => wholly(compareSlices(table, sides, calendarSeconds, [], null, by, [], null, missing))!;
  it("are listed and told", () => {
    expect(missing.map(({ key, lacking }) => [key, lacking])).toEqual([["PO Number", 160]]);
    expect(compared(null).kinds[0]).toMatchObject({ label: "PO Number", value: NONE_GIVEN, cases: [140, 20], of: [200, 400], notable: true, none: true });
    const said = comparisonSentences(compared(null), [{ short: "Blocked", words: "cases that go through “Blocked”" }, { short: "Others", words: "the others" }], { duration: longDuration, share: (part, whole) => `${Math.round(100 * part / whole)}%` }).map(plainText);
    expect(said.some((text) => /^70% of them are cases with no PO Number, 5% of /.test(text)), said.join("\n")).toBe(true);
  });
  it("are not told of the groups they are", () => {
    expect(compared("case:PO Number").kinds.some(({ none }) => none)).toBe(false);
  });
});

describe("what an app's users did", () => {
  const steps = ["signup", "email_verified", "trial_started", "subscribed"], users = Array.from({ length: 60 }, (_, user) => steps.slice(0, 2 + user % 3).map((step, at) => [`u${user}`, step, new Date(Date.UTC(2026, 3, 1 + user) + at * at * 40 * 3_600_000).toISOString(), ["basic", "plus", "family"][user % 3], ["US", "GB", "IN", "BR"][user % 4], at % 2 ? "5.1" : "5.2"])).flat();
  it("is read by the user, not by the country they are in", () => {
    const names = ["user_id", "event", "ts", "plan", "country", "app_version"], read = guessCsvRoles(names, users);
    expect(read).toMatchObject({ caseColumn: "user_id", activityColumn: "event", timestampColumn: "ts" });
    expect(read.resourceColumn).toBeUndefined();
    // Who works on orders of one country each is no case.
    const orders = users.map(([user, ...rest], at) => [`4711${user.slice(1)}`, `clerk${at % 5}`, ...rest]);
    expect(guessCsvRoles(["order_id", "user_id", ...names.slice(1)], orders)).toMatchObject({ caseColumn: "order_id", resourceColumn: "user_id" });
  });
  it("is one case a user where each does every step once, not one a day", async () => {
    const names = ["user_id", "event", "ts"], rows = users.map((row) => row.slice(0, 3)), file = new File([[names, ...rows].map((row) => row.join(",")).join("\n") + "\n"], "events.csv");
    const found = await guessedVisits(file, ",", names, rows, guessCsvRoles(names, rows), { time: "ts" }, guessCsvRoles);
    expect(found).toMatchObject({ of: "user_id", roles: { caseColumn: "user_id", activityColumn: "event" } });
    expect(found!.pause).toBeUndefined();
  });
});
